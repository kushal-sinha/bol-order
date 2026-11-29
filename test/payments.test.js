import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';
import { sign, verifySignature } from '../server/payments/service.js';

const SECRET = 'test-webhook-secret';

async function startServer() {
  const ctx = await createApp({ dataDir: '', opensearchUrl: '', gemini: { enabled: false }, paymentsEnv: { SANDBOX_WEBHOOK_SECRET: SECRET, SANDBOX_WEBHOOK_DELAY_MS: '0' } });
  ctx.search.stop();
  const server = await new Promise((resolve) => { const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  ctx.payments.internalBase = base;
  const call = async (p, body, headers = {}) => {
    const res = await fetch(base + p, body === undefined ? { headers } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
  };
  const waitFor = async (fn, ms = 3000) => {
    const start = Date.now();
    while (Date.now() - start < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
    return false;
  };
  return { ...ctx, server, base, call, waitFor, close: () => server.close() };
}

async function confirmedOrder(t) {
  await t.call('/api/customer/message', { text: 'Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do', source: 'voice' });
  const order = (await t.call('/api/state')).body.orders[0];
  const s = (await t.call(`/api/orders/${order.id}/confirm`, {})).body;
  return { order: s.orders[0], bill: s.thread.at(-1) };
}

test('signature helpers: valid passes, tampered or wrong secret fails', () => {
  const body = Buffer.from('{"a":1}');
  assert.ok(verifySignature(body, sign(body, SECRET), SECRET));
  assert.ok(!verifySignature(Buffer.from('{"a":2}'), sign(body, SECRET), SECRET));
  assert.ok(!verifySignature(body, sign(body, 'other'), SECRET));
  assert.ok(!verifySignature(body, 'not-hex', SECRET));
});

test('confirm creates a payment link; paying it fires a signed webhook that marks the order paid', async () => {
  const t = await startServer();
  try {
    const { order, bill } = await confirmedOrder(t);
    assert.equal(bill.kind, 'bill');
    assert.match(bill.payment.payUrl, /\/pay\/plink_/);
    assert.equal(bill.payment.provider, 'sandbox');
    const linkId = bill.payment.linkId;
    const page = await t.call(`/pay/${linkId}`);
    assert.equal(page.status, 200);
    assert.match(page.body, /Pay ₹1,767 with UPI/);

    await t.call(`/pay/${linkId}/complete`, { outcome: 'paid' });
    assert.ok(await t.waitFor(async () => (await t.call('/api/state')).body.orders[0].status === 'paid'), 'order should be paid by webhook');
    const s = (await t.call('/api/state')).body;
    const o = s.orders[0];
    assert.equal(o.id, order.id);
    assert.match(o.paidVia.paymentId, /^pay_/);
    assert.deepEqual(o.paymentEvents.map((e) => e.type), ['link_created', 'webhook_verified', 'paid']);
    assert.match(s.thread.at(-1).text, /Payment mil gaya/);
    assert.equal((await t.call(`/pay/${linkId}/status`)).body.status, 'paid');
  } finally { t.close(); }
});

test('forged signature is rejected and nothing changes', async () => {
  const t = await startServer();
  try {
    const { bill } = await confirmedOrder(t);
    const body = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: bill.payment.linkId, amount_paid: 176700 } }, payment: { entity: { id: 'pay_fake', amount: 176700 } } } });
    const r = await t.call('/api/payments/webhook', body, { 'x-razorpay-signature': sign(body, 'attacker-secret') });
    assert.equal(r.status, 401);
    assert.equal((await t.call('/api/state')).body.orders[0].status, 'confirmed');
  } finally { t.close(); }
});

test('duplicate webhook is ignored; wrong amount is flagged, not paid', async () => {
  const t = await startServer();
  try {
    const { bill } = await confirmedOrder(t);
    const wrong = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: bill.payment.linkId, amount_paid: 100 } }, payment: { entity: { id: 'pay_low', amount: 100 } } } });
    const r1 = await t.call('/api/payments/webhook', wrong, { 'x-razorpay-signature': sign(wrong, SECRET), 'x-razorpay-event-id': 'evt_1' });
    assert.equal(r1.body.flagged, 'amount mismatch');
    assert.equal((await t.call('/api/state')).body.orders[0].status, 'confirmed');
    const r2 = await t.call('/api/payments/webhook', wrong, { 'x-razorpay-signature': sign(wrong, SECRET), 'x-razorpay-event-id': 'evt_1' });
    assert.equal(r2.body.duplicate, true);
  } finally { t.close(); }
});

test('failed payment tells the customer and keeps the order open', async () => {
  const t = await startServer();
  try {
    const { bill } = await confirmedOrder(t);
    await t.call(`/pay/${bill.payment.linkId}/complete`, { outcome: 'failed' });
    assert.ok(await t.waitFor(async () => /Payment nahi hua/.test((await t.call('/api/state')).body.thread.at(-1).text)));
    const s = (await t.call('/api/state')).body;
    assert.equal(s.orders[0].status, 'confirmed');
    assert.ok(s.orders[0].paymentEvents.some((e) => e.type === 'failed'));
  } finally { t.close(); }
});
