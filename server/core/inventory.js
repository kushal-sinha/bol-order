// Stock and expiry tracking for the shop owner.
//
// Each product variant keeps batches: [{ qty, expires }] where qty is in packs (or grams for
// loose goods) and expires is YYYY-MM-DD or null (soap, detergent). The same item arrives on
// different days with different expiry dates, so stock is sold earliest-expiry first.
// Alerts: out of stock, running low (at or below the reorder level), expiring within 7 days,
// and expired (still on the shelf, should be removed and not sold).
import { formatAmount } from './units.js';

const DAY = 24 * 60 * 60 * 1000;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const addDays = (now, n) => iso(new Date(now).getTime() + n * DAY);
export const daysLeft = (expires, now) => (expires ? Math.round((Date.parse(`${expires}T23:59:59+05:30`) - new Date(now).getTime()) / DAY) : null);

/** Sample stock for the demo shop, relative to today, so alerts always have something to show. */
const SAMPLE = {
  // sku: [qty, reorderAt, expiry offsets in days per batch (split evenly), null = no expiry]
  'at-500': [6, 10, [2]], 'at-1l': [4, 10, [2]],
  'ap-200': [3, 6, [1]],
  'bb-400': [2, 8, [1]],
  'ac-250': [6, 4, [-2, 25]],
  'mg-70': [0, 20, [120]],
  'su-1kg': [3000, 10000, [200]],
  'tm-1kg': [3000, 5000, [3]],
  'eg-1': [60, 30, [10]],
  'ab-100': [12, 6, [40]], 'ab-500': [4, 2, [40]],
};
function sampleFor(variant, product) {
  if (SAMPLE[variant.sku]) return SAMPLE[variant.sku];
  if (variant.inStock === false) return [0, 10, [90]];
  const loose = variant.loose;
  const noExpiry = ['soap', 'detergent', 'toothpaste', 'salt'].includes(product.category);
  const fresh = String(product.category).startsWith('vegetables');
  const small = ['vegetables-ginger', 'vegetables-garlic', 'vegetables-chilli'].includes(product.category);
  return [loose ? (small ? 2000 : 15000) : 25, loose ? (small ? 500 : 5000) : 8, noExpiry ? [null] : fresh ? [12] : [90, 180]];
}

/** Adds sample batches to any variant that has none (fresh state, or an older saved state). */
export function seedStock(products, now = new Date()) {
  for (const p of products) {
    for (const v of p.variants) {
      if (Array.isArray(v.batches)) continue;
      const [qty, reorderAt, offsets] = sampleFor(v, p);
      const per = offsets.length ? Math.floor(qty / offsets.length) : qty;
      v.reorderAt = reorderAt;
      v.batches = qty ? offsets.map((o, i) => ({ qty: i === offsets.length - 1 ? qty - per * (offsets.length - 1) : per, expires: o === null ? null : addDays(now, o) })) : [];
      v.inStock = available(v, now) > 0;
    }
  }
  return products;
}

/** Sellable quantity: everything except expired batches. */
export function available(v, now = new Date()) {
  return (v.batches || []).filter((b) => b.qty > 0 && !(b.expires && daysLeft(b.expires, now) < 0)).reduce((a, b) => a + b.qty, 0);
}

/** Removes sold stock, earliest expiry first; an item at zero becomes out of stock. */
export function deductForOrder(products, order, now = new Date()) {
  for (const line of order.lines) {
    const p = products.find((x) => x.id === line.productId);
    if (!p) continue;
    for (const pack of line.packs || []) {
      const v = p.variants.find((x) => x.sku === pack.sku);
      if (!v?.batches) continue;
      let need = pack.loose ? pack.size : pack.count;
      const usable = v.batches.filter((b) => b.qty > 0 && !(b.expires && daysLeft(b.expires, now) < 0))
        .sort((a, b) => (a.expires || '9999').localeCompare(b.expires || '9999'));
      for (const b of usable) { const take = Math.min(b.qty, need); b.qty -= take; need -= take; if (!need) break; }
      v.batches = v.batches.filter((b) => b.qty > 0);
      v.inStock = available(v, now) > 0;
    }
  }
}

export function restock(product, sku, qty, expires, now = new Date()) {
  const v = product.variants.find((x) => x.sku === sku) || product.variants[0];
  if (!v) throw new Error('No such pack');
  const n = Number(qty);
  if (!(n > 0)) throw new Error('Quantity must be more than 0');
  v.batches ||= [];
  v.batches.push({ qty: n, expires: expires || null });
  v.inStock = available(v, now) > 0;
  return v;
}

export function removeExpired(product, sku, now = new Date()) {
  const v = product.variants.find((x) => x.sku === sku);
  if (!v) throw new Error('No such pack');
  const before = v.batches?.length || 0;
  v.batches = (v.batches || []).filter((b) => !(b.expires && daysLeft(b.expires, now) < 0));
  v.inStock = available(v, now) > 0;
  return before - v.batches.length;
}

