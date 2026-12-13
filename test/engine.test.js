import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';
import { planLine, bestPackCombo } from '../server/core/units.js';
import { freshState } from '../server/core/store.js';

const product = (id) => freshState().products.find((p) => p.id === id);

async function fresh() {
  const { engine, search } = await createApp({ dataDir: '', opensearchUrl: '', gemini: { enabled: false } });
  search.stop();
  const say = (t) => engine.customerSays(t, { source: 'voice' });
  return { engine, say, thread: () => engine.state.thread };
}

test('pack planning: 8 kilo oil becomes 5 L + 3 x 1 L with a visible note', () => {
  const plan = planLine(product('fortune-sunflower'), { qty: 8, unit: 'kg' });
  assert.equal(plan.total, 1205);
  assert.equal(plan.describe, '5 L ×1 + 1 L ×3');
  assert.ok(plan.flags.some((f) => f.code === 'unit_converted'));
});

test('pack planning: loose items are priced by weight', () => {
  assert.equal(planLine(product('onion'), { qty: 0.25, unit: 'kg' }).total, 10);
  assert.equal(planLine(product('sugar'), { qty: 1.5, unit: 'kg' }).total, 68);
});

test('pack planning: rounds up and says so', () => {
  const plan = planLine(product('aashirvaad-atta'), { qty: 1.5, unit: 'kg' });
  assert.equal(plan.total, 260);
  assert.ok(plan.flags.some((f) => f.code === 'rounded_up'));
  assert.deepEqual(bestPackCombo(8000, [{ size: 1000 }, { size: 5000 }]).count, 4);
});

test('reference order gives the exact draft bill of ₹1,767', async () => {
  const { engine, say } = await fresh();
  await say('Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do');
  const order = engine.openOrder();
  assert.equal(order.total, 1767);
  assert.deepEqual(order.lines.map((l) => l.productId), ['fortune-sunflower', 'aashirvaad-atta', 'eggs']);
});

test('Bengaluru shop: Kannada order is matched and priced', async () => {
  const { engine, say } = await fresh();
  assert.equal(engine.state.shop.city, 'Bengaluru');
  await say('ಎರಡು ಕೆಜಿ ಅಕ್ಕಿ ಮತ್ತು ಒಂದು ಲೀಟರ್ ಹಾಲು ಕೊಡಿ');
  const order = engine.openOrder();
  assert.deepEqual(order.lines.map((l) => l.productId), ['india-gate-rice', 'amul-taaza']);
  assert.equal(order.total, 240 + 56);
});

test('out of stock offers a substitute and accepts "haan"', async () => {
  const { engine, say, thread } = await fresh();
  await say('ek Maggi');
  assert.match(thread().at(-2).text, /stock mein nahi/);
  assert.equal(thread().at(-1).kind, 'question');
  await say('haan');
  assert.equal(engine.openOrder().lines[0].productId, 'yippee');
});

test('substitute for an item already in the cart adds to it, not replaces it', async () => {
  const { engine, say } = await fresh();
  await say('Yippee noodles 2 and Maggi 1');
  assert.equal(engine.openOrder().lines[0].packs[0].count, 2);
  await say('haan');
  const lines = engine.openOrder().lines;
  assert.equal(lines.length, 1);
  assert.equal(lines[0].productId, 'yippee');
  assert.equal(lines[0].packs[0].count, 3);
  assert.equal(engine.openOrder().total, 45);
  assert.ok(lines[0].flags.some((f) => f.code === 'substitute'));
});

test('declining the substitute keeps the original quantity', async () => {
  const { engine, say } = await fresh();
  await say('Yippee noodles 2 and Maggi 1');
  await say('nahi');
  assert.equal(engine.openOrder().lines[0].packs[0].count, 2);
  assert.equal(engine.openOrder().total, 30);
});

test('"aur ek ... bhi" later adds to the cart line', async () => {
  const { engine, say } = await fresh();
  await say('Yippee noodles 2');
  await say('aur ek Yippee bhi');
  assert.equal(engine.openOrder().lines[0].packs[0].count, 3);
});

test('"... kar do" later sets the quantity', async () => {
  const { engine, say } = await fresh();
  await say('Yippee noodles 2');
  await say('Yippee 1 kar do');
  assert.equal(engine.openOrder().lines[0].packs[0].count, 1);
});

test('the same item twice in one sentence is added up', async () => {
  const { engine, say } = await fresh();
  await say('2 Yippee aur 1 Yippee');
  assert.equal(engine.openOrder().lines.length, 1);
  assert.equal(engine.openOrder().lines[0].packs[0].count, 3);
});

