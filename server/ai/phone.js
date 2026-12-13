// Phone calls to Gemini Live: a customer dials the shop's number, and the call is answered by
// the same Gemini Live agent as the browser's Talk live button.
//
// The calling provider streams the call audio to this server over a WebSocket:
//   - Exotel ("Voicebot" applet):  /api/phone/exotel   16-bit PCM, 8 kHz, base64 JSON frames
//   - Twilio (<Connect><Stream>):   /api/phone/twilio   8-bit mu-law, 8 kHz, base64 JSON frames
// Phone audio is 8 kHz; Gemini Live listens at 16 kHz and speaks at 24 kHz, so audio is
// resampled both ways. When Gemini is interrupted, the provider is told to drop queued audio.
import { LiveTools, openGeminiLive, liveAvailable, MAX_SESSIONS, MAX_SESSION_MS } from './live.js';

// ---------- audio helpers ----------
const b64ToInt16 = (b64) => { const b = Buffer.from(b64, 'base64'); return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2)); };
const int16ToB64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

/** 8 kHz -> 16 kHz by linear interpolation. */
export function up8to16(pcm) {
  const out = new Int16Array(pcm.length * 2);
  for (let i = 0; i < pcm.length; i++) {
    const a = pcm[i];
    const b = i + 1 < pcm.length ? pcm[i + 1] : a;
    out[2 * i] = a;
    out[2 * i + 1] = (a + b) >> 1;
  }
  return out;
}

/** 24 kHz -> 8 kHz by averaging each group of three samples (a simple low-pass). */
export function down24to8(pcm) {
  const out = new Int16Array(Math.floor(pcm.length / 3));
  for (let i = 0; i < out.length; i++) out[i] = (pcm[3 * i] + pcm[3 * i + 1] + pcm[3 * i + 2]) / 3;
  return out;
}

// G.711 mu-law, used by Twilio.
export function muLawDecode(bytes) {
  const out = new Int16Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const u = ~bytes[i] & 0xff;
    const t = (((u & 0x0f) << 3) + 0x84) << ((u & 0x70) >> 4);
    out[i] = u & 0x80 ? 0x84 - t : t - 0x84;
  }
  return out;
}
export function muLawEncode(pcm) {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let s = pcm[i];
    const sign = s < 0 ? 0x80 : 0;
    if (s < 0) s = -s;
    s = Math.min(s, 32635) + 0x84;
    let exp = 7;
    for (let mask = 0x4000; (s & mask) === 0 && exp > 0; mask >>= 1) exp--;
    const mant = (s >> (exp + 3)) & 0x0f;
    out[i] = ~(sign | (exp << 4) | mant) & 0xff;
  }
  return out;
}

const mask = (phone) => (phone ? String(phone).replace(/\d(?=\d{4})/g, '•') : 'unknown number');

const PHONE_INSTRUCTION = `
This conversation is a PHONE CALL. Keep every reply very short (one sentence when possible), speak naturally, and never read out long lists: summarise ("paneer, butter, tamatar aur masale"). When the customer is done, call finish_order and tell them the bill and UPI payment link will come by SMS once the shopkeeper confirms.`;

/** One phone call. `req.url` decides the provider format. */
export function handlePhoneCall(ws, req, { ai, engine, store, tools: sharedTools, sessions }) {
  const provider = req.url.includes('twilio') ? 'twilio' : 'exotel';
  const log = (...a) => console.log(`[phone:${provider}]`, ...a);
  if (!liveAvailable(ai)) { log('Gemini Live is not configured; closing call'); return ws.close(); }
  if (sessions.active >= MAX_SESSIONS) { log('too many live sessions; closing call'); return ws.close(); }
  sessions.active += 1;

  // Each call gets its own tools, so the order is tagged with this caller's number.
  const tools = new LiveTools({ engine, search: sharedTools.search, store });
  let streamId = null;
  let live = null;
  let outBuf = []; // 8 kHz samples waiting to be sent (Exotel wants chunks of at least 3200 bytes)
  const EXOTEL_CHUNK = 1600; // samples = 3200 bytes = 200 ms
  const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

  const sendAudio8k = (pcm8) => {
    if (provider === 'twilio') {
      send({ event: 'media', streamSid: streamId, media: { payload: muLawEncode(pcm8).toString('base64') } });
      return;
    }
    for (const s of pcm8) outBuf.push(s);
    while (outBuf.length >= EXOTEL_CHUNK) {
      send({ event: 'media', stream_sid: streamId, media: { payload: int16ToB64(Int16Array.from(outBuf.splice(0, EXOTEL_CHUNK))) } });
    }
  };
  const flushExotel = () => {
    if (provider !== 'exotel' || !outBuf.length) return;
    const n = Math.ceil(outBuf.length / 160) * 160; // pad to a multiple of 320 bytes
    const chunk = new Int16Array(Math.max(n, EXOTEL_CHUNK));
    chunk.set(outBuf);
    outBuf = [];
    send({ event: 'media', stream_sid: streamId, media: { payload: int16ToB64(chunk) } });
  };
  const clearProvider = () => {
    outBuf = [];
    send(provider === 'twilio' ? { event: 'clear', streamSid: streamId } : { event: 'clear', stream_sid: streamId });
  };

  const end = () => { live?.close(); try { ws.close(); } catch {} };
  const timer = setTimeout(end, MAX_SESSION_MS);
  ws.on('close', () => { clearTimeout(timer); sessions.active -= 1; live?.close(); log('call ended'); });

  const startGemini = (caller) => {
    tools.caller = caller;
    log(`call from ${mask(caller.phone)}`);
    live = openGeminiLive({ ai, store, tools, instruction: PHONE_INSTRUCTION }, {
      ready: () => live.sendText(`A customer${caller.phone ? '' : ''} has just phoned the shop. Greet them in one short Hinglish sentence, like: "Namaste, ${store.state.shop?.name || 'Sharma Kirana Store'}. Boliye, kya chahiye?"`),
      audio: (b64) => sendAudio8k(down24to8(b64ToInt16(b64))),
      turnComplete: () => flushExotel(),
      interrupted: () => clearProvider(),
      heard: (t) => log('heard:', t),
      tool: (t) => log('tool:', t.name),
      error: (m) => log('error:', m),
      ended: () => end(),
    });
  };

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    const ev = m.event;
    if (ev === 'start') {
      streamId = m.stream_sid || m.streamSid || m.start?.stream_sid || m.start?.streamSid;
      const st = m.start || {};
      const phone = st.from || st.From || st.customParameters?.from || st.custom_parameters?.from || null;
      startGemini({ phone, callId: st.call_sid || st.callSid || null, provider });
    } else if (ev === 'media' && live && m.media?.payload) {
      const pcm8 = provider === 'twilio' ? muLawDecode(Buffer.from(m.media.payload, 'base64')) : b64ToInt16(m.media.payload);
      live.sendAudio16k(int16ToB64(up8to16(pcm8)));
    } else if (ev === 'stop') {
      end();
    }
  });
}
