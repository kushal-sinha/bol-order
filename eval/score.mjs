// Scores predictions against gold answers.
//
// For every gold item:
//   auto     right product, right amount, added with no question  -> counts toward the 90% target
//   asked    right product, but the app asked the customer first ("Kya aapka matlab...?")
//   wrongQty right product, wrong amount
//   missed   not in the cart at all
// For every predicted line with no gold item:
//   extra    something added that the customer did not ask for
// "Silent errors" are wrong amounts or extras added *without* a question: the ones that
// would reach a customer's bill unnoticed if the owner did not check.
import { planLine } from '../server/core/units.js';
import { freshState } from '../server/core/store.js';

const products = new Map(freshState().products.map((p) => [p.id, p]));

export function expectedAmount(g) {
  const p = products.get(g.productId);
  return planLine(p, { qty: g.qty, unit: g.unit, item: g.productId }).amount;
}

export function scoreCase(c, pred) {
  const lines = [...(pred.lines || [])];
  const result = { id: c.id, kind: c.kind, text: c.text, transcript: pred.transcript, items: [], extras: [] };
  for (const g of c.gold) {
    const want = expectedAmount(g);
    const i = lines.findIndex((l) => l.productId === g.productId);
    if (i === -1) { result.items.push({ productId: g.productId, outcome: 'missed', want }); continue; }
    const l = lines.splice(i, 1)[0];
    const outcome = l.amount !== want ? 'wrongQty' : l.status === 'ok' ? 'auto' : 'asked';
    result.items.push({ productId: g.productId, outcome, want, got: l.amount, silent: outcome === 'wrongQty' && l.status === 'ok' });
  }
  for (const l of lines) result.extras.push({ productId: l.productId, got: l.amount, silent: l.status === 'ok' });
  return result;
}

export function summarize(results, meta = {}) {
  const items = results.flatMap((r) => r.items);
  const count = (o) => items.filter((i) => i.outcome === o).length;
  const extras = results.flatMap((r) => r.extras);
  const silent = items.filter((i) => i.silent).length + extras.filter((e) => e.silent).length;
  const predicted = items.filter((i) => i.outcome !== 'missed').length + extras.length;
  const byKind = {};
  for (const r of results) {
    byKind[r.kind] ||= { cases: 0, items: 0, auto: 0 };
    byKind[r.kind].cases += 1;
    byKind[r.kind].items += r.items.length;
    byKind[r.kind].auto += r.items.filter((i) => i.outcome === 'auto').length;
  }
  for (const k of Object.values(byKind)) k.autoRate = k.items ? Math.round((k.auto / k.items) * 1000) / 10 : null;
  const pct = (x, of) => (of ? Math.round((x / of) * 1000) / 10 : 0);
  return {
    ...meta,
    cases: results.length,
    goldItems: items.length,
    autoMatchRate: pct(count('auto'), items.length),
    target: 90,
    meetsTarget: pct(count('auto'), items.length) >= 90,
    outcomes: { auto: count('auto'), asked: count('asked'), wrongQty: count('wrongQty'), missed: count('missed'), extra: extras.length },
    silentErrors: silent,
    silentErrorRate: pct(silent, predicted),
    byKind,
    failures: results.filter((r) => r.items.some((i) => i.outcome !== 'auto') || r.extras.length).map((r) => ({ id: r.id, kind: r.kind, text: r.text, transcript: r.transcript, items: r.items.filter((i) => i.outcome !== 'auto'), extras: r.extras })),
  };
}
