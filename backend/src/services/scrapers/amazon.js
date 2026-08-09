/**
 * scrapers/amazon.js — Amazon.in product scraper.
 * Uses Cheerio for static HTML parsing.
 * Searches Amazon.in for a product name and extracts title, price, URL, stock status.
 */

const axios = require('axios');
const cheerio = require('cheerio');

const BASE_URL = 'https://www.amazon.in';
const SEARCH_URL = `${BASE_URL}/s`;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept-Language': 'en-IN,en;q=0.9,hi;q=0.8',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Encoding': 'gzip, deflate, br',
  'Connection': 'keep-alive',
  'Cache-Control': 'no-cache'
};

/**
 * Search Amazon.in for a product.
 * @param {string} query - Product name to search for
 * @param {string} pincode - Not used for Amazon (nationwide pricing)
 * @returns {Array} - Array of { title, price, url, inStock, image }
 */
async function search(query, pincode = null) {
  try {
    // Add a small random delay to be respectful
    await delay(1000 + Math.random() * 2000);

    const response = await axios.get(SEARCH_URL, {
      params: {
        k: query,
        ref: 'nb_sb_noss'
      },
      headers: HEADERS,
      timeout: 15000
    });

    const $ = cheerio.load(response.data);
    const results = [];

    // Parse search results
    $('[data-component-type="s-search-result"]').each((i, el) => {
      if (i >= 5) return false; // Limit to top 5 results

      const $el = $(el);
      const asin = $el.attr('data-asin');
      if (!asin) return;

      // Brand — found in the h2 span
      const brand = $el.find('h2 span.a-size-base-plus').first().text().trim();

      // Title — found in the product title link (a.s-line-clamp-3) or fallback
      let title = '';
      const titleLink = $el.find('a.s-line-clamp-3');
      if (titleLink.length) {
        title = titleLink.text().trim();
      }
      if (!title) {
        // Fallback: try h2 text minus the brand
        const h2Text = $el.find('h2').text().trim();
        title = brand ? h2Text.replace(brand, '').trim() : h2Text;
      }
      if (!title || title.length < 3) return;

      // Prepend brand to title if not already included
      if (brand && !title.toLowerCase().includes(brand.toLowerCase())) {
        title = `${brand} ${title}`;
      }

      // Price
      const priceWhole = $el.find('.a-price .a-price-whole').first().text().replace(/[,.\s]/g, '');
      const priceFraction = $el.find('.a-price .a-price-fraction').first().text().trim() || '00';
      const priceOffscreen = $el.find('.a-price .a-offscreen').first().text().trim();

      let price = null;
      if (priceWhole) {
        price = parseFloat(`${priceWhole}.${priceFraction}`);
      } else if (priceOffscreen) {
        const match = priceOffscreen.replace(/[₹,\s]/g, '').match(/(\d+\.?\d*)/);
        if (match) price = parseFloat(match[1]);
      }

      if (price === null || price <= 0) return;

      // URL — from the title link or any product link, or construct from ASIN
      let url = '';
      const href = titleLink.attr('href')
        || $el.find('a[href*="/dp/"]').first().attr('href')
        || '';
      if (href && href.length > 5) {
        url = href.startsWith('http') ? href : `${BASE_URL}${href}`;
      } else {
        url = `${BASE_URL}/dp/${asin}`;
      }

      // Stock status
      const outOfStock = $el.find('.a-color-error').text().toLowerCase().includes('out of stock')
        || $el.find('.a-color-price').text().toLowerCase().includes('unavailable');

      // Image
      const image = $el.find('.s-image').attr('src') || '';

      results.push({
        title,
        price,
        url: url.split('/ref=')[0], // Clean tracking params
        inStock: !outOfStock,
        image,
        asin
      });
    });

    console.log(`[Amazon] Found ${results.length} results for "${query}"`);
    return results;

  } catch (err) {
    if (err.response?.status === 503) {
      console.warn('[Amazon] Rate limited (503). Backing off...');
    } else if (err.response?.status === 403) {
      console.warn('[Amazon] Blocked (403). May need to rotate User-Agent.');
    }
    console.error(`[Amazon] Search error for "${query}":`, err.message);
    return [];
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { search };
