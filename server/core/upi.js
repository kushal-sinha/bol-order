import QRCode from 'qrcode';

// A placeholder that cannot belong to anyone: "example" is not a UPI handle of any
// bank or app, so every UPI app rejects it instead of sending money to a stranger.
// Never put a real-looking ID (like "someshop@upi") in sample data: it may exist.
export const DEMO_UPI_ID = 'demo.kirana@example';

// name@handle, as used by NPCI virtual payment addresses.
const UPI_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;

export const isValidUpiId = (id) => UPI_ID.test(String(id || '').trim());
export const isDemoUpiId = (id) => !id || String(id).trim().toLowerCase() === DEMO_UPI_ID;

/** Builds a standard UPI intent link (NPCI deep-link format) and a QR code for it. */
export async function buildUpiPayment({ upiId, payee, amount, note }) {
  const params = new URLSearchParams({
    pa: upiId,
    pn: payee,
    am: amount.toFixed(2),
    cu: 'INR',
    tn: note,
  });
  // URLSearchParams encodes spaces as "+", which some UPI apps show literally.
  const link = `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
  const qrSvg = await QRCode.toString(link, { type: 'svg', margin: 1, width: 180, color: { dark: '#0B3B30', light: '#FFFFFF' } });
  return { link, qrSvg, upiId, demo: isDemoUpiId(upiId) };
}
