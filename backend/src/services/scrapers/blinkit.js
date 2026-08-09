/**
 * scrapers/blinkit.js — Blinkit product scraper.
 * Uses Puppeteer for JS-rendered pages.
 * Blinkit is a quick-commerce platform — prices are pincode-dependent.
 *
 * Updated selectors (July 2026):
 *   - Location input: input[name="select-locality"]
 *   - Product cards: div[role="button"][id] (numeric IDs)
 *   - Title: .tw-text-300.tw-font-semibold.tw-line-clamp-2
 *   - Price: .tw-text-200.tw-font-semibold (contains ₹)
 *   - Image: img inside card (cdn.grofers.com)
 */

const puppeteer = require('puppeteer');

const BASE_URL = 'https://blinkit.com';

/**
 * Search Blinkit for a product.
 * @param {string} query - Product name to search for
 * @param {string} pincode - Pincode for location-based pricing
 * @returns {Array} - Array of { title, price, url, inStock, image }
 */
async function search(query, pincode = null) {
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--window-size=1280,800'
      ],
      timeout: 15000
    });

    const page = await browser.newPage();

    // Set realistic viewport and user agent
    await page.setViewport({ width: 1280, height: 800 });
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
    );

    // If pincode is provided, set location first via the homepage modal
    if (pincode) {
      try {
        await page.goto(BASE_URL, { waitUntil: 'networkidle2', timeout: 20000 });
        await delay(2000);

        // Blinkit shows a location modal on first visit.
        // The input has name="select-locality" and placeholder "search delivery location"
        const locationInput = await page.$('input[name="select-locality"]');
        if (locationInput) {
          await locationInput.click({ clickCount: 3 });
          await locationInput.type(pincode, { delay: 50 });
          await delay(2000);

          // Click the first suggestion from the dropdown
          // Suggestions appear in LocationSearchList__LocationDetailContainer divs
          const suggestion = await page.$('[class*="LocationSearchList__LocationDetailContainer"]');
          if (suggestion) {
            await suggestion.click();
            await delay(2000);
            console.log(`[Blinkit] Location set to pincode: ${pincode}`);
          } else {
            console.warn('[Blinkit] No location suggestions appeared');
          }
        } else {
          console.warn('[Blinkit] Location input not found on homepage');
        }
      } catch (e) {
        console.warn('[Blinkit] Could not set pincode:', e.message);
      }
    }

    // Navigate to search results
    const searchUrl = `${BASE_URL}/s/?q=${encodeURIComponent(query)}`;
    await page.goto(searchUrl, {
      waitUntil: 'networkidle2',
      timeout: 20000
    });

    // Wait for products to load
    await delay(3000);

    // Extract product data from the page
    const results = await page.evaluate(() => {
      const items = [];

      // Product cards are div[role="button"] with numeric IDs
      const allButtons = document.querySelectorAll('div[role="button"][id]');
      const productCards = [];
      for (const btn of allButtons) {
        if (/^\d+$/.test(btn.id)) {
          productCards.push(btn);
        }
      }

      for (let i = 0; i < Math.min(productCards.length, 5); i++) {
        const el = productCards[i];

        // Title — div with class containing tw-text-300 and tw-line-clamp-2
        const titleEl = el.querySelector('.tw-text-300.tw-font-semibold.tw-line-clamp-2');
        const title = titleEl?.textContent?.trim() || '';
        if (!title || title.length < 2) continue;

        // Price — div with class tw-text-200 tw-font-semibold containing ₹
        let price = null;
        const priceCandidates = el.querySelectorAll('.tw-text-200.tw-font-semibold');
        for (const pe of priceCandidates) {
          const text = pe.textContent.trim();
          if (/^₹\s*\d+/.test(text)) {
            const match = text.replace(/[₹,\s]/g, '').match(/(\d+\.?\d*)/);
            if (match) {
              price = parseFloat(match[1]);
              break;
            }
          }
        }

        if (price === null) continue;

        // URL — Blinkit uses div[role="button"] instead of <a> tags,
        // so we construct a URL from the product ID
        const productId = el.id;
        const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
        const url = `https://blinkit.com/prn/${slug}/prid/${productId}`;

        // Image
        const img = el.querySelector('img');
        const image = img?.src || '';

        // Stock — check for "out of stock" / "sold out" text
        const cardText = el.textContent.toLowerCase();
        const outOfStock = cardText.includes('out of stock')
          || cardText.includes('sold out')
          || cardText.includes('currently unavailable');

        items.push({ title, price, url, inStock: !outOfStock, image });
      }

      return items;
    });

    console.log(`[Blinkit] Found ${results.length} results for "${query}"`);
    return results;

  } catch (err) {
    console.error(`[Blinkit] Search error for "${query}":`, err.message);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { search };
