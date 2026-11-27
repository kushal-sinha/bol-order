import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './core/store.js';
import { BolEngine } from './core/engine.js';
import { SearchService } from './search/service.js';
import { Gemini } from './ai/gemini.js';
import { DEMO_UPI_ID, isDemoUpiId, isValidUpiId } from './core/upi.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function createApp({ dataDir = process.env.DATA_DIR, opensearchUrl = process.env.OPENSEARCH_URL, gemini } = {}) {
  const store = new Store(dataDir);
  const search = new SearchService({ url: opensearchUrl });
  await search.setCatalogue(store.state.products);
  search.startConnecting();
  const ai = gemini ?? new Gemini({ apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined });
  const engine = new BolEngine({ store, search, ai });

  // Shop identity: environment overrides the saved/sample values. Older saved data used a
  // made-up ID that turned out to belong to a real person, so it is replaced on load.
  const applyShopEnv = () => {
    const shop = store.state.shop;
    if (shop.upiId === 'sharmakirana@upi') shop.upiId = DEMO_UPI_ID;
    if (process.env.SHOP_UPI_ID && isValidUpiId(process.env.SHOP_UPI_ID)) shop.upiId = process.env.SHOP_UPI_ID.trim();
    if (process.env.SHOP_NAME) shop.name = process.env.SHOP_NAME.trim();
    shop.upiIsDemo = isDemoUpiId(shop.upiId);
  };
  applyShopEnv();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' }));

  const wrap = (fn) => async (req, res) => {
    try {
      res.json(await fn(req, res));
    } catch (e) {
      res.status(e.status || 400).json({ error: String(e.message || e) });
    }
  };

  const publicState = () => {
    const s = store.state;
    return {
      shop: s.shop,
      customer: s.customer,
      products: s.products,
      orders: s.orders,
      thread: s.thread,
      inbox: s.inbox,
      status: {
        search: search.status,
        ai: { gemini: ai.enabled, model: ai.enabled ? ai.model : null, detail: ai.enabled ? `Gemini ${ai.model}` : 'Gemini key not set: using the built-in Hinglish parser', lastError: engine.lastAiError || null },
      },
    };
  };

  app.get('/api/health', (req, res) => res.json({ ok: true, search: search.status.engine }));
  app.get('/api/state', wrap(() => publicState()));

  app.post('/api/customer/message', wrap(async (req) => {
    const { text, source } = req.body || {};
    await engine.customerSays(text, { source });
    return publicState();
  }));
  app.post('/api/customer/unclear', wrap(() => { engine.customerUnclear(); return publicState(); }));

  app.post('/api/customer/transcribe', wrap(async (req) => {
    if (!ai.enabled) { const e = new Error('Gemini key not set'); e.status = 501; throw e; }
    const { audio, mimeType } = req.body || {};
    if (!audio || !mimeType) throw new Error('audio and mimeType are required');
    return ai.transcribe(audio, mimeType);
  }));

  app.post('/api/orders/:id/command', wrap(async (req) => {
    const { notes, changes } = await engine.ownerEdit(req.params.id, req.body?.text);
    return { notes, changes, state: publicState() };
  }));
  app.post('/api/orders/:id/confirm', wrap(async (req) => { await engine.confirmOrder(req.params.id); return publicState(); }));
  app.post('/api/orders/:id/paid', wrap((req) => { engine.markPaid(req.params.id); return publicState(); }));

  app.get('/api/search', wrap(async (req) => {
    const { engine: used, hits } = await search.search(String(req.query.q || ''), { limit: 8 });
    return { engine: used, hits: hits.map((h) => ({ id: h.product.id, name: h.product.name, category: h.product.category, score: Math.round(h.score * 100) / 100, osScore: h.osScore ?? null })) };
  }));
  app.post('/api/catalogue/preview', wrap(async (req) => ({ items: await engine.previewCatalogue(req.body?.text) })));
  app.post('/api/catalogue/save', wrap(async (req) => { const saved = await engine.saveCatalogue(req.body?.items || []); return { saved, state: publicState() }; }));
  app.post('/api/products/:id/stock', wrap(async (req) => { await engine.setStock(req.params.id, Boolean(req.body?.inStock)); return publicState(); }));
  app.post('/api/products/:id/price', wrap(async (req) => { await engine.setPrice(req.params.id, req.body?.sku, Number(req.body?.price)); return publicState(); }));

  app.post('/api/shop', wrap((req) => { engine.setShop(req.body || {}); return publicState(); }));

  app.post('/api/reset', wrap(async () => {
    store.reset();
    applyShopEnv();
    engine.unclearCount = 0;
    await search.setCatalogue(store.state.products);
    return publicState();
  }));

  app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  return { app, engine, search, store };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.PORT) || 3000;
  const { app } = await createApp();
  app.listen(port, '0.0.0.0', () => console.log(`Bol Order running on http://localhost:${port}`));
}
