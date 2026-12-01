// Live talk mode in the browser: microphone -> 16 kHz PCM -> /api/live -> Gemini Live,
// and Gemini's 24 kHz spoken reply -> speakers. Talking while the agent speaks interrupts it.
// It also measures response latency: from the moment the customer stops speaking to the
// first sound of the agent's reply.

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor('bol-tap', Tap);`;

const b64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };

export const liveSupported = () => Boolean(window.WebSocket && window.AudioWorkletNode && navigator.mediaDevices?.getUserMedia);

export class LiveCall {
  constructor({ onEvent }) {
    this.onEvent = onEvent;
    this.active = false;
    this.sources = new Set();
    this.nextTime = 0;
    this.lastVoiceAt = 0;       // last time the microphone heard the customer
    this.speaking = false;
    this.waitingReply = false;  // customer finished a turn and no reply audio yet
  }

  async start() {
    this.active = true;
    this.onEvent({ type: 'status', text: 'Connecting to Gemini Live…' });
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    this.inCtx = new AudioContext();
    this.outCtx = new AudioContext({ sampleRate: 24000 });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await this.inCtx.audioWorklet.addModule(url);
    const src = this.inCtx.createMediaStreamSource(this.stream);
    this.tap = new AudioWorkletNode(this.inCtx, 'bol-tap');
    src.connect(this.tap);

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/api/live`);
    this.ws.onmessage = (e) => this.handle(JSON.parse(e.data));
    this.ws.onclose = () => this.stop('Call ended');
    this.ws.onerror = () => this.onEvent({ type: 'error', text: 'Could not connect to Gemini Live.' });

    // Downsample the mic to 16 kHz 16-bit PCM in 40 ms chunks.
    const ratio = this.inCtx.sampleRate / 16000;
    let pending = [];
    let pendingLen = 0;
    this.tap.port.onmessage = (e) => {
      if (this.ws?.readyState !== WebSocket.OPEN || !this.ready) return;
      const input = e.data;
      let rms = 0;
      for (let i = 0; i < input.length; i++) rms += input[i] * input[i];
      rms = Math.sqrt(rms / input.length);
      const now = performance.now();
      if (rms > 0.025) {
        this.lastVoiceAt = now;
        if (!this.speaking) { this.speaking = true; this.onEvent({ type: 'you', on: true }); }
      } else if (this.speaking && now - this.lastVoiceAt > 350) {
        this.speaking = false;
        this.waitingReply = true;
        this.onEvent({ type: 'you', on: false });
      }
      const outLen = Math.floor(input.length / ratio);
      const out = new Int16Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)]));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      pending.push(out); pendingLen += outLen;
      if (pendingLen >= 640) {
        const merged = new Int16Array(pendingLen);
        let o = 0;
        for (const p of pending) { merged.set(p, o); o += p.length; }
        pending = []; pendingLen = 0;
        this.ws.send(JSON.stringify({ type: 'audio', data: b64(merged.buffer) }));
      }
    };
  }

  handle(m) {
    if (m.type === 'ready') { this.ready = true; this.onEvent({ type: 'status', text: 'Listening. Speak your order in any language.' }); this.onEvent(m); return; }
    if (m.type === 'audio') {
      if (this.waitingReply && this.lastVoiceAt) {
        this.onEvent({ type: 'latency', ms: Math.round(performance.now() - this.lastVoiceAt) });
        this.waitingReply = false;
      }
      this.play(m.data);
      return;
    }
    if (m.type === 'interrupted') this.flush();
    this.onEvent(m);
  }

  play(data) {
    const bytes = unb64(data);
    const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    const buf = this.outCtx.createBuffer(1, pcm.length, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const node = this.outCtx.createBufferSource();
    node.buffer = buf;
    node.connect(this.outCtx.destination);
    this.nextTime = Math.max(this.nextTime, this.outCtx.currentTime + 0.02);
    node.start(this.nextTime);
    this.nextTime += buf.duration;
    this.sources.add(node);
    this.onEvent({ type: 'agent', on: true });
    node.onended = () => { this.sources.delete(node); if (!this.sources.size) this.onEvent({ type: 'agent', on: false }); };
  }

  /** The customer talked over the agent: stop its voice at once. */
  flush() {
    for (const s of this.sources) { try { s.stop(); } catch {} }
    this.sources.clear();
    this.nextTime = 0;
    this.onEvent({ type: 'agent', on: false });
  }

  sendText(text) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'text', text })); }

  stop(reason) {
    if (!this.active) return;
    this.active = false;
    this.flush();
    try { this.ws?.close(); } catch {}
    try { this.tap?.disconnect(); } catch {}
    this.stream?.getTracks().forEach((t) => t.stop());
    try { this.inCtx?.close(); } catch {}
    try { this.outCtx?.close(); } catch {}
    this.onEvent({ type: 'stopped', text: reason || 'Call ended' });
  }
}
