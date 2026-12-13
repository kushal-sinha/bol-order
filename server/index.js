import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, freshState } from './core/store.js';
import { BolEngine } from './core/engine.js';
import { SearchService } from './search/service.js';
import { Gemini } from './ai/gemini.js';
import { DEMO_UPI_ID, isDemoUpiId, isValidUpiId } from './core/upi.js';
import { PaymentService, renderPayPage } from './payments/service.js';
import { attachLive, LiveTools, liveAvailable } from './ai/live.js';
import { festivalTips } from './core/festivals.js';
import { stockAlerts, restock, removeExpired } from './core/inventory.js';
import { weeklyReport } from './core/reports.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Small per-IP rate limit for the endpoints that call Gemini (protects the cloud credit). */
function rateLimit({ perMinute = 30 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < 60_000);
    if (list.length >= perMinute) return res.status(429).json({ error: 'Too many requests, try again in a minute' });
    list.push(now);
    hits.set(key, list);
    next();
  };
}

export async function createApp({ dataDir = process.env.DATA_DIR, opensearchUrl = process.env.OPENSEARCH_URL, gemini, paymentsEnv } = {}) {
  const store = new Store(dataDir);
  const search = new SearchService({ url: opensearchUrl });
  await search.setCatalogue(store.state.products);
  search.startConnecting();
  const ai = gemini ?? (await new Gemini().init());
  const payments = new PaymentService({ store, env: paymentsEnv || process.env });
  const engine = new BolEngine({ store, search, ai, payments });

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
  app.set('trust proxy', true);

  // Webhooks need the exact raw bytes to verify the HMAC signature, so this route is
  // registered before the JSON body parser.
  app.post('/api/payments/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    const result = payments.handleWebhook(req.body, req.headers, {
      findOrder: (id) => engine.order(id),
      onPaid: (order, info) => engine.paidByWebhook(order, info),
      onFailed: (order, info) => engine.paymentFailed(order, info),
    });
    store.save();
    res.status(result.status).json(result.body);
  });

  app.use(express.json({ limit: '12mb' }));

  const wrap = (fn) => async (req, res) => {
    try {
      res.json(await fn(req, res));
    } catch (e) {
      res.status(e.status || 400).json({ error: String(e.message || e) });
    }
  };

  const aiStatus = () => {
    const st = ai.status ? ai.status() : { gemini: Boolean(ai.enabled), model: ai.model || null };
    return {
      ...st,
      live: liveAvailable(ai),
      detail: st.gemini
        ? `Gemini ${st.model} via ${st.backend === 'vertex' ? `Vertex AI (${st.location})` : 'API key'}`
        : st.blocked ? `Gemini unavailable (${st.blocked}): using the built-in Hinglish parser`
        : 'Gemini not configured: using the built-in Hinglish parser',
      lastError: st.lastError || engine.lastAiError || null,
    };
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
      status: { search: search.status, ai: aiStatus(), payments: payments.status() },
    };
  };

  app.get('/api/health', (req, res) => res.json({ ok: true, search: search.status.engine, gemini: ai.enabled ? (ai.backend || 'on') : 'off', payments: payments.provider }));
  app.get('/api/state', wrap(() => publicState()));

  app.post('/api/customer/message', wrap(async (req) => {
    const { text, source } = req.body || {};
    await engine.customerSays(text, { source });
    return publicState();
  }));
  // Hands-free calls (no Gemini) end with "bas, order bhej do": send the draft to the owner.
  const liveTools = new LiveTools({ engine, search, store });
  // Speech in Gemini Live's own voice (Puck), for the owner's festival tips.
  app.post('/api/tts', rateLimit({ perMinute: 40 }), wrap(async (req) => {
    if (!ai.speak) throw Object.assign(new Error('Voice not available'), { status: 501 });
    const audio = await ai.speak(String(req.body?.text || ''), String(req.body?.lang || 'en'));
    if (!audio) throw Object.assign(new Error('Voice not available'), { status: 501 });
    return { audio, mimeType: 'audio/mpeg' };
  }));

  // Stock and expiry alerts for the owner (?lang=hinglish|hi|kn|en), and "maal aaya" restocking.
  app.get('/api/owner/stock', wrap((req) => stockAlerts(store.state.products, { lang: String(req.query.lang || 'hinglish') })));
  app.post('/api/products/:id/restock', wrap(async (req) => {
    const p = engine.product(req.params.id);
    if (!p) throw Object.assign(new Error('Product not found'), { status: 404 });
    restock(p, req.body?.sku, req.body?.qty, req.body?.expires || null);
    await search.setCatalogue(store.state.products);
    store.save();
    return publicState();
  }));
  app.post('/api/products/:id/remove-expired', wrap(async (req) => {
    const p = engine.product(req.params.id);
    if (!p) throw Object.assign(new Error('Product not found'), { status: 404 });
    removeExpired(p, req.body?.sku);
    await search.setCatalogue(store.state.products);
    store.save();
    return publicState();
  }));

  // Weekly sales report: numbers from code; Gemini (if connected) only rewords the tips.
  const tipCache = new Map();
  app.get('/api/owner/report', wrap(async (req) => {
    const lang = String(req.query.lang || 'hinglish');
    const report = weeklyReport(store.state, { lang });
    report.tipsBy = 'built-in';
    if (ai.enabled && ai.reportTips && req.query.ai !== '0') {
      const key = `${lang}|${report.sales}|${report.orders}|${report.missed.map((m) => m.item).join(',')}`;
      try {
        const tips = tipCache.get(key) || await Promise.race([ai.reportTips({ salesThisWeekSoFar: `₹${report.sales.toLocaleString('en-IN')}`, salesLastWeekSameTime: `₹${(report.prevSales || 0).toLocaleString('en-IN')}`, orders: report.orders, avgOrder: `₹${report.avgOrder}`, changeVsLastWeekPct: report.change, peakHours: report.peakHours, top: report.top.map((x) => x.name), askedButNotStocked: report.missed, didNotSell: report.slow, reorder: report.reorder, repeatCustomers: report.repeatCustomers }, lang), new Promise((r) => setTimeout(() => r(null), 9000))]);
        if (tips?.length) { tipCache.set(key, tips); report.tips = tips; report.tipsBy = 'gemini'; }
      } catch { /* keep built-in tips */ }
    }
    return report;
  }));

  // Festival stock tips for the owner, in their language (?lang=hinglish|hi|kn|en).
  app.get('/api/owner/festivals', wrap(async (req) => ({ festivals: await festivalTips({ lang: String(req.query.lang || 'hinglish'), search }) })));
  // Pilot sign-ups from the landing page (/home). Written to the server log, which survives demo resets.
  const pilotSeen = new Map();
  app.post('/api/pilot', wrap(async (req) => {
    const b = req.body || {};
    if (b.website) return { ok: true }; // bot trap
    const clean = (v, n) => String(v || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
    const lead = { shop: clean(b.shop, 80), name: clean(b.name, 60), phone: String(b.phone || '').replace(/\D/g, '').slice(-10), area: clean(b.area, 80), lang: clean(b.lang, 20), pageLang: clean(b.pageLang, 5) };
    if (!lead.shop || !lead.name || !lead.area || !/^[6-9]\d{9}$/.test(lead.phone)) throw Object.assign(new Error('Please fill in all the details.'), { status: 400 });
    const ip = req.ip || 'x'; const now = Date.now();
    if (now - (pilotSeen.get(ip) || 0) < 10000) throw Object.assign(new Error('Please wait a moment.'), { status: 429 });
    pilotSeen.set(ip, now);
    console.log(`PILOT_SIGNUP ${JSON.stringify({ ...lead, at: new Date(now).toISOString() })}`);
    return { ok: true };
  }));

  app.post('/api/customer/finish', wrap(async () => ({ result: (await liveTools.call('finish_order')).result, state: publicState() })));
  app.post('/api/customer/unclear', wrap(() => { engine.customerUnclear(); return publicState(); }));

  app.post('/api/customer/voice-note', rateLimit(), wrap(async (req) => {
    const { audio, mimeType } = req.body || {};
    if (!audio || !mimeType) throw new Error('audio and mimeType are required');
    const heard = await engine.customerVoiceNote(audio, mimeType);
    return { heard, state: publicState() };
  }));

  app.post('/api/customer/transcribe', rateLimit(), wrap(async (req) => {
    if (!ai.enabled) { const e = new Error('Gemini key not set'); e.status = 501; throw e; }
    const { audio, mimeType } = req.body || {};
    if (!audio || !mimeType) throw new Error('audio and mimeType are required');
    return ai.transcribe(audio, mimeType);
  }));

  app.post('/api/orders/:id/command', wrap(async (req) => {
    const { notes, changes } = await engine.ownerEdit(req.params.id, req.body?.text);
    return { notes, changes, state: publicState() };
  }));
  app.post('/api/orders/:id/confirm', wrap(async (req) => { await engine.confirmOrder(req.params.id, req); return publicState(); }));
  app.post('/api/orders/:id/paid', wrap((req) => { engine.markPaid(req.params.id); return publicState(); }));

  // ---- hosted payment page (test gateway) ----
  const linkOr404 = (id) => {
    const link = store.state.paymentLinks?.[id];
    if (!link) throw Object.assign(new Error('Payment link not found'), { status: 404 });
    return link;
  };
  app.get('/pay/:id', async (req, res) => {
    try {
      const link = linkOr404(req.params.id);
      const order = engine.order(link.orderId);
      if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
      res.type('html').send(await renderPayPage({ link, order, shop: store.state.shop, provider: payments.provider }));
    } catch (e) { res.status(e.status || 400).type('text').send(e.message); }
  });
  app.get('/pay/:id/status', wrap((req) => ({ status: linkOr404(req.params.id).status })));
  app.post('/pay/:id/complete', wrap(async (req) => payments.sandboxComplete(req.params.id, req.body?.outcome === 'failed' ? 'failed' : 'paid')));

  // ---- evaluation: run one utterance through a throwaway copy of the full pipeline ----
  // (fresh in-memory shop, same catalogue, search and Gemini), so results are comparable
  // and the live demo state is never touched.
  const evalRun = async ({ text, segs = null, by = null, useAi = true }) => {
    const tmp = { state: freshState(), save() {} };
    const e = new BolEngine({ store: tmp, search, ai: useAi ? ai : null });
    await e.customerSays(text, { source: 'voice', segs, by });
    const order = tmp.state.orders[0];
    return {
      parsedBy: order?.parsedBy || (segs ? by : 'rules'),
      lines: (order?.lines || []).map((l) => ({ productId: l.productId, amount: l.amount, baseUnit: l.baseUnit, status: l.status, said: l.said, flags: l.flags.map((f) => f.code) })),
      pending: (order?.pending || []).map((q) => q.type),
      reply: tmp.state.thread.filter((m) => m.from === 'shop').map((m) => m.text).join(' | '),
    };
  };
  app.post('/api/eval/text', rateLimit({ perMinute: 400 }), wrap(async (req) => {
    const text = String(req.body?.text || '');
    const started = Date.now();
    const out = await evalRun({ text, useAi: req.body?.useGemini !== false && ai.enabled });
    return { ...out, ms: Date.now() - started, model: ai.enabled ? ai.model : null };
  }));
  app.post('/api/eval/voice-note', rateLimit({ perMinute: 200 }), wrap(async (req) => {
    if (!ai.enabled) throw Object.assign(new Error('Gemini is not configured'), { status: 501 });
    const { audio, mimeType } = req.body || {};
    if (!audio || !mimeType) throw new Error('audio and mimeType are required');
    const started = Date.now();
    const r = await ai.voiceNote(audio, mimeType, engine.vocabulary());
    const out = r.clear && r.transcript ? await evalRun({ text: r.transcript, segs: r.segs, by: 'gemini-audio' }) : { parsedBy: 'gemini-audio', lines: [], pending: [], reply: 'unclear' };
    return { transcript: r.transcript, clear: r.clear, ...out, ms: Date.now() - started, model: ai.model };
  }));
  app.get('/api/eval/results', (req, res) => {
    const file = path.join(ROOT, 'eval', 'results', 'latest.json');
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'No evaluation has been run yet' });
    res.type('json').send(fs.readFileSync(file, 'utf8'));
  });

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

  return { app, engine, search, store, payments, ai, evalRun };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.PORT) || 3000;
  const { app, ai, payments, engine, search, store } = await createApp();
  const server = app.listen(port, '0.0.0.0', () => console.log(`Bol Order running on http://localhost:${port} · Gemini: ${ai.backend || 'off'} · payments: ${payments.provider}`));
  attachLive(server, { ai, engine, search, store });
}