const T = {
  hinglish: { out: 'Khatam ho gaya', low: (q) => `Kam bacha hai: sirf ${q}`, soon: (d) => (d <= 0 ? 'Aaj expire hoga' : d === 1 ? 'Kal expire hoga' : `${d} din mein expire hoga`), expired: 'Expire ho gaya: shelf se hataiye, mat bechiye',
    summary: (o, l, s, e) => `Stock update: ${[o && `${o} ${o === 1 ? 'cheez khatam' : 'cheezein khatam'}`, l && `${l} kam bachi hain`, s && `${s} jaldi expire hongi`, e && `${e} expire ho chuki hain`].filter(Boolean).join(', ')}.`, all: 'Sab theek hai. Koi cheez kam ya expire nahi ho rahi.' },
  hi: { out: 'खत्म हो गया', low: (q) => `कम बचा है: सिर्फ ${q}`, soon: (d) => (d <= 0 ? 'आज एक्सपायर होगा' : d === 1 ? 'कल एक्सपायर होगा' : `${d} दिन में एक्सपायर होगा`), expired: 'एक्सपायर हो गया: शेल्फ से हटाइए, मत बेचिए',
    summary: (o, l, s, e) => `स्टॉक अपडेट: ${[o && `${o} चीज़ें खत्म`, l && `${l} कम बची हैं`, s && `${s} जल्दी एक्सपायर होंगी`, e && `${e} एक्सपायर हो चुकी हैं`].filter(Boolean).join(', ')}।`, all: 'सब ठीक है। कोई चीज़ कम या एक्सपायर नहीं हो रही।' },
  kn: { out: 'ಮುಗಿದಿದೆ', low: (q) => `ಕಡಿಮೆ ಇದೆ: ಕೇವಲ ${q}`, soon: (d) => (d <= 0 ? 'ಇಂದು ಅವಧಿ ಮುಗಿಯುತ್ತದೆ' : d === 1 ? 'ನಾಳೆ ಅವಧಿ ಮುಗಿಯುತ್ತದೆ' : `${d} ದಿನಗಳಲ್ಲಿ ಅವಧಿ ಮುಗಿಯುತ್ತದೆ`), expired: 'ಅವಧಿ ಮುಗಿದಿದೆ: ಶೆಲ್ಫ್‌ನಿಂದ ತೆಗೆಯಿರಿ, ಮಾರಬೇಡಿ',
    summary: (o, l, s, e) => `ಸ್ಟಾಕ್ ಅಪ್‌ಡೇಟ್: ${[o && `${o} ವಸ್ತುಗಳು ಮುಗಿದಿವೆ`, l && `${l} ಕಡಿಮೆ ಇವೆ`, s && `${s} ಬೇಗ ಅವಧಿ ಮುಗಿಯುತ್ತವೆ`, e && `${e} ಈಗಾಗಲೇ ಅವಧಿ ಮುಗಿದಿವೆ`].filter(Boolean).join(', ')}.`, all: 'ಎಲ್ಲಾ ಸರಿ ಇದೆ. ಯಾವುದೂ ಕಡಿಮೆ ಅಥವಾ ಅವಧಿ ಮುಗಿಯುತ್ತಿಲ್ಲ.' },
  en: { out: 'Out of stock', low: (q) => `Running low: only ${q} left`, soon: (d) => (d <= 0 ? 'Expires today' : d === 1 ? 'Expires tomorrow' : `Expires in ${d} days`), expired: 'Expired: remove from the shelf, do not sell',
    summary: (o, l, s, e) => `Stock update: ${[o && `${o} out of stock`, l && `${l} running low`, s && `${s} expiring soon`, e && `${e} already expired`].filter(Boolean).join(', ')}.`, all: 'All good. Nothing is running low or expiring.' },
};

const qtyText = (v, q) => (v.unit === 'pc' ? `${q} pcs` : v.loose ? formatAmount(q, v.unit === 'ml' ? 'ml' : 'g') : `${q} × ${formatAmount(v.size, v.unit === 'ml' ? 'ml' : v.unit === 'g' ? 'g' : 'pc')}`);
const packLabel = (v) => (v.loose ? 'loose' : v.unit === 'pc' ? 'per piece' : formatAmount(v.size, v.unit === 'ml' ? 'ml' : v.unit === 'g' ? 'g' : 'pc'));

/** All stock alerts for the owner, worded in `lang` (hinglish | hi | kn | en). */
export function stockAlerts(products, { now = new Date(), lang = 'hinglish', soonDays = 7 } = {}) {
  const t = T[lang] || T.hinglish;
  const out = []; const low = []; const soon = []; const expired = [];
  for (const p of products) {
    for (const v of p.variants) {
      if (!Array.isArray(v.batches)) continue;
      const item = { productId: p.id, sku: v.sku, name: p.name, pack: packLabel(v), loose: Boolean(v.loose), unit: v.unit };
      const avail = available(v, now);
      if (avail <= 0) out.push({ ...item, reorderAt: v.reorderAt ?? null, note: t.out });
      else if (v.reorderAt != null && avail <= v.reorderAt) low.push({ ...item, qty: avail, reorderAt: v.reorderAt, note: t.low(qtyText(v, avail)) });
      for (const b of v.batches) {
        const d = daysLeft(b.expires, now);
        if (d === null || b.qty <= 0) continue;
        if (d < 0) expired.push({ ...item, qty: b.qty, expires: b.expires, days: d, note: `${t.expired} (${qtyText(v, b.qty)})` });
        else if (d <= soonDays) soon.push({ ...item, qty: b.qty, expires: b.expires, days: d, note: `${t.soon(d)} (${qtyText(v, b.qty)})` });
      }
    }
  }
  soon.sort((a, b) => a.days - b.days);
  const total = out.length + low.length + soon.length + expired.length;
  return { out, low, soon, expired, total, summary: total ? t.summary(out.length, low.length, soon.length, expired.length) : t.all };
}
