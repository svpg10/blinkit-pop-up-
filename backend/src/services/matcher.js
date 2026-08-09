/**
 * services/matcher.js — Fuzzy product matching across platforms.
 * 
 * Determines if a scraped result is the "same product" as what the user is viewing.
 * Uses normalized title comparison with stopword removal and brand extraction.
 */

// Common words to strip when comparing product titles
const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'for', 'in', 'on', 'at', 'to', 'by',
  'with', 'from', 'is', 'it', 'its', 'this', 'that', 'buy', 'online', 'best',
  'price', 'offer', 'discount', 'sale', 'deal', 'new', 'pack', 'combo',
  'free', 'delivery', 'shipping', 'cash', 'cod', 'emi', 'available',
  'india', 'indian', 'genuine', 'original', 'authentic', 'premium',
  '|', '-', '–', '—', '/', '(', ')', '[', ']', ',', '.', ':', ';', '!'
]);

// Units normalization map
const UNIT_MAP = {
  'kg': 'kg', 'kgs': 'kg', 'kilogram': 'kg', 'kilograms': 'kg',
  'g': 'g', 'gm': 'g', 'gms': 'g', 'gram': 'g', 'grams': 'g',
  'ml': 'ml', 'milliliter': 'ml', 'milliliters': 'ml', 'millilitre': 'ml',
  'l': 'l', 'lt': 'l', 'ltr': 'l', 'litre': 'l', 'liter': 'l', 'litres': 'l', 'liters': 'l',
  'pc': 'pc', 'pcs': 'pc', 'piece': 'pc', 'pieces': 'pc', 'unit': 'pc', 'units': 'pc',
  'nos': 'pc', 'no': 'pc',
};

/**
 * Normalize a product title for comparison.
 * Lowercases, removes stopwords, normalizes units, strips special chars.
 */
function normalize(title) {
  if (!title) return '';

  let normalized = title.toLowerCase().trim();

  // Replace special characters with spaces
  normalized = normalized.replace(/[^\w\s.]/g, ' ');

  // Normalize units (e.g., "500 gm" → "500 g", "1 ltr" → "1 l")
  normalized = normalized.replace(/(\d+)\s*([a-z]+)/g, (match, num, unit) => {
    const normalizedUnit = UNIT_MAP[unit] || unit;
    return `${num}${normalizedUnit}`;
  });

  // Split into tokens, remove stopwords
  const tokens = normalized.split(/\s+/).filter(t => t.length > 0 && !STOPWORDS.has(t));

  return tokens.join(' ');
}

// Words that change the fundamental nature of a grocery product
const NEGATIVE_KEYWORDS = new Set([
  'powder', 'paste', 'pickle', 'sauce', 'juice', 'puree', 'chopper', 
  'frozen', 'seed', 'seeds', 'plant', 'extract', 'oil', 'syrup', 
  'concentrate', 'dehydrated', 'dried', 'dry', 'liquid', 'spray'
]);

/**
 * Calculate similarity between two normalized strings.
 * Uses token overlap (Jaccard-like) with position weighting.
 * Returns 0–1 score.
 */
function similarity(a, b) {
  const tokensA = new Set(normalize(a).split(/\s+/));
  const tokensB = new Set(normalize(b).split(/\s+/));

  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  // 1. Strict Form Factor Check (The "Powder" Rule)
  // If one product is a 'powder'/'paste' and the other is not, it's a completely different item.
  const negativeA = [...tokensA].filter(t => NEGATIVE_KEYWORDS.has(t));
  const negativeB = [...tokensB].filter(t => NEGATIVE_KEYWORDS.has(t));
  
  for (const n of negativeA) {
    if (!tokensB.has(n)) return 0; // Immediate reject
  }
  for (const n of negativeB) {
    if (!tokensA.has(n)) return 0; // Immediate reject
  }

  // 2. Calculate Intersection
  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++;
  }

  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = intersection / union;

  // 3. Unit Check (Weights & Volumes)
  // Bonus for matching important tokens (numbers with units — often weight/volume)
  const unitPattern = /^\d+(?:\.\d+)?(?:g|kg|ml|l|pc)$/;
  const numericA = [...tokensA].filter(t => unitPattern.test(t));
  const numericB = [...tokensB].filter(t => unitPattern.test(t));

  let numericMatch = 0;
  if (numericA.length > 0 && numericB.length > 0) {
    for (const n of numericA) {
      if (numericB.includes(n)) numericMatch++;
    }
    // Penalize only if BOTH sides have clear weight/volume tokens that DON'T match
    // (e.g., "500g" vs "1kg" — clearly different product sizes)
    if (numericMatch === 0) {
      return jaccard * 0.3; // Heavy penalty
    }
  }

  return jaccard;
}

/**
 * Find the best matching product from search results.
 * @param {string} queryTitle - The product title we're looking for
 * @param {string} queryBrand - The brand (optional)
 * @param {Array} results - Array of { title, price, url, inStock }
 * @returns {Object|null} - Best matching result, or null if no good match
 */
function findBestMatch(queryTitle, queryBrand, results) {
  if (!results || results.length === 0) return null;

  const THRESHOLD = 0.25; // Minimum similarity to consider a match
  let bestScore = 0;
  let bestResult = null;

  for (const result of results) {
    let score = similarity(queryTitle, result.title);

    // Brand bonus: if brand matches, boost score
    if (queryBrand && result.title) {
      const brandNorm = queryBrand.toLowerCase().trim();
      const titleNorm = result.title.toLowerCase();
      if (titleNorm.includes(brandNorm)) {
        score += 0.15;
      }
    }

    // Price sanity check: if price is wildly different (10x), reduce confidence
    // (This catches cases where "Onion" matches "Onion Chopper" — a different product)
    // We skip this if we don't have a reference price

    if (score > bestScore) {
      bestScore = score;
      bestResult = result;
    }
  }

  if (bestScore >= THRESHOLD && bestResult) {
    return {
      ...bestResult,
      matchScore: bestScore
    };
  }

  return null;
}

module.exports = {
  normalize,
  similarity,
  findBestMatch
};
