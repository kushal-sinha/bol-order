// SMS with the bill and UPI payment link for orders taken on a phone call (there is no chat).
// Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SMS_FROM) or Exotel (EXOTEL_SID,
// EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_SMS_FROM, EXOTEL_SUBDOMAIN). Without either, the SMS
// is only logged. Note: SMS to Indian numbers needs DLT-registered templates with Indian senders.
export async function sendSms(to, body, env = process.env, log = console) {
  if (!to) return { sent: false, reason: 'no number' };
  try {
    if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_SMS_FROM) {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: env.TWILIO_SMS_FROM, Body: body }),
      });
      return { sent: res.ok, provider: 'twilio', status: res.status };
    }
    if (env.EXOTEL_SID && env.EXOTEL_API_KEY && env.EXOTEL_API_TOKEN && env.EXOTEL_SMS_FROM) {
      const host = env.EXOTEL_SUBDOMAIN || 'api.exotel.com';
      const res = await fetch(`https://${host}/v1/Accounts/${env.EXOTEL_SID}/Sms/send.json`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`${env.EXOTEL_API_KEY}:${env.EXOTEL_API_TOKEN}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ From: env.EXOTEL_SMS_FROM, To: to, Body: body }),
      });
      return { sent: res.ok, provider: 'exotel', status: res.status };
    }
  } catch (e) { log.warn?.(`SMS failed: ${e.message}`); return { sent: false, reason: e.message }; }
  log.log?.(`[sms] (not configured) to ${String(to).replace(/\d(?=\d{4})/g, '•')}: ${body}`);
  return { sent: false, reason: 'SMS not configured' };
}
