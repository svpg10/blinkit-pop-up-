/**
 * routes/compare.js — Single product price comparison endpoint.
 * 
 * POST /api/compare
 * Body: { productName, brand?, price?, imageUrl?, sourceUrl?, sourcePlatform?, pincode? }
 * 
 * 1. Check cache (15-min TTL)
 * 2. If miss, trigger scrapers across all platforms
 * 3. Match results, persist, return
 */

const express = require('express');
const router = express.Router();
const { z } = require('zod');
const prisma = require('../db/client');
const matcher = require('../services/matcher');
const amazonScraper = require('../services/scrapers/amazon');
const flipkartScraper = require('../services/scrapers/flipkart');
const blinkitScraper = require('../services/scrapers/blinkit');
const zeptoScraper = require('../services/scrapers/zepto');
const instamartScraper = require('../services/scrapers/instamart');

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

const scrapers = {
  amazon: amazonScraper,
  flipkart: flipkartScraper,
  blinkit: blinkitScraper,
  zepto: zeptoScraper,
  instamart: instamartScraper
};

/**
 * Clean SEO junk from product names.
 * Sites like Blinkit use og:title values like:
 *   "Aashirvaad Organic Atta Price - Buy Online at ₹70 in India"
 * We strip the "Price - Buy Online at ₹XX in India" suffix so
 * the scraper search query and matcher get a clean product name.
 */
function cleanProductName(name) {
  if (!name) return '';
  let cleaned = name;
  
  // Strip SEO junk like "Price - Buy Online at ₹70 in India"
  // Handles cases with or without hyphens (e.g. "Onion (Pyaz) Price - Buy Online")
  cleaned = cleaned.replace(/\s*[-–|]?\s*Price\s*[-–|]?\s*(Buy\s+Online|Shop\s+Online|Order\s+Online).*$/i, '');
  cleaned = cleaned.replace(/\s*[-–|]\s*(Buy\s+Online|Best\s+Price|Price|Shop\s+Online|Order\s+Online).*$/i, '');
  cleaned = cleaned.replace(/\s+(in\s+India|on\s+Amazon|on\s+Flipkart|on\s+Blinkit|on\s+Zepto)\s*$/i, '');
  cleaned = cleaned.replace(/\s+at\s+₹\s*[\d,]+/i, '');
  cleaned = cleaned.replace(/\s+₹\s*[\d,]+\s*$/i, '');
  cleaned = cleaned.replace(/[\s\-–|,]+$/, '').trim();

  return cleaned || name; 
}
router.post('/compare', async (req, res) => {
  try {
    const compareSchema = z.object({
      productName: z.string().min(1).max(200),
      brand: z.string().max(100).optional().nullable(),
      price: z.union([z.number(), z.string()]).optional().nullable(),
      imageUrl: z.string().url().max(1000).optional().nullable().or(z.literal('')),
      sourceUrl: z.string().url().max(1000).optional().nullable().or(z.literal('')),
      sourcePlatform: z.string().max(50).optional().nullable(),
      pincode: z.string().max(10).optional().nullable(),
    });

    const parsed = compareSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid input data', details: parsed.error.issues });
    }

    let { productName, brand, price, imageUrl, sourceUrl, sourcePlatform, pincode } = parsed.data;

    // Clean up brand names (Amazon often sends "Visit the Samsung Store" or "Brand: Apple")
    if (brand) {
      brand = brand.replace(/Visit the /i, '').replace(/ Store/i, '').replace(/Brand: /i, '').trim();
    }

    // Clean SEO junk from product names (e.g., "Atta Price - Buy Online at ₹70 in India")
    const cleanedName = cleanProductName(productName);

    console.log(`[Compare] "${cleanedName}" (raw: "${productName}") | brand: ${brand} | pincode: ${pincode || 'none'} | from: ${sourcePlatform || 'unknown'}`);

    // 1. Check cache first (15-min TTL)
    const cached = await getCachedResults(cleanedName, pincode);
    if (cached.length > 0) {
      console.log(`[Compare] Cache hit — ${cached.length} results`);
      return res.json({ results: cached, fromCache: true });
    }

    console.log('[Compare] Cache miss — triggering scrapers...');

    // 2. Scrape all platforms in parallel (skip source platform — we already have its price)
    const platformsToScrape = Object.keys(scrapers).filter(p => p !== sourcePlatform);
    const scrapeResults = await Promise.allSettled(
      platformsToScrape.map(async (platformName) => {
        try {
          const scraper = scrapers[platformName];
          const results = await scraper.search(cleanedName, pincode);
          return { platform: platformName, results };
        } catch (err) {
          console.error(`[Compare] ${platformName} scraper error:`, err.message);
          return { platform: platformName, results: [], error: err.message };
        }
      })
    );

    // 3. Match and collect results
    const allResults = [];

    // Add source platform's price if provided
    if (sourcePlatform && price) {
      allResults.push({
        platform: sourcePlatform,
        title: productName,
        titleOnSite: productName,
        price: parseFloat(price),
        inStock: true,
        url: sourceUrl || ''
      });
    }

    for (const result of scrapeResults) {
      if (result.status === 'fulfilled' && result.value.results?.length > 0) {
        const { platform, results } = result.value;
        // Find best match using fuzzy matcher
        const bestMatch = matcher.findBestMatch(cleanedName, brand, results);
        if (bestMatch) {
          allResults.push({
            platform,
            title: bestMatch.title,
            titleOnSite: bestMatch.title,
            price: bestMatch.price,
            inStock: bestMatch.inStock ?? true,
            url: bestMatch.url || ''
          });
        }
      }
    }

    // 4. Persist results to cache
    await persistResults(cleanedName, brand, imageUrl, allResults, pincode);

    console.log(`[Compare] Returning ${allResults.length} results`);
    return res.json({ results: allResults, fromCache: false });

  } catch (err) {
    console.error('[Compare] Error:', err);
    return res.status(500).json({ error: 'Failed to compare prices' });
  }
});

