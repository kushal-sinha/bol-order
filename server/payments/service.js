// UPI payment links with webhook confirmation.
//
// Two providers share one flow:
//   - "razorpay": real Razorpay Payment Links API (UPI link), used when
//     RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET / RAZORPAY_WEBHOOK_SECRET are set (test-mode keys work).
//   - "sandbox": a built-in test gateway that behaves like Razorpay. It hosts a pay page,
//     and on payment sends a real HTTP webhook with Razorpay's payload shape and an
//     HMAC-SHA256 signature to this app's /api/payments/webhook.
//
// The webhook handler is the same for both: verify signature (constant time), drop
// duplicates, check the amount, then mark the order paid. Nothing is trusted from the
// browser: an order only becomes "paid" through a verified webhook (or the owner's
// manual "Mark as paid" for cash).
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { buildUpiPayment } from '../core/upi.js';

const rid = (prefix) => `${prefix}_${crypto.randomBytes(7).toString('base64url')}`;

export function sign(body, secret) {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export function verifySignature(rawBody, signature, secret) {
  if (!signature || !secret) return false;
  const expected = Buffer.from(sign(rawBody, secret), 'hex');
  let given;
  try { given = Buffer.from(String(signature), 'hex'); } catch { return false; }
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export class PaymentService {
  constructor({ store, baseUrl = process.env.BASE_URL, port = process.env.PORT || 3000, env = process.env, log = console } = {}) {
    this.store = store;
    this.log = log;
    this.publicBase = baseUrl ? baseUrl.replace(/\/$/, '') : null;
    this.internalBase = `http://127.0.0.1:${port}`;
    this.razorpay = env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET
      ? { keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET } : null;
    this.provider = this.razorpay ? 'razorpay' : 'sandbox';
    this.webhookSecret = this.razorpay ? env.RAZORPAY_WEBHOOK_SECRET : (env.SANDBOX_WEBHOOK_SECRET || crypto.randomBytes(24).toString('hex'));
    this.webhookDelayMs = Number(env.SANDBOX_WEBHOOK_DELAY_MS ?? 1200);
  }

  get state() {
    const s = this.store.state;
    s.paymentLinks ||= {};
    s.webhookEvents ||= [];
    s.seenEventIds ||= [];
    return s;
  }

  status() {
    return {
      provider: this.provider,
      detail: this.provider === 'razorpay'
        ? 'Razorpay Payment Links (UPI) with signed webhooks'
        : 'Test gateway: Razorpay-style payment links and HMAC-signed webhooks (set RAZORPAY_* keys for live Razorpay test mode)',
      webhookUrl: `${this.publicBase || '(this server)'}/api/payments/webhook`,
      lastEvents: this.state.webhookEvents.slice(-8),
    };
  }

  baseFor(req) {
    if (this.publicBase) return this.publicBase;
    const proto = req?.headers?.['x-forwarded-proto'] || 'http';
    return req?.headers?.host ? `${proto}://${req.headers.host}` : this.internalBase;
  }

  logEvent(order, type, detail) {
    const ev = { at: new Date().toISOString(), type, detail };
    if (order) order.paymentEvents = [...(order.paymentEvents || []), ev];
    this.state.webhookEvents.push({ ...ev, orderCode: order?.code || null });
    if (this.state.webhookEvents.length > 200) this.state.webhookEvents.shift();
    return ev;
  }

  /** Creates a payment link for a confirmed order. */
  async createLink(order, shop, req) {
    const amountPaise = Math.round(order.total * 100);
    const upi = await buildUpiPayment({ upiId: shop.upiId, payee: shop.name, amount: order.total, note: `Bol Order ${order.code}` });
    let link;
    if (this.provider === 'razorpay') {
      const res = await fetch('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${this.razorpay.keyId}:${this.razorpay.keySecret}`).toString('base64')}` },
        body: JSON.stringify({
          amount: amountPaise, currency: 'INR', accept_partial: false, upi_link: true,
          reference_id: `${order.id}-${Date.now()}`, description: `${shop.name} order ${order.code}`,
          customer: { name: order.customer.name }, notify: { sms: false, email: false }, reminder_enable: false,
          notes: { orderId: order.id },
        }),
        signal: AbortSignal.timeout(10000),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(`Razorpay: ${json.error?.description || res.status}`);
      link = { id: json.id, shortUrl: json.short_url };
    } else {
      const id = rid('plink');
      link = { id, shortUrl: `${this.baseFor(req)}/pay/${id}` };
    }
    this.state.paymentLinks[link.id] = { id: link.id, orderId: order.id, amountPaise, status: 'created', provider: this.provider, createdAt: new Date().toISOString() };
    const qrSvg = await QRCode.toString(link.shortUrl, { type: 'svg', margin: 1, width: 180, color: { dark: '#0B3B30', light: '#FFFFFF' } });
    this.logEvent(order, 'link_created', `${this.provider === 'razorpay' ? 'Razorpay' : 'Test gateway'} payment link ${link.id} for ₹${order.total}`);
    return { provider: this.provider, linkId: link.id, payUrl: link.shortUrl, qrSvg, link: upi.link, upiId: upi.upiId, demo: upi.demo, upiQrSvg: upi.qrSvg };
  }

  /** Sandbox only: the customer completed (or failed) payment on the hosted pay page. */
  async sandboxComplete(linkId, outcome = 'paid', vpa = 'customer@okaxis') {
    if (this.provider !== 'sandbox') throw new Error('Not in test-gateway mode');
    const link = this.state.paymentLinks[linkId];
    if (!link) throw Object.assign(new Error('Payment link not found'), { status: 404 });
    if (link.status === 'paid') return { alreadyPaid: true };
    const paymentId = rid('pay');
    const now = Math.floor(Date.now() / 1000);
    const event = outcome === 'paid'
      ? {
        entity: 'event', account_id: 'acc_bolorder_test', event: 'payment_link.paid', contains: ['payment_link', 'payment'], created_at: now,
        payload: {
          payment_link: { entity: { id: link.id, amount: link.amountPaise, amount_paid: link.amountPaise, currency: 'INR', status: 'paid', reference_id: link.orderId } },
          payment: { entity: { id: paymentId, amount: link.amountPaise, currency: 'INR', status: 'captured', method: 'upi', vpa, captured: true, created_at: now } },
        },
      }
      : {
        entity: 'event', account_id: 'acc_bolorder_test', event: 'payment.failed', contains: ['payment'], created_at: now,
        payload: { payment: { entity: { id: paymentId, amount: link.amountPaise, currency: 'INR', status: 'failed', method: 'upi', vpa, error_description: 'Payment declined by the customer\'s bank (test)', notes: { payment_link_id: link.id } } } },
      };
    const body = JSON.stringify(event);
    const eventId = rid('evt');
    // Deliver like a real gateway: an HTTP POST to the webhook URL, signed with the shared secret.
    setTimeout(() => {
      fetch(`${this.internalBase}/api/payments/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': sign(body, this.webhookSecret), 'x-razorpay-event-id': eventId },
        body,
      }).catch((e) => this.log.warn?.(`[payments] webhook delivery failed: ${e.message}`));
    }, this.webhookDelayMs);
    return { paymentId, eventId, deliveringInMs: this.webhookDelayMs };
  }

  /**
   * Verifies and applies a webhook. Returns { status, body } for the HTTP response.
   * onPaid(order, info) / onFailed(order, info) are supplied by the engine.
   */
  handleWebhook(rawBody, headers, { findOrder, onPaid, onFailed }) {
    const signature = headers['x-razorpay-signature'];
    const eventId = headers['x-razorpay-event-id'] || null;
    if (!verifySignature(rawBody, signature, this.webhookSecret)) {
      this.logEvent(null, 'signature_rejected', 'Webhook rejected: signature did not match');
      return { status: 401, body: { error: 'Invalid signature' } };
    }
    let event;
    try { event = JSON.parse(rawBody.toString('utf8')); } catch { return { status: 400, body: { error: 'Invalid JSON' } }; }
    const payment = event.payload?.payment?.entity || {};
    const linkId = event.payload?.payment_link?.entity?.id || payment.notes?.payment_link_id;
    const link = linkId ? this.state.paymentLinks[linkId] : null;
    const order = link ? findOrder(link.orderId) : null;
    const dedupeKey = eventId || `${event.event}:${payment.id}`;
    if (this.state.seenEventIds.includes(dedupeKey)) {
      this.logEvent(order, 'duplicate_ignored', `Duplicate webhook ${dedupeKey} ignored`);
      return { status: 200, body: { ok: true, duplicate: true } };
    }
    this.state.seenEventIds.push(dedupeKey);
    if (this.state.seenEventIds.length > 500) this.state.seenEventIds.shift();
    if (!link || !order) {
      this.logEvent(null, 'unknown_link', `Webhook ${event.event} for unknown link ${linkId}`);
      return { status: 200, body: { ok: true, ignored: 'unknown link' } };
    }
    this.logEvent(order, 'webhook_verified', `${event.event} received, signature verified (HMAC-SHA256)`);

    if (event.event === 'payment_link.paid' || event.event === 'payment.captured') {
      const paid = event.payload.payment_link?.entity?.amount_paid ?? payment.amount;
      if (paid !== link.amountPaise) {
        this.logEvent(order, 'amount_mismatch', `Paid ${paid / 100} but bill is ${link.amountPaise / 100}: not marked paid`);
        return { status: 200, body: { ok: true, flagged: 'amount mismatch' } };
      }
      link.status = 'paid';
      const info = { paymentId: payment.id, method: payment.method || 'upi', vpa: payment.vpa || null, amount: paid / 100, provider: link.provider };
      onPaid(order, info);
      this.logEvent(order, 'paid', `Payment ${payment.id} captured via ${String(info.method).toUpperCase()}: order marked paid automatically`);
      return { status: 200, body: { ok: true } };
    }
    if (event.event === 'payment.failed') {
      onFailed(order, { paymentId: payment.id, reason: payment.error_description || 'Payment failed' });
      this.logEvent(order, 'failed', `Payment ${payment.id} failed: ${payment.error_description || 'unknown reason'}`);
      return { status: 200, body: { ok: true } };
    }
    this.logEvent(order, 'ignored', `Event ${event.event} not used`);
    return { status: 200, body: { ok: true, ignored: event.event } };
  }
}

export async function renderPayPage({ link, order, shop, provider }) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => `₹${new Intl.NumberFormat('en-IN').format(n)}`;
  const amount = link.amountPaise / 100;
  const paid = link.status === 'paid';
  const rows = order.lines.map((l) => `<tr><td>${esc(l.name)}<small>${esc(l.describe)}</small></td><td>${inr(l.total)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pay ${inr(amount)} · ${esc(shop.name)}</title>
<style>
body{margin:0;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f5f2;color:#14181f;display:flex;justify-content:center;padding:24px 14px}
.card{background:#fff;border:1px solid #e4e7eb;border-radius:16px;max-width:420px;width:100%;box-shadow:0 8px 24px rgba(16,24,40,.06);overflow:hidden}
.head{background:#073b30;color:#fff;padding:16px 20px}.head small{opacity:.8;display:block;font-size:12px}.head b{font-size:16px}
.body{padding:18px 20px}.amt{font-size:34px;font-weight:700;margin:2px 0 4px}.muted{color:#6b7280;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:14px;margin:12px 0}td{padding:6px 0;border-bottom:1px solid #eef0f2;vertical-align:top}td:last-child{text-align:right;white-space:nowrap}td small{display:block;color:#6b7280;font-size:12px}
.btn{display:block;width:100%;border:none;border-radius:10px;padding:13px;font-size:15px;font-weight:700;cursor:pointer;margin-top:10px}
.pay{background:#0b5d4b;color:#fff}.fail{background:#fff;border:1px solid #d2d6dc;color:#a3281f}
.badge{display:inline-block;background:#fdefd9;color:#8a4f06;border-radius:6px;font-size:12px;font-weight:600;padding:2px 8px}
.ok{background:#dff2ea;color:#0b5d4b;border-radius:12px;padding:14px;font-weight:600;text-align:center}
#msg{margin-top:12px;font-size:14px;min-height:20px}
</style></head><body><div class="card">
<div class="head"><small>Paying</small><b>${esc(shop.name)}</b><small>Order ${esc(order.code)} · ${esc(order.customer.name)}</small></div>
<div class="body">
<div class="muted">Amount</div><div class="amt">${inr(amount)}</div>
${provider === 'sandbox' ? '<span class="badge">Test gateway: no real money moves</span>' : ''}
<table>${rows}</table>
${paid ? '<div class="ok">✓ Paid. The shop has been notified.</div>' : `
<button class="btn pay" id="pay">Pay ${inr(amount)} with UPI</button>
${provider === 'sandbox' ? '<button class="btn fail" id="fail">Simulate a failed payment</button>' : ''}
<div id="msg" class="muted" role="status" aria-live="polite"></div>`}
</div></div>
<script>
const msg=document.getElementById('msg');
async function go(outcome){
  document.querySelectorAll('button').forEach(b=>b.disabled=true);
  msg.textContent='Processing with your UPI app…';
  const r=await fetch(location.pathname+'/complete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({outcome})});
  const j=await r.json();
  if(!r.ok){msg.textContent=j.error||'Something went wrong';return;}
  msg.textContent=outcome==='paid'?'Payment sent. Waiting for the bank to confirm (webhook)…':'Payment failed. The shop will be told.';
  const poll=setInterval(async()=>{const s=await (await fetch(location.pathname+'/status')).json();if(s.status==='paid'){clearInterval(poll);location.reload();}},800);
  if(outcome!=='paid')setTimeout(()=>{clearInterval(poll);document.querySelectorAll('button').forEach(b=>b.disabled=false);},2500);
}
document.getElementById('pay')?.addEventListener('click',()=>go('paid'));
document.getElementById('fail')?.addEventListener('click',()=>go('failed'));
</script></body></html>`;
}
