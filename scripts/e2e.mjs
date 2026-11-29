// End-to-end check against a running server (for example after `docker compose up`).
// Usage: node scripts/e2e.mjs [baseUrl] [--expect-opensearch]
const base = (process.argv.find((a) => a.startsWith('http')) || 'http://localhost:3000').replace(/\/$/, '');
const expectOpenSearch = process.argv.includes('--expect-opensearch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
};
async function call(path, body) {
  const res = await fetch(base + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
}

for (let i = 0; i < 60; i++) {
  try { if ((await call('/api/health')).status === 200) break; } catch { /* not up yet */ }
  await sleep(1000);
}
const page = await call('/');
check('home page serves the app, not a default page', page.status === 200 && String(page.body).includes('Bol Order'));

if (expectOpenSearch) {
  let engine = 'local';
  for (let i = 0; i < 90 && engine !== 'opensearch'; i++) { engine = (await call('/api/state')).body.status.search.engine; if (engine !== 'opensearch') await sleep(2000); }
  check('OpenSearch becomes the search engine', engine === 'opensearch', engine);
}

let s = (await call('/api/reset', {})).body;
check('reset restores the sample catalogue', s.products.length >= 20 && s.orders.length === 0, `${s.products.length} products`);
const geminiOn = s.status.ai.gemini === true;
check(geminiOn ? 'Gemini connected (no API key in the app)' : 'starts without any API key', geminiOn ? s.status.ai.backend === 'vertex' || s.status.ai.backend === 'api-key' : true, s.status.ai.detail);

s = (await call('/api/customer/message', { text: 'Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do', source: 'voice' })).body;
const order = s.orders[0];
check('reference voice order becomes a ₹1,767 draft', order?.total === 1767, `total ${order?.total}`);
check('unit conversion is flagged', order.lines[0].flags.some((f) => f.code === 'unit_converted'));
check('customer sees the draft cart', s.thread.at(-1).kind === 'cart');

s = (await call('/api/customer/message', { text: 'aur ek Maggi', source: 'voice' })).body;
check('out of stock offers a substitute', /stock mein nahi/.test(s.thread.at(-2).text) && s.thread.at(-1).kind === 'question');
s = (await call('/api/customer/message', { text: 'haan', source: 'tap' })).body;
check('substitute accepted', s.orders[0].lines.some((l) => l.productId === 'yippee'));

const edit = (await call(`/api/orders/${order.id}/command`, { text: 'ande 12 kar do' })).body;
check('owner voice edit changes quantity', edit.notes?.[0] === 'Eggs: 6 pcs → 12 pcs', edit.notes?.[0]);
const afterEdit = edit.state.thread.at(-1);
check('customer is sent the owner\'s change', afterEdit.kind === 'cart' && afterEdit.changes?.[0] === 'Badla: Eggs 6 pcs → 12 pcs' && afterEdit.cart.total === edit.state.orders[0].total, afterEdit.changes?.[0]);

s = (await call(`/api/orders/${order.id}/confirm`, {})).body;
const bill = s.thread.at(-1);
check('confirm sends a bill with a UPI link', bill.kind === 'bill' && bill.payment.link.startsWith('upi://pay?pa=demo.kirana%40example') && bill.payment.demo === true, bill.payment?.link);
check('bill total is correct', s.orders[0].total === 1767 + 42 + 15, `total ${s.orders[0].total}`);
if (bill.payment.payUrl) {
  const linkId = bill.payment.linkId;
  const page = await call(`/pay/${linkId}`);
  check('payment page opens for the bill', page.status === 200 && String(page.body).includes('with UPI'), bill.payment.payUrl);
  await call(`/pay/${linkId}/complete`, { outcome: 'paid' });
  let paid = false;
  for (let i = 0; i < 40 && !paid; i++) { await sleep(500); paid = (await call('/api/state')).body.orders[0].status === 'paid'; }
  s = (await call('/api/state')).body;
  check('signed webhook marks the order paid automatically', paid && s.orders[0].paymentEvents.map((e) => e.type).join(',') === 'link_created,webhook_verified,paid', s.orders[0].paymentEvents?.map((e) => e.type).join(' → '));
  check('customer is told the payment arrived', /Payment mil gaya/.test(s.thread.at(-1).text));
  const forged = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: linkId, amount_paid: 1 } } } });
  const r = await call('/api/payments/webhook', forged);
  check('webhook without a valid signature is rejected', r.status === 401, String(r.status));
} else {
  s = (await call(`/api/orders/${order.id}/paid`, {})).body;
  check('mark paid closes the order', s.orders[0].status === 'paid');
}

const search = (await call('/api/search?q=son%20oil')).body;
check('search maps "son oil" to Fortune Sunflower Oil', search.hits[0]?.id === 'fortune-sunflower', `${search.engine} ${search.hits[0]?.score}`);

const unclear = (await call('/api/customer/unclear', {})).body;
check('noise gets a retry prompt, not a guess', /Awaaz saaf nahi/.test(unclear.thread.at(-1).text));

if (!geminiOn) {
  const tr = await call('/api/customer/transcribe', { audio: 'AAAA', mimeType: 'audio/webm' });
  check('audio transcription without a key says "key not set"', tr.status === 501 && /key not set/i.test(tr.body.error), String(tr.status));
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll end-to-end checks passed');
process.exit(failures ? 1 : 0);
