import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRecipeRequest, readServings, findRecipe, builtinIngredients } from '../server/core/recipes.js';
import { createApp } from '../server/index.js';

test('spots a dish request and the number of people', () => {
  assert.equal(detectRecipeRequest('Mujhe paneer butter masala banana hai, 4 logon ke liye'), 'paneer butter masala');
  assert.equal(readServings('Mujhe paneer butter masala banana hai, 4 logon ke liye'), 4);
  assert.equal(readServings('aaj dal tadka banana hai do log'), 2);
  assert.equal(detectRecipeRequest('Bhaiya 8 kilo sun oil aur 6 ande bhej do'), null);
});

test('built-in recipe book scales to the number of people', () => {
  assert.equal(findRecipe('butter paneer').dish, 'Paneer Butter Masala');
  const r = builtinIngredients('dal tadka', 8);
  assert.equal(r.servings, 8);
  assert.equal(r.segs.find((s) => s.item === 'toor dal').qty, 1000);
});

async function fresh() {
  const { engine, search } = await createApp({ dataDir: '', opensearchUrl: '', gemini: { enabled: false } });
  search.stop();
  return { engine, say: (t) => engine.customerSays(t, { source: 'voice' }), last: () => engine.state.thread.at(-1) };
}

test('a dish gets a list and a question; nothing is ordered until "haan"', async () => {
  const { engine, say, last } = await fresh();
  await say('Mujhe paneer butter masala banana hai, 4 logon ke liye');
  assert.equal(last().kind, 'recipe');
  assert.ok(last().items.some((x) => x.name === 'Amul Paneer'));
  assert.match(last().footer, /Order kar doon/);
  assert.equal(engine.openOrder(), undefined);
  await say('Haan, order karo');
  const order = engine.openOrder();
  assert.ok(order.lines.some((l) => l.productId === 'amul-paneer'));
  assert.equal(order.parsedBy, 'recipe');
});

test('"nahi" cancels the suggested list', async () => {
  const { engine, say, last } = await fresh();
  await say('aaj masala chai banana hai');
  await say('nahi');
  assert.equal(engine.openOrder(), undefined);
  assert.match(last().text, /order nahi kiya/);
});

test('more people means more food, but spices stay at one pack', () => {
  const four = builtinIngredients('paneer butter masala', 4).segs;
  const eight = builtinIngredients('paneer butter masala', 8).segs;
  const q = (segs, item) => segs.find((s) => s.item === item).qty;
  assert.equal(q(eight, 'paneer'), 2 * q(four, 'paneer'));
  assert.equal(q(eight, 'garam masala'), q(four, 'garam masala'));
});

test('festival tips: upcoming festival in the owner\'s language, with the shop\'s own items', async () => {
  const { festivalTips } = await import('../server/core/festivals.js');
  const { engine } = await fresh();
  const tips = await festivalTips({ now: new Date('2026-12-13T10:00:00+05:30'), lang: 'hi', search: { search: (q, o) => engine.search.search(q, o) } });
  assert.equal(tips[0].id, 'christmas');
  assert.equal(tips[0].days, 12);
  assert.match(tips[0].message, /दिन में आ रहा है/);
  assert.ok(tips[0].have.some((x) => x.name === 'Amul Fresh Cream'));
  assert.ok(tips[0].add.includes('मैदा'));
});

test('stock: confirming an order uses stock, earliest expiry first; zero means out of stock', async () => {
  const { stockAlerts } = await import('../server/core/inventory.js');
  const { engine, say } = await fresh();
  const before = stockAlerts(engine.state.products);
  assert.ok(before.expired.some((x) => x.productId === 'amul-cream'));
  assert.ok(before.out.some((x) => x.productId === 'maggi'));
  await say('2 bread');
  await engine.confirmOrder(engine.openOrder().id);
  const bread = engine.product('britannia-bread').variants[0];
  assert.equal(bread.inStock, false);
  assert.ok(stockAlerts(engine.state.products).out.some((x) => x.productId === 'britannia-bread'));
});

test('stock: restock clears the alert; expired stock can be removed', async () => {
  const { stockAlerts, restock, removeExpired } = await import('../server/core/inventory.js');
  const { engine } = await fresh();
  restock(engine.product('maggi'), 'mg-70', 40, '2027-06-01');
  assert.equal(engine.product('maggi').variants[0].inStock, true);
  removeExpired(engine.product('amul-cream'), 'ac-250');
  const a = stockAlerts(engine.state.products, { lang: 'hi' });
  assert.ok(!a.out.some((x) => x.productId === 'maggi'));
  assert.ok(!a.expired.some((x) => x.productId === 'amul-cream'));
  assert.match(a.summary, /स्टॉक अपडेट/);
});

test('weekly report: numbers from orders, missed requests, reorder, tips in the owner\'s language', async () => {
  const { weeklyReport } = await import('../server/core/reports.js');
  const { engine } = await fresh();
  const r = weeklyReport(engine.state, { lang: 'hi' });
  assert.ok(r.orders > 0 && r.sales > 0);
  assert.equal(r.includesSample, true);
  assert.equal(r.byDay.length, 7);
  assert.ok(r.top.length > 0);
  assert.match(r.tips[0], /इस हफ्ते/);
  const before = r.sales;
  await engine.customerSays('2 kilo chawal', { source: 'voice' });
  await engine.confirmOrder(engine.openOrder().id);
  assert.ok(weeklyReport(engine.state).sales > before, 'a confirmed order adds to this week');
});