async function getCachedResults(productName, pincode) {
  try {
    const snapshots = await prisma.priceSnapshot.findMany({
      where: {
        fetchedAt: { gte: new Date(Date.now() - CACHE_TTL_MS) },
        listing: {
          product: {
            canonicalName: { contains: productName.toLowerCase().slice(0, 50) }
          }
        },
        ...(pincode ? { OR: [{ pincode }, { pincode: null }] } : {})
      },
      include: {
        listing: {
          include: {
            platform: true
          }
        }
      },
      orderBy: { price: 'asc' }
    });

    return snapshots.map(s => ({
      platform: s.listing.platform.name,
      title: s.listing.titleOnSite,
      titleOnSite: s.listing.titleOnSite,
      price: s.price,
      inStock: s.inStock,
      url: s.listing.externalUrl
    }));
  } catch (err) {
    console.error('[Cache] Read error:', err.message);
    return [];
  }
}

async function persistResults(productName, brand, imageUrl, results, pincode) {
  try {
    // Find or create the product
    let product = await prisma.product.findFirst({
      where: { canonicalName: productName.toLowerCase().slice(0, 100) }
    });

    if (!product) {
      product = await prisma.product.create({
        data: {
          canonicalName: productName.toLowerCase().slice(0, 100),
          brand: brand || null,
          imageUrl: imageUrl || null
        }
      });
    }

    for (const result of results) {
      const platform = await prisma.platform.findUnique({
        where: { name: result.platform }
      });
      if (!platform) continue;

      // Upsert listing
      const listing = await prisma.productListing.upsert({
        where: {
          platformId_externalUrl: {
            platformId: platform.id,
            externalUrl: result.url || `${platform.baseUrl}/search/${encodeURIComponent(productName)}`
          }
        },
        update: { titleOnSite: result.titleOnSite || result.title },
        create: {
          productId: product.id,
          platformId: platform.id,
          externalUrl: result.url || `${platform.baseUrl}/search/${encodeURIComponent(productName)}`,
          titleOnSite: result.titleOnSite || result.title
        }
      });

      // Create price snapshot
      await prisma.priceSnapshot.create({
        data: {
          listingId: listing.id,
          pincode: pincode || null,
          price: result.price,
          inStock: result.inStock ?? true
        }
      });
    }
  } catch (err) {
    console.error('[Persist] Error:', err.message);
    // Non-fatal — we still return results even if persistence fails
  }
}

module.exports = router;