test('a lentil "dal" is not mistaken for the verb "daal do"', async () => {
  const { engine, say } = await fresh();
  await say('toor dal 1 kilo');
  await say('toor dal 2 kilo');
  assert.equal(engine.openOrder().lines[0].amount, 2000);
});

test('owner edits are sent to the customer straight away', async () => {
  const { engine, say, thread } = await fresh();
  await say('6 ande aur 1 litre sun oil');
  const id = engine.openOrder().id;
  await engine.ownerEdit(id, 'ande 12 kar do');
  const msg = thread().at(-1);
  assert.equal(msg.kind, 'cart');
  assert.match(msg.text, /Dukaan ne aapka order update kiya/);
  assert.deepEqual(msg.changes, ['Badla: Eggs 6 pcs → 12 pcs']);
  assert.equal(msg.cart.total, engine.openOrder().total);
  await engine.ownerEdit(id, 'Saffola de do');
  assert.deepEqual(thread().at(-1).changes, ['Hataya: Fortune Sunflower Oil', 'Joda: Saffola Gold Oil 1 L ×1']);
});

test('an owner command that changes nothing sends the customer nothing', async () => {
  const { engine, say, thread } = await fresh();
  await say('6 ande');
  const before = thread().length;
  await engine.ownerEdit(engine.openOrder().id, 'kaju 2 kilo');
  assert.equal(thread().length, before);
});

test('owner "extra" adds, owner "kar do" sets', async () => {
  const { engine, say } = await fresh();
  await say('6 ande');
  const id = engine.openOrder().id;
  await engine.ownerEdit(id, '6 ande extra');
  assert.equal(engine.openOrder().lines[0].amount, 12);
  await engine.ownerEdit(id, 'ande 10 kar do');
  assert.equal(engine.openOrder().lines[0].amount, 10);
});

test('owner swapping to a brand already in the cart merges, no duplicate line', async () => {
  const { engine, say } = await fresh();
  await say('8 kilo sun oil aur 1 litre Saffola');
  const id = engine.openOrder().id;
  const { notes } = await engine.ownerEdit(id, 'Saffola de do');
  const oils = engine.openOrder().lines.filter((l) => l.category === 'oil');
  assert.equal(oils.length, 1);
  assert.equal(oils[0].productId, 'saffola-gold');
  assert.equal(oils[0].amount, 9000);
  assert.match(notes[0], /now 1 L ×9/);
});

test('owner adding an item already in the cart does not duplicate it', async () => {
  const { engine, say } = await fresh();
  await say('1 kilo chini');
  const id = engine.openOrder().id;
  await engine.ownerEdit(id, 'cheeni aur do kilo bhi');
  const sugar = engine.openOrder().lines.filter((l) => l.productId === 'sugar');
  assert.equal(sugar.length, 1);
  assert.equal(sugar[0].amount, 3000);
});

test('unsure match asks before adding', async () => {
  const { engine, say, thread } = await fresh();
  await say('son oil 1 litre');
  assert.match(thread().at(-1).text, /Kya aapka matlab Fortune Sunflower Oil/);
  assert.equal(engine.openOrder().lines[0].status, 'confirm');
  await say('haan');
  assert.equal(engine.openOrder().lines[0].status, 'ok');
});

test('ambiguous brand across categories asks the customer', async () => {
  const { engine, say, thread } = await fresh();
  await say('amul 2 packet');
  assert.match(thread().at(-1).text, /Amul Taaza Milk/);
  assert.match(thread().at(-1).text, /Amul Butter/);
  await say('butter');
  assert.equal(engine.openOrder().lines[0].productId, 'amul-butter');
});

test('a stray unknown word gets a question, not a failure', async () => {
  const { engine, say, thread } = await fresh();
  await say('jhakkas ande');
  const [line] = engine.openOrder().lines;
  assert.equal(line.productId, 'eggs');
  assert.equal(line.status, 'confirm');
  assert.deepEqual(line.flags.map((f) => f.code).filter((c) => /match/.test(c)), ['partial_match']);
  assert.match(thread().at(-1).text, /Kya aapka matlab Eggs tha/);
});

test('not in catalogue is never invented; small talk is forwarded', async () => {
  const { engine, say, thread } = await fresh();
  await say('2 kilo kaju');
  assert.match(thread().at(-1).text, /nahi mila/);
  assert.equal(engine.openOrder().issues[0].type, 'not_found');
  await say('bhaiya dukaan khuli hai?');
  assert.equal(engine.state.inbox.at(-1).text, 'bhaiya dukaan khuli hai?');
});

test('"tel, sarson ka tel" is one item: mustard oil only', async () => {
  const { engine, say } = await fresh();
  await say('bhaiya tel, sarson ka tel bhej do');
  const lines = engine.openOrder().lines;
  assert.deepEqual(lines.map((l) => l.productId), ['fortune-mustard']);
  assert.ok(lines[0].flags.some((f) => f.code === 'merged_mention'));
});

