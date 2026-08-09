/**
 * routes/compare-cart.js — Cart comparison endpoint.
 * 
 * POST /api/compare-cart
 * Body: { items: [{ name, brand?, price?, quantity? }], pincode? }
 * 
 * For each item in the cart, scrapes all platforms and returns:
 * - Per-platform totals
 * - Per-item breakdown within each platform
 * - "Best deal" recommendation (cheapest single platform for the whole cart)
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

const platformMeta = {
  amazon: { name: 'Amazon', type: 'ecommerce' },
  flipkart: { name: 'Flipkart', type: 'ecommerce' },
  blinkit: { name: 'Blinkit', type: 'quick_commerce' },
  zepto: { name: 'Zepto', type: 'quick_commerce' },
  instamart: { name: 'Instamart', type: 'quick_commerce' }
};

router.post('/compare-cart', async (req, res) => {
  try {
    const cartSchema = z.object({
      items: z.array(z.object({
        name: z.string().min(1).max(200),
        brand: z.string().max(100).optional().nullable(),
        price: z.union([z.number(), z.string()]).optional().nullable(),
        quantity: z.number().int().positive().optional().nullable()
      })).min(1),
      pincode: z.string().max(10).optional().nullable()
    });

    const parsed = cartSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid input data', details: parsed.error.issues });
    }

    const { items, pincode } = parsed.data;

    console.log(`[Cart Compare] ${items.length} items | pincode: ${pincode || 'none'}`);
    items.forEach((item, i) => console.log(`  ${i + 1}. ${item.name} (qty: ${item.quantity || 1})`));

    // For each platform, find prices for all cart items
    const platformResults = {};

    // Process all platforms in parallel
    const platformPromises = Object.keys(scrapers).map(async (platformName) => {
      const itemResults = [];

      // Process items sequentially per platform to respect rate limits
      for (const item of items) {
        const quantity = item.quantity || 1;
        let found = false;
        let itemPrice = null;
        let itemTitle = item.name;
        let itemUrl = '';
        let inStock = true;

        try {
          // Check cache first
          const cached = await getCachedItemPrice(item.name, platformName, pincode);

          if (cached) {
            found = true;
            itemPrice = cached.price;
            itemTitle = cached.titleOnSite;
            itemUrl = cached.url;
            inStock = cached.inStock;
          } else {
            // Scrape
            const results = await scrapers[platformName].search(item.name, pincode);
            if (results && results.length > 0) {
              const bestMatch = matcher.findBestMatch(item.name, item.brand, results);
              if (bestMatch) {
                found = true;
                itemPrice = bestMatch.price;
                itemTitle = bestMatch.title;
                itemUrl = bestMatch.url || '';
                inStock = bestMatch.inStock ?? true;

                // Persist to cache
                await persistItemResult(item.name, item.brand, platformName, bestMatch, pincode);
              }
            }
          }
        } catch (err) {
          console.error(`[Cart] ${platformName} error for "${item.name}":`, err.message);
        }

        // Add a small delay between items to respect rate limits
        if (items.indexOf(item) < items.length - 1) {
          await delay(500);
        }

        itemResults.push({
          name: item.name,
          originalPrice: item.price || null,
          quantity,
          found,
          price: itemPrice,
          totalPrice: found && itemPrice ? itemPrice * quantity : null,
          titleOnSite: itemTitle,
          url: itemUrl,
          inStock
        });
      }

      return { platformName, itemResults };
    });

    const allPlatformResults = await Promise.allSettled(platformPromises);

    // Assemble per-platform summaries
    const platforms = [];

    for (const result of allPlatformResults) {
      if (result.status !== 'fulfilled') continue;

      const { platformName, itemResults } = result.value;
      const foundItems = itemResults.filter(i => i.found && i.price != null && i.inStock);
      const missingItems = itemResults.filter(i => !i.found || i.price == null);
      const outOfStockItems = itemResults.filter(i => i.found && !i.inStock);

      const total = foundItems.reduce((sum, i) => sum + (i.totalPrice || 0), 0);

      platforms.push({
        platform: platformName,
        displayName: platformMeta[platformName]?.name || platformName,
        type: platformMeta[platformName]?.type || 'unknown',
        total: Math.round(total * 100) / 100,
        items: itemResults,
        itemsFoundCount: foundItems.length,
        itemsMissingCount: missingItems.length,
        itemsOutOfStockCount: outOfStockItems.length,
        allItemsFound: missingItems.length === 0 && outOfStockItems.length === 0,
        allItemsInStock: outOfStockItems.length === 0
      });
    }

    // Sort by: all items found first, then by total price ascending
    platforms.sort((a, b) => {
      // Platforms with all items found come first
      if (a.allItemsFound && !b.allItemsFound) return -1;
      if (!a.allItemsFound && b.allItemsFound) return 1;
      // Then sort by items found count (more is better)
      if (a.itemsFoundCount !== b.itemsFoundCount) return b.itemsFoundCount - a.itemsFoundCount;
      // Then by total price
      return a.total - b.total;
    });

    // Determine best deal — cheapest platform with all items found
    let bestDeal = null;
    const completeOptions = platforms.filter(p => p.allItemsFound && p.total > 0);
    if (completeOptions.length > 0) {
      const cheapest = completeOptions.reduce((min, p) => p.total < min.total ? p : min);
      bestDeal = {
        platform: cheapest.platform,
        displayName: cheapest.displayName,
        total: cheapest.total,
        savings: null
      };

      // Calculate savings vs most expensive complete option
      const mostExpensive = completeOptions.reduce((max, p) => p.total > max.total ? p : max);
      if (mostExpensive.total > cheapest.total) {
        bestDeal.savings = Math.round((mostExpensive.total - cheapest.total) * 100) / 100;
      }
    }

    const response = {
      itemCount: items.length,
      platforms,
      bestDeal
    };

    console.log(`[Cart Compare] Done — ${platforms.length} platforms compared`);
    if (bestDeal) {
      console.log(`[Cart Compare] Best deal: ${bestDeal.displayName} at ₹${bestDeal.total}`);
    }

    return res.json(response);

  } catch (err) {
    console.error('[Cart Compare] Error:', err);
    return res.status(500).json({ error: 'Failed to compare cart' });
  }
});

// ─── Helpers ────────────────────────────────────────────────────────────

async function getCachedItemPrice(productName, platformName, pincode) {
  try {
    const snapshot = await prisma.priceSnapshot.findFirst({
      where: {
        fetchedAt: { gte: new Date(Date.now() - CACHE_TTL_MS) },
        listing: {
          platform: { name: platformName },
          product: {
            canonicalName: { contains: productName.toLowerCase().slice(0, 50) }
          }
        },
        ...(pincode ? { OR: [{ pincode }, { pincode: null }] } : {})
      },
      include: {
        listing: { include: { platform: true } }
      },
      orderBy: { fetchedAt: 'desc' }
    });

    if (!snapshot) return null;

    return {
      price: snapshot.price,
      inStock: snapshot.inStock,
      titleOnSite: snapshot.listing.titleOnSite,
      url: snapshot.listing.externalUrl
    };
  } catch (err) {
    return null;
  }
}

async function persistItemResult(productName, brand, platformName, matchResult, pincode) {
  try {
    let product = await prisma.product.findFirst({
      where: { canonicalName: productName.toLowerCase().slice(0, 100) }
    });

    if (!product) {
      product = await prisma.product.create({
        data: {
          canonicalName: productName.toLowerCase().slice(0, 100),
          brand: brand || null
        }
      });
    }

    const platform = await prisma.platform.findUnique({ where: { name: platformName } });
    if (!platform) return;

    const listing = await prisma.productListing.upsert({
      where: {
        platformId_externalUrl: {
          platformId: platform.id,
          externalUrl: matchResult.url || `${platform.baseUrl}/search/${encodeURIComponent(productName)}`
        }
      },
      update: { titleOnSite: matchResult.title },
      create: {
        productId: product.id,
        platformId: platform.id,
        externalUrl: matchResult.url || `${platform.baseUrl}/search/${encodeURIComponent(productName)}`,
        titleOnSite: matchResult.title
      }
    });

    await prisma.priceSnapshot.create({
      data: {
        listingId: listing.id,
        pincode: pincode || null,
        price: matchResult.price,
        inStock: matchResult.inStock ?? true
      }
    });
  } catch (err) {
    console.error('[Cart Persist] Error:', err.message);
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = router;
