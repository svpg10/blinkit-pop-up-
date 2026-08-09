/**
 * server.js — Express backend for Price Compare.
 * Mounts /api/compare and /api/compare-cart routes.
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');

const compareRouter = require('./routes/compare');
const compareCartRouter = require('./routes/compare-cart');

// ─── Startup Validation ──────────────────────────────────────────────────
if (!process.env.DATABASE_URL) {
  console.error('[FATAL] DATABASE_URL environment variable is required.');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ──────────────────────────────────────────────────────────
app.use(cors({
  origin: [
    /chrome-extension:\/\/.*/,   // Allow Chrome extension
    'http://localhost:*'          // Allow local dev
  ],
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type']
}));

app.use(express.json({ limit: '1mb' }));

// ─── Rate Limiting ────────────────────────────────────────────────────────
const rateLimit = require('express-rate-limit');
const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 15, // limit each IP to 15 requests per windowMs
  message: { error: 'Too many requests, please try again later.' }
});

// ─── Routes ─────────────────────────────────────────────────────────────
app.use('/api', apiLimiter);
app.use('/api', compareRouter);
app.use('/api', compareCartRouter);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── Error Handler ──────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[Server Error]', err);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'production' ? undefined : err.message
  });
});

// ─── Start ──────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 Price Compare backend running on http://localhost:${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/api/health`);
  console.log(`   Compare: POST http://localhost:${PORT}/api/compare`);
  console.log(`   Compare Cart: POST http://localhost:${PORT}/api/compare-cart`);
  console.log(`   🧹 Auto-cleanup: every 15 minutes (keeps Supabase free tier clean)\n`);

  // Start the auto-cleanup job
  startCleanupJob();
});

// ─── Auto-Cleanup Job ───────────────────────────────────────────────────
// Deletes data older than 15 minutes every 15 minutes.
// This keeps Supabase free plan storage near zero.
const prisma = require('./db/client');
const CLEANUP_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes

async function cleanupOldData() {
  try {
    const cutoff = new Date(Date.now() - CLEANUP_INTERVAL_MS);

    // 1. Delete expired price snapshots
    const deletedSnapshots = await prisma.priceSnapshot.deleteMany({
      where: { fetchedAt: { lt: cutoff } }
    });

    // 2. Delete orphaned listings (no snapshots left)
    const deletedListings = await prisma.productListing.deleteMany({
      where: { snapshots: { none: {} } }
    });

    // 3. Delete orphaned products (no listings left)
    const deletedProducts = await prisma.product.deleteMany({
      where: { listings: { none: {} } }
    });

    const total = deletedSnapshots.count + deletedListings.count + deletedProducts.count;
    if (total > 0) {
      console.log(`[Cleanup] Deleted ${deletedSnapshots.count} snapshots, ${deletedListings.count} listings, ${deletedProducts.count} products`);
    }
  } catch (err) {
    console.error('[Cleanup] Error:', err.message);
  }
}

function startCleanupJob() {
  // Run once at startup to clear any stale data
  cleanupOldData();

  // Then run every 15 minutes
  setInterval(cleanupOldData, CLEANUP_INTERVAL_MS);
}
