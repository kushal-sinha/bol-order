// Weekly sales report for the shop owner. Code calculates every number from confirmed and
// paid orders; Gemini (when connected) only turns those numbers into short tips in the owner's
// language, with built-in tips as the fallback. Numbers are never written by the AI.
//
// The demo shop has no real history, so it starts with two weeks of SAMPLE orders in
// state.history (marked sample: true). The report says when sample data is included.
import { available } from './inventory.js';

const DAY = 24 * 60 * 60 * 1000;

// ---------- sample history (demo only) ----------
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const SAMPLE_BASKETS = [
  // [productId, sku, count] items that go together; weights favour daily staples
  [['amul-taaza', 'at-1l', 1], ['eggs', 'eg-1', 6], ['britannia-bread', 'bb-400', 1]],
  [['amul-taaza', 'at-500', 2], ['britannia-bread', 'bb-400', 1]],
  [['india-gate-rice', 'ig-5kg', 1], ['toor-dal', 'td-1kg', 1], ['onion', 'on-1kg', 1]],
  [['aashirvaad-atta', 'aa-5kg', 1], ['fortune-sunflower', 'fso-1l', 1], ['sugar', 'su-1kg', 1]],
  [['eggs', 'eg-1', 12], ['amul-butter', 'ab-100', 1]],
  [['tata-tea', 'tt-250', 1], ['sugar', 'su-1kg', 1], ['parle-g', 'pg-100', 2]],
  [['potato', 'po-1kg', 2], ['tomato', 'tm-1kg', 1], ['onion', 'on-1kg', 1]],
  [['amul-paneer', 'ap-200', 1], ['amul-cream', 'ac-250', 1], ['tomato', 'tm-1kg', 1]],
  [['surf-excel', 'se-1kg', 1], ['lux-soap', 'lx-1', 2]],
  [['yippee', 'yp-70', 4], ['colgate', 'cg-100', 1]],
];
const WEIGHTS = [6, 4, 3, 3, 3, 2, 3, 1, 1, 1];
const MISSED = ['rajma', 'kaju', 'maida', 'rajma', 'ghee', 'rajma', 'maida', 'paneer tikka masala'];
const NAMES = ['Mrs. Rao', 'Anand', 'Priya', 'Mr. Gowda', 'Fatima', 'Rahul', 'Lakshmi', 'Suresh', 'Meena', 'Arjun', 'Kavya', 'Imran'];

function pick(r, arr, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = r() * total;
  for (let i = 0; i < arr.length; i++) { x -= weights[i]; if (x <= 0) return arr[i]; }
  return arr.at(-1);
}

/**
 * Two weeks of sample orders up to now. Last week mirrors this week with about one order
 * in ten fewer, so the week-on-week growth is realistic (around +10%), not random noise.
 */
export function sampleHistory(products, now = new Date()) {
  const r = rng(20261213);
  const byId = new Map(products.map((p) => [p.id, p]));
  const orders = [];
  const nowMs = new Date(now).getTime();
  const today = Date.parse(`${new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}T00:00:00+05:30`);
  const makeOrder = (dayStart, hourMs, basket, missed, customer) => {
    const lines = [];
    for (const [pid, sku, count] of basket) {
      const p = byId.get(pid);
      const v = p?.variants.find((x) => x.sku === sku) || p?.variants[0];
      if (!p || !v) continue;
      lines.push({ productId: p.id, name: p.name, sku: v.sku, count, total: v.price * count });
    }
    return { sample: true, at: new Date(dayStart + hourMs).toISOString(), customer, lines, issues: missed ? [{ type: 'not_found', item: missed }] : [], total: lines.reduce((a, l) => a + l.total, 0) };
  };
  for (let d = 6; d >= 0; d--) {
    const dayStart = today - d * DAY;
    const weekend = [0, 6].includes(new Date(dayStart + 12 * 3600e3).getDay());
    const n = Math.round(9 + (weekend ? 3 : 0) + r() * 3);
    for (let k = 0; k < n; k++) {
      // Morning (7–10) and evening (6–9 pm) rushes.
      const hour = r() < 0.45 ? 7 + Math.floor(r() * 3) : r() < 0.8 ? 18 + Math.floor(r() * 3) : 11 + Math.floor(r() * 6);
      const hourMs = hour * 3600e3 + Math.floor(r() * 3600e3);
      const basket = pick(r, SAMPLE_BASKETS, WEIGHTS);
      const missed = r() < 0.12 ? MISSED[Math.floor(r() * MISSED.length)] : null;
      const customer = NAMES[Math.floor(r() * NAMES.length)];
      if (dayStart + hourMs <= nowMs) orders.push(makeOrder(dayStart, hourMs, basket, missed, customer));
      // The same day last week: the same pattern, about one order in ten fewer.
      if (k % 10 !== 9) orders.push(makeOrder(dayStart - 7 * DAY, hourMs, basket, missed, customer));
    }
  }
  return orders.sort((a, b) => a.at.localeCompare(b.at));
}

