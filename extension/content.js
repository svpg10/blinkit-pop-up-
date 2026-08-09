/**
 * content.js — Price Compare extension content script.
 * 
 * Runs on: flipkart.com, amazon.in, blinkit.com, zeptonow.com, swiggy.com/instamart
 */

(function () {
  'use strict';

  if (window.__priceCompareInjected) return;
  window.__priceCompareInjected = true;

  // ─── Site Detection ───────────────────────────────────────────────────
  const SITE_DETECTORS = {
    amazon: {
      test: () => location.hostname.includes('amazon.in'),
      isProductPage: () => !!document.querySelector('#productTitle') || !!document.querySelector('#title'),
      isCartPage: () => location.pathname.includes('/cart') || location.pathname.includes('/view.html'),
      extract: () => {
        const title = getText('#productTitle') || getText('#title') || getMeta('og:title');
        const priceEl = document.querySelector('.a-price .a-offscreen')
          || document.querySelector('.priceToPay .a-price-whole')
          || document.querySelector('#priceblock_ourprice');
        let price = priceEl ? priceEl.textContent.trim() : getMeta('product:price:amount');
        price = parsePrice(price);
        const brand = getText('#bylineInfo') || extractBrandFromTitle(title);
        const image = getAttr('#landingImage', 'src') || getMeta('og:image');
        const url = canonicalUrl();
        return { title, price, brand, image, url, platform: 'amazon' };
      },
      extractCartItems: () => {
        const items = [];
        const itemElements = document.querySelectorAll('.sc-list-item');
        itemElements.forEach(el => {
          const title = el.querySelector('.sc-product-title, .a-list-item a.sc-product-link')?.textContent?.trim();
          if (!title) return;
          const priceText = el.querySelector('.sc-price, .sc-product-price')?.textContent?.trim();
          const price = parsePrice(priceText);
          const brand = extractBrandFromTitle(title);
          
          let quantity = 1;
          const qtySelect = el.querySelector('select[name^="quantity"]');
          if (qtySelect) {
            quantity = parseInt(qtySelect.value, 10);
          } else {
            const qtyInput = el.querySelector('input[name^="quantity"]');
            if (qtyInput) quantity = parseInt(qtyInput.value, 10);
          }
          if (isNaN(quantity) || quantity < 1) quantity = 1;

          items.push({ name: title, brand, price, quantity });
        });
        return items;
      }
    },

    flipkart: {
      test: () => location.hostname.includes('flipkart.com'),
      isProductPage: () => {
        return !!getJsonLd() || !!document.querySelector('h1') || !!getMeta('og:title');
      },
      isCartPage: () => location.pathname.includes('/viewcart') || location.pathname.includes('/checkout/cart'),
      extract: () => {
        const jsonLd = getJsonLd();
        let title, price, brand, image;
        if (jsonLd) {
          title = jsonLd.name || '';
          price = jsonLd.offers?.price || jsonLd.offers?.lowPrice || '';
          brand = jsonLd.brand?.name || '';
          image = jsonLd.image?.[0] || jsonLd.image || '';
        }
        if (!title) title = getMeta('og:title') || getText('h1') || '';
        if (!price) {
          const priceEl = document.querySelector('div[class*="CxhG"] div[class*="Nx9bq"]') || findPriceElement();
          price = priceEl ? parsePrice(priceEl.textContent) : '';
        } else {
          price = parsePrice(String(price));
        }
        if (!brand) brand = extractBrandFromBreadcrumb() || extractBrandFromTitle(title);
        if (!image) image = getMeta('og:image') || getAttr('img[loading="eager"]', 'src');
        const url = canonicalUrl();
        return { title, price, brand, image, url, platform: 'flipkart' };
      },
      extractCartItems: () => {
        const items = [];
        const itemElements = document.querySelectorAll('a[href*="/p/"]').length > 0 
          ? document.querySelectorAll('a[href*="/p/"]') 
          : [];
          
        const processed = new Set();
        
        itemElements.forEach(el => {
          const container = el.closest('div[class*="cHzl"]') || el.parentElement.parentElement;
          if (!container || processed.has(container)) return;
          processed.add(container);
          
          const title = el.textContent?.trim() || el.getAttribute('title');
          if (!title) return;
          
          let price = null;
          container.querySelectorAll('span, div').forEach(node => {
            if (price) return;
            const text = node.textContent?.trim();
            if (/^₹[\s]*[\d,]+$/.test(text) && text.length < 15) {
              price = parsePrice(text);
            }
          });
          
          let quantity = 1;
          const qtyInput = container.querySelector('input[type="text"]');
          if (qtyInput && parseInt(qtyInput.value, 10)) {
            quantity = parseInt(qtyInput.value, 10);
          }
          
          const brand = extractBrandFromTitle(title);
          items.push({ name: title, brand, price, quantity });
        });
        return items;
      }
    },

    blinkit: {
      test: () => location.hostname.includes('blinkit.com'),
      isProductPage: () => location.pathname.includes('/prn/') || !!document.querySelector('h1'),
      isCartPage: () => !!document.querySelector('[class*="Cart__Container"], [class*="cart-drawer"]'),
      extract: () => {
        const title = getMeta('og:title') || getText('h1') || '';
        const price = parsePrice(getMeta('product:price:amount') || findQuickCommercePrice());
        const brand = extractBrandFromTitle(title);
        const image = getMeta('og:image') || '';
        const url = canonicalUrl();
        return { title, price, brand, image, url, platform: 'blinkit' };
      },
      extractCartItems: () => {
        const items = [];
        const itemRows = document.querySelectorAll('[class*="CartItem__Container"], [class*="cart-item"]');
        itemRows.forEach(el => {
          const title = el.querySelector('[class*="Title"], [class*="name"]')?.textContent?.trim();
          if (!title) return;
          
          let price = null;
          el.querySelectorAll('div, span').forEach(pe => {
            const text = pe.textContent.trim();
            if (/^₹\s*\d+/.test(text) && text.length < 12 && pe.children.length === 0) {
              price = parsePrice(text);
            }
          });
          
          let quantity = 1;
          const qtyEl = el.querySelector('[class*="Quantity"], [class*="count"]');
          if (qtyEl) {
            const num = parseInt(qtyEl.textContent.trim(), 10);
            if (!isNaN(num)) quantity = num;
          }
          
          items.push({ name: title, brand: extractBrandFromTitle(title), price, quantity });
        });
        return items;
      }
    },

    zepto: {
      test: () => location.hostname.includes('zeptonow.com'),
      isProductPage: () => location.pathname.includes('/product') || !!document.querySelector('h1'),
      isCartPage: () => !!document.querySelector('[class*="Cart"], [class*="CartDrawer"], [data-testid*="cart"]'),
      extract: () => {
        const title = getMeta('og:title') || getText('h1') || '';
        const price = parsePrice(getMeta('product:price:amount') || findQuickCommercePrice());
        const brand = extractBrandFromTitle(title);
        const image = getMeta('og:image') || '';
        const url = canonicalUrl();
        return { title, price, brand, image, url, platform: 'zepto' };
      },
      extractCartItems: () => {
        const items = [];
        const itemRows = document.querySelectorAll('[class*="CartItem"], [class*="itemCard"], [data-testid*="cart-item"]');
        itemRows.forEach(el => {
          const title = el.querySelector('h4, [class*="Title"], [class*="name"]')?.textContent?.trim();
          if (!title) return;
          
          let price = null;
          el.querySelectorAll('span, div, p').forEach(pe => {
            const text = pe.textContent.trim();
            if (/^₹\s*\d+/.test(text) && text.length < 12 && pe.children.length === 0) {
              price = parsePrice(text);
            }
          });
          
          let quantity = 1;
          const qtyEl = el.querySelector('span[class*="count"], [class*="quantity"]');
          if (qtyEl) {
            const num = parseInt(qtyEl.textContent.trim(), 10);
            if (!isNaN(num)) quantity = num;
          }
          
          items.push({ name: title, brand: extractBrandFromTitle(title), price, quantity });
        });
        return items;
      }
    },

    instamart: {
      test: () => location.hostname.includes('swiggy.com') && location.pathname.startsWith('/instamart'),
      isProductPage: () => location.pathname.includes('/product') || !!document.querySelector('h1'),
      isCartPage: () => !!document.querySelector('[class*="Cart"], [class*="cart-container"]'),
      extract: () => {
        const title = getMeta('og:title') || getText('h1') || '';
        const price = parsePrice(getMeta('product:price:amount') || findQuickCommercePrice());
        const brand = extractBrandFromTitle(title);
        const image = getMeta('og:image') || '';
        const url = canonicalUrl();
        return { title, price, brand, image, url, platform: 'instamart' };
      },
      extractCartItems: () => {
        const items = [];
        const itemRows = document.querySelectorAll('[class*="CartItem"], [class*="item-row"]');
        itemRows.forEach(el => {
          const title = el.querySelector('[class*="Title"], [class*="name"]')?.textContent?.trim();
          if (!title) return;
          
          let price = null;
          el.querySelectorAll('span, div, p').forEach(pe => {
            const text = pe.textContent.trim();
            if (/^₹\s*\d+/.test(text) && text.length < 12 && pe.children.length === 0) {
              price = parsePrice(text);
            }
          });
          
          let quantity = 1;
          const qtyEl = el.querySelector('[class*="quantity"], [class*="count"]');
          if (qtyEl) {
            const num = parseInt(qtyEl.textContent.trim(), 10);
            if (!isNaN(num)) quantity = num;
          }
          
          items.push({ name: title, brand: extractBrandFromTitle(title), price, quantity });
        });
        return items;
      }
    }
  };

  // ─── DOM Utility Helpers ──────────────────────────────────────────────
  function getText(selector) {
    const el = document.querySelector(selector);
    return el ? el.textContent.trim() : '';
  }

  function getAttr(selector, attr) {
    const el = document.querySelector(selector);
    return el ? el.getAttribute(attr) : '';
  }

  function getMeta(property) {
    const el = document.querySelector(`meta[property="${property}"]`)
      || document.querySelector(`meta[name="${property}"]`);
    return el ? el.getAttribute('content') : '';
  }

  function getJsonLd() {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of scripts) {
      try {
        const data = JSON.parse(script.textContent);
        if (data['@type'] === 'Product') return data;
        if (Array.isArray(data)) {
          const product = data.find(d => d['@type'] === 'Product');
          if (product) return product;
        }
        if (data['@graph']) {
          const product = data['@graph'].find(d => d['@type'] === 'Product');
          if (product) return product;
        }
      } catch (e) { /* skip invalid JSON-LD */ }
    }
    return null;
  }

  function parsePrice(raw) {
    if (!raw) return null;
    const str = String(raw).replace(/[₹,\s]/g, '');
    const match = str.match(/(\d+(?:\.\d{1,2})?)/);
    return match ? parseFloat(match[1]) : null;
  }

  function canonicalUrl() {
    // Single Page Apps often have stale canonical tags. 
    // Use location.href (and strip query params to keep it clean)
    try {
      const url = new URL(location.href);
      return url.origin + url.pathname;
    } catch (e) {
      return location.href;
    }
  }

  function extractBrandFromTitle(title) {
    if (!title) return '';
    const parts = title.split(/\s[-–|]/);
    return parts.length > 1 ? parts[0].trim() : '';
  }

  function extractBrandFromBreadcrumb() {
    const breadcrumbs = document.querySelectorAll('a[class*="breadcrumb"], nav a, div[class*="_1MR4o5"] a');
    if (breadcrumbs.length >= 2) {
      return breadcrumbs[breadcrumbs.length - 1].textContent.trim();
    }
    return '';
  }

  function findPriceElement() {
    const allElements = document.querySelectorAll('div, span');
    for (const el of allElements) {
      if (el.children.length > 3) continue;
      const text = el.textContent.trim();
      if (/^₹[\s]*[\d,]+/.test(text) && text.length < 15) {
        return el;
      }
    }
    return null;
  }

  function findQuickCommercePrice() {
    const candidates = document.querySelectorAll('span, div, p');
    for (const el of candidates) {
      const text = el.textContent.trim();
      if (/^₹\s*\d+/.test(text) && text.length < 12 && el.children.length === 0) {
        return text;
      }
    }
    return '';
  }

  // ─── Detect Current Site ──────────────────────────────────────────────
  function detectSite() {
    for (const [name, detector] of Object.entries(SITE_DETECTORS)) {
      if (detector.test()) return { name, detector };
    }
    return null;
  }

  // ─── Compare Button ──────────────────────────────────────────────────
  function injectCompareButton(mode) {
    let btn = document.getElementById('pc-compare-btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'pc-compare-btn';
      btn.addEventListener('click', handleCompareClick);
      document.body.appendChild(btn);
    }

    const label = mode === 'cart' ? '🛒 Compare Cart' : '📊 Compare Prices';
    btn.dataset.mode = mode;
    btn.innerHTML = `<span>${label}</span>`;
  }

  function removeCompareButton() {
    const btn = document.getElementById('pc-compare-btn');
    if (btn) btn.remove();
  }

  // ─── Overlay Panel ────────────────────────────────────────────────────
  function createOverlay() {
    let overlay = document.getElementById('pc-overlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'pc-overlay';
    overlay.innerHTML = `
      <div class="pc-overlay-backdrop" id="pc-overlay-backdrop"></div>
      <div class="pc-panel" id="pc-panel">
        <div class="pc-panel-header">
          <div class="pc-panel-title">
            <span id="pc-panel-title-text">Price Comparison</span>
          </div>
          <button class="pc-close-btn" id="pc-close-btn" title="Close">✕</button>
        </div>
        <div class="pc-panel-body" id="pc-panel-body">
          <!-- Content injected dynamically -->
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    document.getElementById('pc-close-btn').addEventListener('click', closeOverlay);
    document.getElementById('pc-overlay-backdrop').addEventListener('click', closeOverlay);

    return overlay;
  }

  function closeOverlay() {
    const overlay = document.getElementById('pc-overlay');
    if (overlay) {
      overlay.classList.remove('pc-visible');
      setTimeout(() => overlay.remove(), 300);
    }
  }

  function showOverlay() {
    const overlay = createOverlay();
    overlay.offsetHeight;
    overlay.classList.add('pc-visible');
  }

  function setOverlayContent(html) {
    const body = document.getElementById('pc-panel-body');
    if (body) body.innerHTML = html;
  }

  function setOverlayTitle(text) {
    const titleEl = document.getElementById('pc-panel-title-text');
    if (titleEl) titleEl.textContent = text;
  }

  // ─── Rendering: Loading ─────────────────────────────────────────────────
  function showLoading(context) {
    showOverlay();
    if (context.mode === 'cart') {
      setOverlayTitle(`Cart Comparison · ${context.items.length} items`);
      setOverlayContent(`
        <div class="pc-loading">
          <div class="pc-loading-spinner"></div>
          <div class="pc-loading-text">Scanning cart items across all platforms...</div>
        </div>
        <div class="pc-skeleton-list">
          ${Array(3).fill('').map(() => `
            <div class="pc-skeleton-card">
              <div class="pc-skeleton pc-skeleton-logo"></div>
              <div class="pc-skeleton-details">
                <div class="pc-skeleton pc-skeleton-title"></div>
                <div class="pc-skeleton pc-skeleton-price"></div>
              </div>
            </div>
          `).join('')}
        </div>
      `);
    } else {
      setOverlayTitle('Price Comparison');
      setOverlayContent(`
        <div class="pc-current-product">
          ${context.productData.image ? `<img src="${escapeHtml(context.productData.image)}" class="pc-product-thumb" />` : ''}
          <div class="pc-product-info">
            <div class="pc-product-name">${escapeHtml(truncate(context.productData.title, 60))}</div>
            ${context.productData.price ? `<div class="pc-product-price">₹${Number(context.productData.price).toLocaleString('en-IN')}</div>` : ''}
          </div>
        </div>
        <div class="pc-loading">
          <div class="pc-loading-spinner"></div>
          <div class="pc-loading-text">Finding prices across platforms...</div>
        </div>
      `);
    }
  }

  // ─── Rendering: Results ─────────────────────────────────────────────────
  function renderResults(productData, results) {
    setOverlayTitle('Price Comparison');
    if (!results || results.length === 0) {
      setOverlayContent(`
        <div class="pc-empty-state">
          <div class="pc-empty-title">No results found</div>
          <div class="pc-empty-text">We couldn't find this product on other platforms.</div>
        </div>
      `);
      return;
    }

    const sorted = results
      .filter(r => r.price != null)
      .sort((a, b) => a.price - b.price);

    const platformColors = getPlatformColors();

    const cardsHtml = sorted.map((result, idx) => {
      const pc = platformColors[result.platform] || platformColors.default;
      const isCheapest = idx === 0 && sorted.length > 1;

      return `
        <a href="${escapeHtml(result.url || '#')}" target="_blank" class="pc-result-card ${isCheapest ? 'pc-cheapest' : ''}" style="--platform-bg: ${pc.bg}; --platform-border: ${pc.border}; --platform-text: ${pc.text};">
          <div class="pc-result-platform">
            <div class="pc-platform-dot" style="background: ${pc.border}"></div>
            <span class="pc-platform-name">${escapeHtml(pc.name)}</span>
            ${isCheapest ? '<span class="pc-cheapest-badge">Best Price</span>' : ''}
          </div>
          <div class="pc-result-details">
            <div class="pc-result-title">${escapeHtml(truncate(result.titleOnSite || result.title || '', 50))}</div>
            <div class="pc-result-price-row">
              <span class="pc-result-price">₹${Number(result.price).toLocaleString('en-IN')}</span>
            </div>
          </div>
        </a>
      `;
    }).join('');

    setOverlayContent(`
      <div class="pc-current-product">
        ${productData.image ? `<img src="${escapeHtml(productData.image)}" class="pc-product-thumb" />` : ''}
        <div class="pc-product-info">
          <div class="pc-product-name">${escapeHtml(truncate(productData.title, 60))}</div>
          ${productData.price ? `<div class="pc-product-price">₹${Number(productData.price).toLocaleString('en-IN')}</div>` : ''}
        </div>
      </div>
      <div class="pc-results-list">${cardsHtml}</div>
    `);
  }

  function renderCartResults(items, data) {
    setOverlayTitle(`Cart Comparison · ${items.length} items`);

    if (!data.platforms || data.platforms.length === 0) {
      setOverlayContent(`
        <div class="pc-empty-state">
          <div class="pc-empty-title">Comparison Failed</div>
          <div class="pc-empty-text">Could not compare the cart. Please try again.</div>
        </div>
      `);
      return;
    }

    const platformColors = getPlatformColors();

    let html = '';
    
    // Best Deal Banner
    if (data.bestDeal) {
      html += `
        <div class="pc-cart-best-deal">
          <div class="pc-best-deal-header">🏆 Best Deal</div>
          <div class="pc-best-deal-content">
            Buy everything from <strong>${escapeHtml(data.bestDeal.displayName)}</strong> for <strong>₹${Number(data.bestDeal.total).toLocaleString('en-IN')}</strong>
            ${data.bestDeal.savings ? `<div class="pc-best-deal-savings">Save up to ₹${Number(data.bestDeal.savings).toLocaleString('en-IN')}</div>` : ''}
          </div>
        </div>
      `;
    }

    // Platform Cards
    html += '<div class="pc-results-list">';
    
    data.platforms.forEach(platform => {
      const pc = platformColors[platform.platform] || platformColors.default;
      const isBest = data.bestDeal && data.bestDeal.platform === platform.platform;
      const complete = platform.allItemsFound;
      
      html += `
        <div class="pc-cart-platform-card ${isBest ? 'pc-cart-platform-best' : ''} ${!complete ? 'pc-cart-platform-incomplete' : ''}" style="--platform-bg: ${pc.bg}; --platform-border: ${pc.border}; --platform-text: ${pc.text};">
          <div class="pc-cart-platform-header">
            <div class="pc-result-platform">
              <div class="pc-platform-dot" style="background: ${pc.border}"></div>
              <span class="pc-platform-name">${escapeHtml(platform.displayName)}</span>
            </div>
            <div class="pc-cart-total">₹${Number(platform.total).toLocaleString('en-IN')}</div>
          </div>
          
          ${!complete ? `
            <div class="pc-cart-missing-badge">
              ⚠️ ${platform.itemsMissingCount} item${platform.itemsMissingCount > 1 ? 's' : ''} unavailable
            </div>
          ` : ''}
          
          <div class="pc-cart-item-list">
            ${platform.items.map(item => `
              <div class="pc-cart-item-row ${!item.found || !item.inStock ? 'pc-item-unavailable' : ''}">
                <div class="pc-cart-item-qty">${item.quantity}x</div>
                <div class="pc-cart-item-name" title="${escapeHtml(item.name)}">${escapeHtml(truncate(item.name, 35))}</div>
                <div class="pc-cart-item-price">
                  ${item.found && item.inStock && item.totalPrice 
                    ? `₹${Number(item.totalPrice).toLocaleString('en-IN')}` 
                    : '<span class="pc-not-found-text">N/A</span>'}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    });
    
    html += '</div>';

    setOverlayContent(html);
  }

  function renderError(errorMessage) {
    setOverlayContent(`
      <div class="pc-error-state">
        <div class="pc-error-title">Something went wrong</div>
        <div class="pc-error-text">${escapeHtml(errorMessage || 'Could not fetch prices.')}</div>
      </div>
    `);
  }

  // ─── Shared Helpers ───────────────────────────────────────────────────
  function getPlatformColors() {
    return {
      amazon: { bg: 'rgba(255, 153, 0, 0.1)', border: '#FF9900', text: '#FF9900', name: 'Amazon' },
      flipkart: { bg: 'rgba(47, 126, 231, 0.1)', border: '#2F7EE7', text: '#2F7EE7', name: 'Flipkart' },
      blinkit: { bg: 'rgba(244, 210, 0, 0.1)', border: '#F4D200', text: '#F4D200', name: 'Blinkit' },
      zepto: { bg: 'rgba(138, 43, 226, 0.1)', border: '#8A2BE2', text: '#8A2BE2', name: 'Zepto' },
      instamart: { bg: 'rgba(252, 128, 25, 0.1)', border: '#FC8019', text: '#FC8019', name: 'Instamart' },
      default: { bg: 'rgba(255,255,255,0.05)', border: '#666', text: '#999', name: 'Unknown' }
    };
  }

  function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function truncate(str, max) {
    if (!str) return '';
    return str.length > max ? str.slice(0, max) + '…' : str;
  }

  // ─── Core Compare Handler ────────────────────────────────────────────
  async function handleCompareClick() {
    const site = detectSite();
    if (!site) return;

    const btn = document.getElementById('pc-compare-btn');
    const mode = btn?.dataset.mode || 'product';

    if (mode === 'cart') {
      const items = site.detector.extractCartItems();
      if (!items || items.length === 0) {
        renderError('Could not find any items in your cart.');
        return;
      }
      
      showLoading({ mode: 'cart', items });
      
      try {
        const response = await chrome.runtime.sendMessage({
          type: 'COMPARE_CART',
          items
        });
        
        if (response && response.error) {
          renderError(response.error);
        } else if (response && response.platforms) {
          renderCartResults(items, response);
        } else {
          renderError('No response from backend.');
        }
      } catch (err) {
        console.error('[Price Compare] Error:', err);
        renderError('Failed to connect to comparison service.');
      }
    } else {
      const productData = site.detector.extract();
      if (!productData.title) {
        renderError('Could not detect product information on this page.');
        return;
      }

      showLoading({ mode: 'product', productData });

      try {
        const response = await chrome.runtime.sendMessage({
          type: 'COMPARE_PRICES',
          product: productData
        });

        if (response && response.error) {
          renderError(response.error);
        } else if (response && response.results) {
          renderResults(productData, response.results);
        } else {
          renderError('No response from backend.');
        }
      } catch (err) {
        console.error('[Price Compare] Error:', err);
        renderError('Failed to connect to comparison service.');
      }
    }
  }

  // ─── Initialization ──────────────────────────────────────────────────
  function init() {
    const site = detectSite();
    if (!site) return;

    const tryInject = () => {
      if (site.detector.isCartPage()) {
        injectCompareButton('cart');
      } else if (site.detector.isProductPage()) {
        injectCompareButton('product');
      } else {
        removeCompareButton();
      }
    };

    tryInject();

    const observer = new MutationObserver(() => {
      clearTimeout(window.__pcDebounce);
      window.__pcDebounce = setTimeout(tryInject, 500);
    });

    observer.observe(document.body, { childList: true, subtree: true });

    let lastUrl = location.href;
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        setTimeout(tryInject, 1000);
      }
    }, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
