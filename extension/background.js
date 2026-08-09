/**
 * background.js — Price Compare service worker.
 * 
 * Listens for COMPARE_PRICES and COMPARE_CART messages from the content script,
 * retrieves pincode from chrome.storage.sync,
 * calls the backend /api/compare or /api/compare-cart endpoint,
 * returns results to the content script.
 */

const BACKEND_URL = 'http://localhost:3000';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'COMPARE_PRICES') {
    handleCompare(message.product)
      .then(sendResponse)
      .catch(err => {
        console.error('[Price Compare BG] Error:', err);
        sendResponse({ error: err.message || 'Unknown error occurred' });
      });
    return true; // Keep message channel open for async response
  } else if (message.type === 'COMPARE_CART') {
    handleCompareCart(message.items)
      .then(sendResponse)
      .catch(err => {
        console.error('[Price Compare BG] Error:', err);
        sendResponse({ error: err.message || 'Unknown error occurred' });
      });
    return true;
  }
});

async function handleCompare(product) {
  // Get saved pincode
  const storage = await chrome.storage.sync.get(['pincode']);
  const pincode = storage.pincode || null;

  try {
    const response = await fetch(`${BACKEND_URL}/api/compare`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        productName: product.title,
        brand: product.brand || '',
        price: product.price,
        imageUrl: product.image || '',
        sourceUrl: product.url || '',
        sourcePlatform: product.platform || '',
        pincode
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Backend returned ${response.status}: ${errText}`);
    }

    const data = await response.json();

    // Normalize response format for content script
    if (Array.isArray(data)) {
      return { results: normalizeResults(data) };
    } else if (data.results) {
      return { results: normalizeResults(data.results) };
    } else if (data.message) {
      // Cache miss / in-progress message
      return { results: [], message: data.message };
    }

    return { results: [] };
  } catch (err) {
    if (err.message.includes('Failed to fetch') || err.message.includes('NetworkError')) {
      return { error: 'Cannot connect to the Price Compare backend. Make sure the server is running on localhost:3000.' };
    }
    return { error: err.message };
  }
}

async function handleCompareCart(items) {
  // Get saved pincode
  const storage = await chrome.storage.sync.get(['pincode']);
  const pincode = storage.pincode || null;

  try {
    const response = await fetch(`${BACKEND_URL}/api/compare-cart`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        items,
        pincode
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Backend returned ${response.status}: ${errText}`);
    }

    const data = await response.json();
    return data;
  } catch (err) {
    if (err.message.includes('Failed to fetch') || err.message.includes('NetworkError')) {
      return { error: 'Cannot connect to the Price Compare backend. Make sure the server is running on localhost:3000.' };
    }
    return { error: err.message };
  }
}

function normalizeResults(results) {
  return results.map(r => ({
    platform: r.listing?.platform?.name || r.platform || '',
    title: r.listing?.titleOnSite || r.titleOnSite || r.title || '',
    price: r.price ?? null,
    inStock: r.inStock ?? true,
    url: r.listing?.externalUrl || r.externalUrl || r.url || '',
    titleOnSite: r.listing?.titleOnSite || r.titleOnSite || ''
  }));
}
