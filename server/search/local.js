// In-process product search. Used when OpenSearch is not reachable, and to
// re-rank OpenSearch hits with Hinglish-aware phonetic similarity.
import { cleanText, phraseSimilarity } from '../nlp/normalize.js';

export function searchablePhrases(product) {
  const phrases = new Set([product.name, ...(product.aliases || [])]);
  if (product.brand && product.brand !== 'Loose') {
    phrases.add(product.brand);
    phrases.add(`${product.brand} ${product.category}`);
  }
  return [...phrases].map((p) => cleanText(p)).filter(Boolean);
}

/** Best similarity between a query and any of a product's names. */
export function productSimilarity(query, product) {
  let best = 0;
  for (const phrase of searchablePhrases(product)) {
    const s = phraseSimilarity(query, phrase);
    if (s > best) best = s;
    if (best === 1) break;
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
