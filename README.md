# Price Compare ( still working )

A Chrome extension (Manifest V3) that compares product prices across **Amazon, Flipkart, Blinkit, Zepto, and Swiggy Instamart** in real time, on both single-product pages and full cart pages.

## How it works

1. A **content script** runs on supported product/cart pages, detects the site, and extracts the product name, brand, price, and image via DOM selectors and Open Graph meta tags.
2. The **popup** lets the user save a 6-digit pincode (validated client-side) since quick-commerce pricing varies by delivery zone.
3. On request, the extracted product is sent to an **Express backend**, which:
   - Checks a 15-minute cache first.
   - On a cache miss, fans out to platform-specific **scrapers** (Puppeteer + Puppeteer-Extra Stealth for JS-heavy sites, Cheerio for static HTML) in parallel via `Promise.allSettled`.
   - Cleans SEO-junk product titles (e.g. strips `"Price - Buy Online at ₹70 in India"` suffixes) before matching.
   - Runs a **fuzzy matcher** (stopword removal + unit normalization, e.g. `"500 gm"` → `"500 g"`) to find the same product across platforms.
   - Persists results to Postgres via **Prisma** and returns a ranked, per-platform price list.
4. A separate **cart comparison** endpoint accepts a full cart (multiple items), prices each across all platforms, and recommends the single cheapest platform for the whole basket.
5. A background cleanup job purges data older than 15 minutes on a timer, keeping the free-tier Postgres instance (Supabase) near-empty between runs.

## Architecture

```
extension/          Chrome extension (Manifest V3)
  manifest.json      Permissions, host permissions, content script registration
  content.js          Per-site product/cart detection and extraction
  popup.html/js/css   Pincode input UI
  background.js       Service worker
  styles.css           Injected page styles

backend/            Node/Express API
  src/server.js               App entry, CORS, rate limiting, cleanup job
  src/routes/compare.js        POST /api/compare      — single product
  src/routes/compare-cart.js   POST /api/compare-cart  — full cart
  src/services/matcher.js      Fuzzy cross-platform product matching
  src/services/scrapers/       One scraper per platform (Amazon, Flipkart, Blinkit, Zepto, Instamart)
  prisma/schema.prisma          Platform → Product → Listing → PriceSnapshot schema
```

## Tech Stack

- **Extension:** JavaScript, Chrome Extension Manifest V3, Chrome Storage API
- **Backend:** Node.js, Express, Zod (request validation), express-rate-limit
- **Scraping:** Puppeteer, Puppeteer-Extra + Stealth plugin, Cheerio, Axios
- **Data:** PostgreSQL (Supabase), Prisma ORM

## API

| Endpoint | Method | Description |
|---|---|---|
| `/api/compare` | POST | Compare a single product across all platforms |
| `/api/compare-cart` | POST | Compare a full cart and recommend the cheapest platform |
| `/api/health` | GET | Health check |

## Setup

```bash
cd backend
npm install
npx prisma migrate dev
npm run db:seed
npm run dev
```

Load `extension/` as an unpacked extension via `chrome://extensions` → Developer Mode → Load unpacked.

## Notes

- Requests are rate-limited to 15/minute per IP.
- Price data is cached for 15 minutes and auto-purged to control database costs on the free tier.
- 
