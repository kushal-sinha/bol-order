// Voice capture for the browser.
// 1. Web Speech API (Chrome, Edge, Safari): live interim transcript, no key needed.
// 2. MediaRecorder + server-side Gemini transcription when a Gemini key is configured.
// Both stop after 5 seconds of silence and report an empty result, so nothing is guessed.

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export const speechSupported = () => Boolean(SR);
export const recorderSupported = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export class SpeechInput {
  constructor({ lang = 'en-IN', silenceMs = 5000, onInterim, onFinal, onError, onState } = {}) {
    Object.assign(this, { lang, silenceMs, onInterim, onFinal, onError, onState });
    this.active = false;
  }

  start() {
    if (this.active || !SR) return;
    const rec = new SR();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    this.rec = rec;
    this.finalText = '';
    this.confidences = [];
    this.active = true;
    this.heardSomething = false;

    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          this.finalText += `${r[0].transcript} `;
          if (r[0].confidence > 0) this.confidences.push(r[0].confidence);
        } else interim += r[0].transcript;
      }
      this.heardSomething = true;
      this.onInterim?.((this.finalText + interim).trim());
      this.armSilence();
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      this.onError?.(e.error === 'not-allowed' ? 'Microphone permission was blocked. Allow it in the address bar, or type instead.' : `Voice error: ${e.error}`);
    };
    rec.onend = () => this.finish();
    try { rec.start(); } catch (err) { this.active = false; this.onError?.(String(err.message || err)); return; }
    this.onState?.(true);
    this.armSilence();
  }

  armSilence() {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => this.stop(), this.silenceMs);
  }

  stop() {
    clearTimeout(this.silenceTimer);
    try { this.rec?.stop(); } catch { /* already stopped */ }
  }

  finish() {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.silenceTimer);
    this.onState?.(false);
    const confidence = this.confidences.length ? Math.min(...this.confidences) : null;
    this.onFinal?.(this.finalText.trim(), { confidence, heard: this.heardSomething });
  }
}

/** Records audio and returns base64 for server-side transcription (Gemini). */
export class RecorderInput {
  constructor({ silenceMs = 5000, maxMs = 30000, onFinal, onError, onState } = {}) {
    Object.assign(this, { silenceMs, maxMs, onFinal, onError, onState });
    this.active = false;
  }

  async start() {
    if (this.active) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true } });
    } catch {
      this.onError?.('Microphone permission was blocked. Allow it in the address bar, or type instead.');
      return;
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.onstop = () => this.finish();
    this.rec.start(250);
    this.active = true;
    this.onState?.(true);
    this.maxTimer = setTimeout(() => this.stop(), this.maxMs);
  }

  stop() {
    clearTimeout(this.maxTimer);
    if (this.rec?.state === 'recording') this.rec.stop();
  }

  async finish() {
    this.active = false;
    this.onState?.(false);
    this.stream?.getTracks().forEach((t) => t.stop());
    const blob = new Blob(this.chunks, { type: this.rec.mimeType || 'audio/webm' });
    if (blob.size < 2000) { this.onFinal?.(null); return; }
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    this.onFinal?.({ audio: btoa(bin), mimeType: blob.type.split(';')[0] });
  }
}

/** Reads short replies aloud in the Gemini voice; the browser's voice only if that fails. */
let replyAudio = null;
/** Stop a reply that is playing (used when a live call starts). */
let replyGen = 0;
export function stopReplyVoice() { replyGen += 1; replyAudio?.pause(); replyAudio = null; try { speechSynthesis?.cancel?.(); } catch {} }
export async function speak(text, enabled) {
  if (!enabled || !text) return;
  try { speechSynthesis?.cancel?.(); } catch {}
  replyAudio?.pause();
  const gen = ++replyGen;
  const lang = /[\u0C80-\u0CFF]/.test(text) ? 'kn' : /[\u0900-\u097F]/.test(text) ? 'hi' : 'hinglish';
  try {
    const res = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang }) });
    if (!res.ok) throw new Error('tts');
    const r = await res.json();
    if (gen !== replyGen) return;
    replyAudio = new Audio(`data:${r.mimeType};base64,${r.audio}`);
    await replyAudio.play();
  } catch {
    if (gen === replyGen) browserSpeak(text);
  }
}

function browserSpeak(text) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text.replace(/₹/g, 'rupees ').replace(/×/g, ' times '));
  const voices = speechSynthesis.getVoices();
  u.voice = voices.find((v) => v.lang === 'en-IN') || voices.find((v) => v.lang === 'hi-IN') || null;
  u.lang = u.voice?.lang || 'en-IN';
  u.rate = 1.02;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
