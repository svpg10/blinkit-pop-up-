/**
 * scrapers/instamart.js — Swiggy Instamart product scraper.
 * Uses Puppeteer for JS-rendered pages.
 * Instamart is a quick-commerce platform — prices are pincode-dependent.
 */

const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
puppeteer.use(StealthPlugin());

const BASE_URL = 'https://www.swiggy.com/instamart';

/**
 * Search Swiggy Instamart for a product.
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

    await page.setViewport({ width: 1280, height: 800 });

    // Navigate to Instamart
    await page.goto(BASE_URL, {
      waitUntil: 'networkidle2',
      timeout: 25000
    });

    // Try to set location via pincode
    if (pincode) {
      try {
        // Look for location prompt
        const locationBtn = await page.$('[class*="location"], [data-testid*="location"], [class*="Address"], button[class*="deliver"]');
        if (locationBtn) {
          await locationBtn.click();
          await delay(1500);

          const input = await page.$('input[placeholder*="area"], input[placeholder*="location"], input[placeholder*="search"], input[placeholder*="address"]');
          if (input) {
            await input.click({ clickCount: 3 });
            await input.type(pincode, { delay: 50 });
            await delay(2000);

            const suggestion = await page.$('[class*="suggestion"], [class*="result"], [class*="address-item"]');
            if (suggestion) {
              await suggestion.click();
              await delay(2000);
            }
          }
        }
      } catch (e) {
        console.warn('[Instamart] Could not set pincode:', e.message);
      }
    }

    // Search for the product
    try {
      // Click on search icon/bar
      const searchTrigger = await page.$('input[placeholder*="Search"], [class*="SearchBar"], [data-testid*="search"], [class*="search"]');
      if (searchTrigger) {
        await searchTrigger.click();
        await delay(500);
        await searchTrigger.type(query, { delay: 30 });
        await delay(500);
        await page.keyboard.press('Enter');
        await delay(3000);
      } else {
        // Try direct search URL
        await page.goto(`${BASE_URL}/search?query=${encodeURIComponent(query)}`, {
          waitUntil: 'networkidle2',
          timeout: 20000
        });
        await delay(2000);
      }
    } catch (e) {
      console.warn('[Instamart] Search navigation failed:', e.message);
    }

    // Extract product data
    const results = await page.evaluate(() => {
      const items = [];

      // Try multiple selectors for product cards
      const selectors = [
        '[class*="ProductCard"]',
        '[class*="product-card"]',
        '[class*="ProductContainer"]',
        'a[href*="/product"]',
        'div[role="listitem"]'
      ];

      let productElements = [];
      for (const sel of selectors) {
        productElements = document.querySelectorAll(sel);
        if (productElements.length > 0) break;
      }

      // If no specific selectors found, try general approach
      if (productElements.length === 0) {
        // Look for elements containing price + title pattern
        const allLinks = document.querySelectorAll('a[href*="/instamart"]');
        productElements = Array.from(allLinks).filter(el => {
          const text = el.textContent;
          return text.includes('₹') && text.length > 5 && text.length < 300;
        });
      }

      productElements.forEach((el, i) => {
        if (i >= 5) return;

        // Title
        let title = '';
        const titleEl = el.querySelector('h3, h2, h4, [class*="Title"], [class*="name"], [class*="Name"]');
        if (titleEl) title = titleEl.textContent.trim();
        if (!title) {
          const textEls = el.querySelectorAll('span, p, div');
          for (const te of textEls) {
            const t = te.textContent.trim();
            if (t.length > 3 && t.length < 150 && !t.startsWith('₹') && !t.includes('Add')) {
              title = t;
              break;
            }
          }
        }
        if (!title || title.length < 2) return;

        // Price
        let price = null;
        const priceEls = el.querySelectorAll('span, div, p');
        for (const pe of priceEls) {
          const text = pe.textContent.trim();
          if (/^₹\s*\d+/.test(text) && text.length < 12 && pe.children.length === 0) {
            const match = text.replace(/[₹,\s]/g, '').match(/(\d+\.?\d*)/);
            if (match) {
              price = parseFloat(match[1]);
              break;
            }
          }
        }
        if (price === null) return;

        // URL
        const link = el.tagName === 'A' ? el : el.querySelector('a');
        const href = link?.getAttribute('href') || '';
        const url = href.startsWith('http') ? href : `https://www.swiggy.com${href}`;

        // Image
        const img = el.querySelector('img');
        const image = img?.src || '';

        // Stock
        const outOfStock = el.textContent.toLowerCase().includes('out of stock')
          || el.textContent.toLowerCase().includes('sold out')
          || el.textContent.toLowerCase().includes('not available');

        items.push({ title, price, url, inStock: !outOfStock, image });
      });

      if (document.body?.textContent?.includes('Request Blocked')) {
        return { blocked: true, items: [] };
      }
      return { blocked: false, items };
    });

    if (results.blocked) {
      console.warn(`[Instamart] Blocked by Swiggy bot protection for "${query}". Returning empty results.`);
      return [];
    }

    console.log(`[Instamart] Found ${results.items.length} results for "${query}"`);
    return results.items;

  } catch (err) {
    console.error(`[Instamart] Search error for "${query}":`, err.message);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { search };
