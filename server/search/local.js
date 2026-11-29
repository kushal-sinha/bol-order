// In-process product search. Used when OpenSearch is not reachable, and to
// re-rank OpenSearch hits with Hinglish-aware phonetic similarity.
import { cleanText, phraseSimilarity, wordSimilarity, tokenize } from '../nlp/normalize.js';

export function searchablePhrases(product) {
  const phrases = new Set([product.name, ...(product.aliases || [])]);
  if (product.brand && product.brand !== 'Loose') {
    phrases.add(product.brand);
    phrases.add(`${product.brand} ${product.category}`);
  }
  return [...phrases].map((p) => cleanText(p)).filter(Boolean);
}

const vocabCache = new WeakMap();
function vocabulary(product) {
  let v = vocabCache.get(product);
  if (!v) {
    v = [...new Set(searchablePhrases(product).flatMap((p) => tokenize(p)).filter((t) => t !== ','))];
    vocabCache.set(product, v);
  }
  return v;
}

/**
 * Best similarity between a query and a product.
 * 1. Against each of the product's names as a phrase ("sun oil", "Tata Salt").
 * 2. Against the product's whole vocabulary, so a brand plus a local word that never
 *    appear together in one alias still match: "tata namak", "lux sabun", "tata chai".
 *    Every spoken word must find a partner, so unrelated words still pull the score down.
 */
export function productSimilarity(query, product) {
  let best = 0;
  for (const phrase of searchablePhrases(product)) {
    const s = phraseSimilarity(query, phrase);
    if (s > best) best = s;
    if (best === 1) return 1;
  }
  const q = tokenize(query).filter((t) => t !== ',');
  if (q.length >= 2) {
    const vocab = vocabulary(product);
    let sum = 0;
    for (const w of q) {
      let m = 0;
      for (const v of vocab) { const s = wordSimilarity(w, v); if (s > m) m = s; if (m === 1) break; }
      sum += m;
    }
    best = Math.max(best, (sum / q.length) * 0.97);
  }
  return best;
}

export class LocalSearch {
  constructor() { this.products = []; }
  name() { return 'local'; }
  async index(products) { this.products = products; }
  async search(query, { limit = 6 } = {}) {
    const q = cleanText(query);
    if (!q) return [];
    return this.products
      .map((product) => ({ product, score: productSimilarity(q, product), similarity: productSimilarity(q, product) }))
      .filter((h) => h.score > 0.3)
      .sort((a, b) => b.score - a.score || Number(Boolean(b.product.default)) - Number(Boolean(a.product.default)))
      .slice(0, limit);
  }
}
