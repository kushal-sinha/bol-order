// OpenSearch-backed product retrieval: fuzzy matching, Hinglish synonyms,
// search-as-you-type prefixes and phonetic keys, the same pattern quick-commerce
// apps use to map what a shopper says onto real SKUs.
import { cleanText, phoneticKey, tokenize } from '../nlp/normalize.js';
import { productSimilarity, searchablePhrases } from './local.js';

const SYNONYMS = [
  'tel, oil, enne', 'namak, salt, uppu', 'chini, cheeni, shakkar, sugar, sakkare', 'doodh, dudh, milk, paal, haalu',
  'ande, anda, egg, eggs, muttai, motte', 'aata, atta, flour, wheat flour, hittu', 'chawal, rice, arisi, bhaat, akki',
  'dal, daal, lentil, paruppu, bele', 'pyaz, pyaaz, kanda, onion, eerulli', 'aloo, alu, batata, potato, aloogadde',
  'tamatar, tomato, thakkali', 'chai, tea', 'sabun, soap, sopu', 'biscuit, biskut', 'makhan, butter, benne',
];

export class OpenSearchEngine {
  constructor(url, indexName = 'bol-products') {
    this.url = url.replace(/\/$/, '');
    this.indexName = indexName;
  }

  name() { return 'opensearch'; }

  async request(method, path, body, timeoutMs = 2500) {
    const res = await fetch(`${this.url}${path}`, {
      method,
      headers: { 'content-type': path.endsWith('_bulk') ? 'application/x-ndjson' : 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) throw new Error(`OpenSearch ${method} ${path} -> ${res.status}: ${text.slice(0, 200)}`);
    return json;
  }

  async health() {
    const h = await this.request('GET', '/_cluster/health', undefined, 1500);
    return h.status !== 'red';
  }

  toDoc(p) {
    const phrases = searchablePhrases(p);
    const keys = new Set();
    for (const ph of phrases) for (const t of tokenize(ph)) if (t !== ',') keys.add(phoneticKey(t));
    return {
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      aliases: phrases,
      phonetic: [...keys].filter(Boolean),
      suggest: phrases.join(' | '),
      inStock: p.variants.some((v) => v.inStock !== false),
      isDefault: Boolean(p.default),
    };
  }

  async index(products) {
    this.products = new Map(products.map((p) => [p.id, p]));
    await this.request('DELETE', `/${this.indexName}`).catch(() => {});
    await this.request('PUT', `/${this.indexName}`, {
      settings: {
        number_of_shards: 1,
        number_of_replicas: 0,
        analysis: {
          filter: { hinglish_synonyms: { type: 'synonym_graph', synonyms: SYNONYMS } },
          analyzer: {
            hinglish: { tokenizer: 'standard', filter: ['lowercase', 'asciifolding'] },
            hinglish_search: { tokenizer: 'standard', filter: ['lowercase', 'asciifolding', 'hinglish_synonyms'] },
          },
        },
      },
      mappings: {
        properties: {
          id: { type: 'keyword' },
          name: { type: 'text', analyzer: 'hinglish', search_analyzer: 'hinglish_search' },
          brand: { type: 'text', analyzer: 'hinglish', search_analyzer: 'hinglish_search' },
          category: { type: 'text', analyzer: 'hinglish', search_analyzer: 'hinglish_search' },
          aliases: { type: 'text', analyzer: 'hinglish', search_analyzer: 'hinglish_search' },
          phonetic: { type: 'keyword' },
          suggest: { type: 'search_as_you_type' },
          inStock: { type: 'boolean' },
          isDefault: { type: 'boolean' },
        },
      },
    });
    const lines = products.flatMap((p) => [JSON.stringify({ index: { _index: this.indexName, _id: p.id } }), JSON.stringify(this.toDoc(p))]);
    const bulk = await this.request('POST', '/_bulk?refresh=true', `${lines.join('\n')}\n`, 8000);
    if (bulk.errors) throw new Error('OpenSearch bulk indexing reported errors');
  }

  async search(query, { limit = 6 } = {}) {
    const q = cleanText(query);
    if (!q) return [];
    const keys = tokenize(q).filter((t) => t !== ',').map(phoneticKey).filter(Boolean);
    const res = await this.request('POST', `/${this.indexName}/_search`, {
      size: 10,
      query: {
        bool: {
          should: [
            { multi_match: { query: q, fields: ['aliases^4', 'name^3', 'brand^2', 'category'], fuzziness: 'AUTO', prefix_length: 1 } },
            { multi_match: { query: q, type: 'bool_prefix', fields: ['suggest', 'suggest._2gram', 'suggest._3gram'] } },
            { terms: { phonetic: keys, boost: 2 } },
          ],
          minimum_should_match: 1,
        },
      },
    });
    const hits = res.hits?.hits || [];
    if (!hits.length) return [];
    const max = hits[0]._score || 1;
    return hits
      .map((h) => {
        const product = this.products.get(h._id);
        if (!product) return null;
        const similarity = productSimilarity(q, product);
        const osNorm = h._score / max;
        // OpenSearch retrieves; phonetic similarity calibrates the confidence we act on.
        const score = similarity > 0 ? 0.7 * similarity + 0.3 * osNorm * Math.max(similarity, 0.6) : 0.55 * osNorm;
        return { product, score: Math.min(1, score), similarity, osScore: h._score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || Number(Boolean(b.product.default)) - Number(Boolean(a.product.default)))
      .slice(0, limit);
  }
}
