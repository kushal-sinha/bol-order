// Hands-free talk mode that needs no API key: the browser's own speech recognition listens
// all the time, the shop answers with the browser's own voice, and the customer can talk over
// it to interrupt. Used when Gemini Live is not configured (e.g. `docker compose up` with no keys).
//
// Echo guard: on speakers the microphone also hears the shop's voice. Words that match what
// the shop is saying right now are ignored, so the shop does not answer itself.

const getSR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
export const handsFreeSupported = () => Boolean(getSR() && 'speechSynthesis' in window);

const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

export class HandsFreeCall {
  constructor({ lang = 'en-IN', onEvent }) {
    this.lang = lang;
    this.onEvent = onEvent;
    this.active = false;
    this.speakingText = '';
  }

  start() {
    this.active = true;
    this.listen();
    this.onEvent({ type: 'ready', model: 'Browser speech (no key needed)', location: 'on this device' });
    this.onEvent({ type: 'status', text: 'Listening. Speak your order in any language.' });
  }

  listen() {
    if (!this.active) return;
    const SR = getSR();
    const rec = new SR();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    this.rec = rec;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = r[0].transcript.trim();
        if (!text || this.isEcho(text)) continue;
        if (!r.isFinal) {
          // The customer started talking while the shop speaks: stop the shop at once.
          if (this.speaking && words(text).length >= 2) this.interrupt();
          this.onEvent({ type: 'you', on: true });
          this.onEvent({ type: 'interim', text });
        } else {
          this.onEvent({ type: 'you', on: false });
          this.onEvent({ type: 'final', text, at: performance.now() });
        }
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed') { this.onEvent({ type: 'error', text: 'Microphone permission was blocked. Allow it in the address bar.' }); this.stop(); }
    };
    // Chrome ends recognition after a pause; keep the call open by starting again.
    rec.onend = () => { if (this.active) setTimeout(() => this.listen(), 150); };
    try { rec.start(); } catch { /* already running */ }
  }

  /** True when the recognised words are mostly what the shop is saying right now. */
  isEcho(text) {
    if (!this.speaking || !this.speakingText) return false;
    const said = new Set(words(this.speakingText));
    const heard = words(text);
    if (!heard.length) return true;
    const overlap = heard.filter((w) => said.has(w)).length / heard.length;
    return overlap >= 0.6;
  }

  get speaking() { return speechSynthesis.speaking; }

  say(text) {
    if (!text) return;
    const u = new SpeechSynthesisUtterance(text.replace(/₹/g, 'rupees ').replace(/×/g, ' times '));
    const voices = speechSynthesis.getVoices();
    u.voice = voices.find((v) => v.lang === this.lang) || voices.find((v) => v.lang === 'en-IN') || voices.find((v) => v.lang === 'hi-IN') || null;
    u.lang = u.voice?.lang || 'en-IN';
    u.rate = 1.05;
    this.speakingText = text;
    u.onstart = () => this.onEvent({ type: 'agent', on: true });
    u.onend = () => { this.speakingText = ''; this.onEvent({ type: 'agent', on: false }); };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    this.onEvent({ type: 'said', text: `${text} ` });
  }

  interrupt() {
    speechSynthesis.cancel();
    this.speakingText = '';
    this.onEvent({ type: 'interrupted' });
    this.onEvent({ type: 'agent', on: false });
  }

  sendText() { /* typed "done" is handled by the app in this mode */ }

  stop(reason) {
    if (!this.active) return;
    this.active = false;
    speechSynthesis.cancel();
    try { this.rec?.abort(); } catch {}
    this.onEvent({ type: 'stopped', text: reason || 'Call ended' });
  }
}
