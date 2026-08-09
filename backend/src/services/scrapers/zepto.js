/**
 * scrapers/zepto.js — Zepto (zeptonow.com) product scraper.
 * Uses Puppeteer for JS-rendered pages.
 * Zepto is a quick-commerce platform — prices are pincode-dependent.
 */

const puppeteer = require('puppeteer');

const BASE_URL = 'https://www.zeptonow.com';

/**
 * Search Zepto for a product.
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
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
    );

    // Go directly to search URL (skip homepage — it redirects and destroys the page context)
    const searchUrl = `${BASE_URL}/search?query=${encodeURIComponent(query)}`;
    
    try {
      await page.goto(searchUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 15000
      });
    } catch (navErr) {
      // Zepto sometimes redirects during navigation — retry once
      console.warn('[Zepto] Initial navigation issue, retrying...', navErr.message);
      await delay(2000);
      await page.goto(searchUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 15000
      });
    }

    // Wait for content to render
    await delay(3000);

    // Extract product data
    const results = await page.evaluate(() => {
      const items = [];

      // Zepto product links contain '/pn/'
      const productElements = document.querySelectorAll('a[href*="/pn/"]');

      productElements.forEach((el, i) => {
        if (items.length >= 5) return;

        // URL
        const href = el.getAttribute('href') || '';
        const url = href.startsWith('http') ? href : `https://www.zepto.com${href}`;

        // Deduplicate
        if (items.some(it => it.url === url)) return;

        // Title - often reliable in img alt text or h5
        let title = '';
        const img = el.querySelector('img');
        if (img && img.alt && img.alt.length > 3) {
          title = img.alt;
        } else {
          const heading = el.querySelector('h5, h4, h3, p');
          if (heading) title = heading.textContent.trim();
        }
        
        // Fallback title
        if (!title || title.length < 2) {
          const rawText = el.textContent.trim();
          title = rawText.replace(/ADD|₹\d+|OFF/gi, '').trim().substring(0, 100);
        }

        if (!title || title.length < 2) return;

        // Price
        let price = null;
        const priceEls = el.querySelectorAll('span');
        for (const pe of priceEls) {
          const text = pe.textContent.trim();
          if (/^₹\s*\d+/.test(text) && pe.children.length === 0) {
            const match = text.replace(/[₹,\s]/g, '').match(/(\d+\.?\d*)/);
            if (match) {
              price = parseFloat(match[1]);
              break;
            }
          }
        }
        
        if (price === null) return;

        // Image
        const image = img?.src || '';

        // Stock
        const outOfStock = el.textContent.toLowerCase().includes('out of stock')
          || el.textContent.toLowerCase().includes('sold out');

        items.push({ title, price, url, inStock: !outOfStock, image });
      });

      return items;
    });

    console.log(`[Zepto] Found ${results.length} results for "${query}"`);
    return results;

  } catch (err) {
    console.error(`[Zepto] Search error for "${query}":`, err.message);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { search };