test('quantity said with the general word moves to the specific item', async () => {
  const { engine, say } = await fresh();
  await say('2 litre tel, sarson wala');
  const [line] = engine.openOrder().lines;
  assert.equal(engine.openOrder().lines.length, 1);
  assert.equal(line.productId, 'fortune-mustard');
  assert.equal(line.amount, 2000);
});

test('"oil, Saffola wala" picks Saffola instead of the default brand', async () => {
  const { engine, say } = await fresh();
  await say('ek oil, Saffola wala');
  assert.deepEqual(engine.openOrder().lines.map((l) => l.productId), ['saffola-gold']);
});

test('two oils with their own quantities stay two items', async () => {
  const { engine, say } = await fresh();
  await say('2 litre tel aur 1 litre sarson ka tel');
  assert.deepEqual(engine.openOrder().lines.map((l) => l.productId).sort(), ['fortune-mustard', 'fortune-sunflower']);
});

test('different categories are never merged', async () => {
  const { engine, say } = await fresh();
  await say('tel aur aata');
  assert.deepEqual(engine.openOrder().lines.map((l) => l.productId).sort(), ['aashirvaad-atta', 'fortune-sunflower']);
});

test('customer edits: change quantity and remove', async () => {
  const { engine, say } = await fresh();
  await say('8 kilo sun oil aur 6 ande');
  await say('ande 12 kar do');
  assert.equal(engine.openOrder().lines.find((l) => l.productId === 'eggs').amount, 12);
  await say('oil nahi chahiye');
  assert.deepEqual(engine.openOrder().lines.map((l) => l.productId), ['eggs']);
});

test('owner voice edits, confirm with UPI link, mark paid', async () => {
  const { engine, say, thread } = await fresh();
  await say('Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do');
  const id = engine.openOrder().id;
  assert.deepEqual((await engine.ownerEdit(id, 'ande 12 kar do')).notes, ['Eggs: 6 pcs → 12 pcs']);
  assert.match((await engine.ownerEdit(id, 'Saffola de do')).notes[0], /Swapped Fortune Sunflower Oil → Saffola Gold Oil/);
  assert.match((await engine.ownerEdit(id, 'atta hata do')).notes[0], /Removed Aashirvaad Atta/);
  const order = await engine.confirmOrder(id);
  assert.equal(order.total, 8 * 190 + 84);
  assert.match(order.payment.link, /^upi:\/\/pay\?pa=demo\.kirana%40example&pn=Sharma%20Kirana%20Store&am=1604\.00&cu=INR/);
  assert.equal(order.payment.demo, true);
  assert.match(order.payment.qrSvg, /^<svg/);
  assert.equal(thread().at(-1).kind, 'bill');
  engine.markPaid(id);
  assert.equal(engine.order(id).status, 'paid');
  await assert.rejects(() => engine.ownerEdit(id, 'ande 2 kar do'), /already confirmed/);
});

test('shop UPI ID: demo by default, validated, and used on the next bill', async () => {
  const { engine, say } = await fresh();
  assert.equal(engine.state.shop.upiId, 'demo.kirana@example');
  assert.throws(() => engine.setShop({ upiId: 'not a upi id' }), /does not look like a UPI ID/);
  assert.throws(() => engine.setShop({ upiId: 'ramesh@1' }), /does not look like a UPI ID/);
  engine.setShop({ upiId: '9876543210@ybl' });
  engine.setShop({ upiId: 'ramesh.sharma@okaxis', name: 'Ramesh General Store' });
  assert.equal(engine.state.shop.upiIsDemo, false);
  await say('6 ande');
  const order = await engine.confirmOrder(engine.openOrder().id);
  assert.match(order.payment.link, /^upi:\/\/pay\?pa=ramesh\.sharma%40okaxis&pn=Ramesh%20General%20Store/);
  assert.equal(order.payment.demo, false);
});

test('catalogue by voice: preview asks for missing size, save adds a product', async () => {
  const { engine } = await fresh();
  const items = await engine.previewCatalogue('Tata namak 1 kilo 30, Kaju 200 gram 190, Maggi 14');
  const [salt, paneer, maggi] = items;
  assert.equal(salt.action, 'update');
  assert.equal(paneer.action, 'new');
  assert.equal(paneer.size, 200);
  assert.equal(maggi.missing.length, 0); // single-pack product: size not needed
  await engine.saveCatalogue(items);
  assert.equal(engine.product('tata-salt').variants[0].price, 30);
  assert.ok(engine.state.products.some((p) => p.name === 'Kaju'));
  assert.ok(engine.product('maggi').variants[0].inStock);
});
