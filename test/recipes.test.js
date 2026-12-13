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