// ---------- the report ----------
const T = {
  hinglish: {
    sold: (s, o) => `Is hafte ₹${s.toLocaleString('en-IN')} ki bikri hui, ${o} orders.`, up: (p, v) => `Pichhle hafte isi samay tak ₹${v.toLocaleString('en-IN')} thi, yaani ${p}% zyada.`, down: (p, v) => `Pichhle hafte isi samay tak ₹${v.toLocaleString('en-IN')} thi, yaani ${p}% kam.`,
    top: (a) => `Sabse zyada bika: ${a}.`, peak: (h) => `Sabse zyada orders ${h} ke beech aate hain.`, missed: (i, n) => `Customers ne ${n} baar "${i}" maanga, aap nahi rakhte. Rakhna shuru kariye.`,
    slow: (a) => `Is hafte nahi bika: ${a}. Kam mangaiye.`, reorder: (a) => `Agle hafte ke liye mangaiye: ${a}.`,
  },
  hi: {
    sold: (s, o) => `इस हफ्ते ₹${s.toLocaleString('en-IN')} की बिक्री हुई, ${o} ऑर्डर।`, up: (p, v) => `पिछले हफ्ते इसी समय तक ₹${v.toLocaleString('en-IN')} थी, यानी ${p}% ज़्यादा।`, down: (p, v) => `पिछले हफ्ते इसी समय तक ₹${v.toLocaleString('en-IN')} थी, यानी ${p}% कम।`,
    top: (a) => `सबसे ज़्यादा बिका: ${a}।`, peak: (h) => `सबसे ज़्यादा ऑर्डर ${h} के बीच आते हैं।`, missed: (i, n) => `ग्राहकों ने ${n} बार "${i}" मांगा, आप नहीं रखते। रखना शुरू कीजिए।`,
    slow: (a) => `इस हफ्ते नहीं बिका: ${a}। कम मंगाइए।`, reorder: (a) => `अगले हफ्ते के लिए मंगाइए: ${a}।`,
  },
  kn: {
    sold: (s, o) => `ಈ ವಾರ ₹${s.toLocaleString('en-IN')} ಮಾರಾಟ ಆಗಿದೆ, ${o} ಆರ್ಡರ್‌ಗಳು.`, up: (p, v) => `ಕಳೆದ ವಾರ ಇದೇ ಸಮಯಕ್ಕೆ ₹${v.toLocaleString('en-IN')} ಇತ್ತು, ಅಂದರೆ ${p}% ಹೆಚ್ಚು.`, down: (p, v) => `ಕಳೆದ ವಾರ ಇದೇ ಸಮಯಕ್ಕೆ ₹${v.toLocaleString('en-IN')} ಇತ್ತು, ಅಂದರೆ ${p}% ಕಡಿಮೆ.`,
    top: (a) => `ಹೆಚ್ಚು ಮಾರಾಟವಾದವು: ${a}.`, peak: (h) => `ಹೆಚ್ಚು ಆರ್ಡರ್‌ಗಳು ${h} ನಡುವೆ ಬರುತ್ತವೆ.`, missed: (i, n) => `ಗ್ರಾಹಕರು ${n} ಬಾರಿ "${i}" ಕೇಳಿದರು, ನೀವು ಇಡುವುದಿಲ್ಲ. ಇಡಲು ಶುರು ಮಾಡಿ.`,
    slow: (a) => `ಈ ವಾರ ಮಾರಾಟವಾಗಲಿಲ್ಲ: ${a}. ಕಡಿಮೆ ತರಿಸಿ.`, reorder: (a) => `ಮುಂದಿನ ವಾರಕ್ಕೆ ತರಿಸಿ: ${a}.`,
  },
  en: {
    sold: (s, o) => `This week you sold ₹${s.toLocaleString('en-IN')} across ${o} orders.`, up: (p, v) => `Last week by this time it was ₹${v.toLocaleString('en-IN')}, so ${p}% more.`, down: (p, v) => `Last week by this time it was ₹${v.toLocaleString('en-IN')}, so ${p}% less.`,
    top: (a) => `Best sellers: ${a}.`, peak: (h) => `Most orders come in between ${h}.`, missed: (i, n) => `Customers asked for "${i}" ${n} times, and you don't stock it. Start stocking it.`,
    slow: (a) => `Did not sell this week: ${a}. Order less.`, reorder: (a) => `Order for next week: ${a}.`,
  },
};
const hourLabel = (h) => `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;

/** Orders that count as sales: sample history plus confirmed/paid real orders. */
function salesOrders(state) {
  const real = (state.orders || []).filter((o) => o.status === 'confirmed' || o.status === 'paid').map((o) => ({
    at: o.confirmedAt || o.createdAt, customer: o.customer?.phone || o.customer?.name, total: o.total, issues: o.issues || [],
    lines: o.lines.map((l) => ({ productId: l.productId, name: l.name, count: (l.packs || []).reduce((a, p) => a + (p.loose ? p.size / 1000 : p.count), 0) || 1, total: l.total })),
  }));
  return [...(state.history || []), ...real];
}

export function weeklyReport(state, { now = new Date(), lang = 'hinglish' } = {}) {
  const t = T[lang] || T.hinglish;
  // Calendar days in Indian time: this week = today and the 6 days before; last week = the 7 before that.
  const istDate = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const dayStartOf = (dateStr) => Date.parse(`${dateStr}T00:00:00+05:30`);
  const end = new Date(now).getTime();
  const todayStart = dayStartOf(istDate(end));
  const start = todayStart - 6 * DAY;
  const prevStart = start - 7 * DAY;
  const all = salesOrders(state);
  const week = all.filter((o) => { const x = Date.parse(o.at); return x >= start && x < end; });
  // Fair comparison: last week up to the same day and time as now (this week is not over yet).
  const prevEnd = prevStart + (end - start);
  const prev = all.filter((o) => { const x = Date.parse(o.at); return x >= prevStart && x < prevEnd; });
  const sum = (os) => Math.round(os.reduce((a, o) => a + (o.total || 0), 0));
  const sales = sum(week);
  const prevSales = sum(prev);
  const change = prevSales ? Math.round(((sales - prevSales) / prevSales) * 100) : null;

  // By day (last 7 days, oldest first) and by hour.
  const byDay = [];
  for (let i = 6; i >= 0; i--) {
    const dayStart = todayStart - i * DAY;
    const os = week.filter((o) => { const x = Date.parse(o.at); return x >= dayStart && x < dayStart + DAY; });
    byDay.push({ date: istDate(dayStart + 12 * 3600e3), sales: sum(os), orders: os.length });
  }
  const hours = new Array(24).fill(0);
  for (const o of week) hours[Number(new Date(o.at).toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' })) % 24] += 1;
  let peak = 0;
  for (let h = 0; h < 23; h++) if (hours[h] + hours[h + 1] > hours[peak] + hours[peak + 1]) peak = h;

  // Items.
  const items = new Map();
  for (const o of week) for (const l of o.lines) {
    const it = items.get(l.productId) || { productId: l.productId, name: l.name, qty: 0, sales: 0 };
    it.qty += l.count; it.sales += l.total; items.set(l.productId, it);
  }
  const top = [...items.values()].sort((a, b) => b.sales - a.sales).slice(0, 5).map((x) => ({ ...x, sales: Math.round(x.sales), qty: Math.round(x.qty * 10) / 10 }));
  const slow = state.products.filter((p) => !items.has(p.id) && p.variants.some((v) => available(v, now) > 0)).map((p) => p.name).slice(0, 5);

  // Asked for but not sold here.
  const missedCount = new Map();
  for (const o of [...week, ...(state.orders || []).filter((x) => x.status === 'draft' && Date.parse(x.createdAt) >= start)]) {
    for (const is of o.issues || []) if (is.type === 'not_found' && is.item) missedCount.set(is.item, (missedCount.get(is.item) || 0) + 1);
  }
  const missed = [...missedCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([item, times]) => ({ item, times }));

  // Reorder: next week's expected demand (this week + 10%) minus what is on the shelf.
  const reorder = [];
  for (const it of top) {
    const p = state.products.find((x) => x.id === it.productId);
    const v = p?.variants.find((x) => x.default) || p?.variants[0];
    if (!v) continue;
    const onShelf = available(v, now);
    const need = Math.ceil(it.qty * 1.1 - (v.loose ? onShelf / 1000 : onShelf));
    if (need > 0) reorder.push({ name: it.name, qty: need, unit: v.loose ? 'kg' : v.unit === 'pc' ? 'pcs' : 'packs' });
  }

  const repeat = (() => { const c = new Map(); for (const o of week) c.set(o.customer, (c.get(o.customer) || 0) + 1); return [...c.values()].filter((n) => n > 1).length; })();

  const tips = [
    t.sold(sales, week.length) + (change === null ? '' : ` ${change >= 0 ? t.up(change, prevSales) : t.down(-change, prevSales)}`),
    top.length ? t.top(top.slice(0, 3).map((x) => x.name).join(', ')) : null,
    week.length ? t.peak(`${hourLabel(peak)}–${hourLabel((peak + 2) % 24)}`) : null,
    missed[0] ? t.missed(missed[0].item, missed[0].times) : null,
    reorder.length ? t.reorder(reorder.slice(0, 3).map((x) => `${x.qty} ${x.unit} ${x.name}`).join(', ')) : null,
    slow.length ? t.slow(slow.slice(0, 3).join(', ')) : null,
  ].filter(Boolean);

  return {
    from: istDate(start + 12 * 3600e3), to: istDate(end),
    includesSample: week.some((o) => o.sample),
    sales, orders: week.length, avgOrder: week.length ? Math.round(sales / week.length) : 0, change, prevSales, prevOrders: prev.length, repeatCustomers: repeat,
    byDay, peakHours: week.length ? `${hourLabel(peak)}–${hourLabel((peak + 2) % 24)}` : null,
    top, slow, missed, reorder, tips,
  };
}
