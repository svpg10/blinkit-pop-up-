/**
 * scrapers/flipkart.js — Flipkart product scraper.
 * Uses Cheerio for static HTML parsing.
 * Searches Flipkart for a product name and extracts title, price, URL, stock status.
 */

const axios = require('axios');
const cheerio = require('cheerio');

const BASE_URL = 'https://www.flipkart.com';
const SEARCH_URL = `${BASE_URL}/search`;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept-Language': 'en-IN,en;q=0.9,hi;q=0.8',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Connection': 'keep-alive'
};

/**
 * Search Flipkart for a product.
 * @param {string} query - Product name to search for
 * @param {string} pincode - Not used for Flipkart main pricing
 * @returns {Array} - Array of { title, price, url, inStock, image }
 */
async function search(query, pincode = null) {
  try {
    await delay(1000 + Math.random() * 2000);

    const response = await axios.get(SEARCH_URL, {
      params: { q: query },
      headers: HEADERS,
      timeout: 15000
    });

    const $ = cheerio.load(response.data);
    const results = [];

    // Flipkart uses dynamic class names — try multiple strategies

    // Strategy 1: Look for product cards with links
    // Common patterns: product containers with title links and price divs
    $('a[href*="/p/"]').each((i, el) => {
      if (results.length >= 5) return false;

      const $el = $(el);
      const $card = $el.closest('div[data-id]').length ? $el.closest('div[data-id]') : $el.parent().parent();

      // URL — extract early so we can deduplicate
      const href = $el.attr('href') || '';
      const url = (href.startsWith('http') ? href : `${BASE_URL}${href}`).split('?')[0];

      // Skip if we already have a result with the same URL
      if (results.some(r => r.url === url)) return;

      // Title — try multiple selectors, but filter out price-like text
      let title = '';
      const titleCandidates = [];
      $card.find('a[href*="/p/"] div, a[href*="/p/"] span').each((_, titleEl) => {
        const text = $(titleEl).text().trim();
        // Skip price-like text, discount text, or too-short text
        if (text.length >= 5 && text.length <= 300
            && !/^₹/.test(text)
            && !/^\d+%\s*off$/i.test(text)
            && !/^[\d,₹%\s]+$/.test(text)) {
          titleCandidates.push(text);
        }
      });
      // Pick the longest non-price candidate as the title
      if (titleCandidates.length > 0) {
        title = titleCandidates.reduce((a, b) => a.length >= b.length ? a : b);
      }
      if (!title) {
        const attrTitle = $el.attr('title') || '';
        if (attrTitle.length >= 3 && !/^₹/.test(attrTitle)) {
          title = attrTitle;
        }
      }
      if (!title || title.length < 3) return;

      // Price — look for ₹ symbol followed by digits
      let price = null;
      $card.find('div, span').each((_, priceEl) => {
        if (price) return;
        const text = $(priceEl).text().trim();
        if (/^₹[\s]*[\d,]+$/.test(text) && text.length < 15) {
          const match = text.replace(/[₹,\s]/g, '').match(/(\d+)/);
          if (match) price = parseFloat(match[1]);
        }
      });

      if (price === null || price <= 0) return;

      // Image
      const image = $card.find('img').first().attr('src') || '';

      // Deduplicate by title as well
      if (results.some(r => r.title === title)) return;

      results.push({
        title,
        price,
        url,
        inStock: true,
        image
      });
    });

    // Strategy 2: If strategy 1 found nothing, try JSON-LD in search page
    if (results.length === 0) {
      $('script[type="application/ld+json"]').each((_, el) => {
        try {
          const data = JSON.parse($(el).html());
          if (data.itemListElement) {
            data.itemListElement.slice(0, 5).forEach(item => {
              const product = item.item || item;
              if (product.name && product.offers?.price) {
                results.push({
                  title: product.name,
                  price: parseFloat(product.offers.price),
                  url: product.url || product['@id'] || '',
                  inStock: product.offers?.availability !== 'OutOfStock',
                  image: product.image || ''
                });
              }
            });
          }
        } catch (e) { /* skip invalid JSON */ }
      });
    }

    console.log(`[Flipkart] Found ${results.length} results for "${query}"`);
    return results;

  } catch (err) {
    console.error(`[Flipkart] Search error for "${query}":`, err.message);
    return [];
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { search };
