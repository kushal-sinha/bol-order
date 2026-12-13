// Gemini integration, two ways to authenticate:
//   1. Vertex AI with Application Default Credentials. On Cloud Run the service
//      account token comes from the metadata server, so no API key exists anywhere.
//   2. Gemini API key (GEMINI_API_KEY), for local development.
// If neither is available, Gemini is off and the rule-based Hinglish parser is used.
// Gemini only *understands* speech. Matching, pack planning and prices stay in code.
import { execFileSync } from 'node:child_process';
import { UNIT_WORDS } from '../nlp/lexicon.js';
import { canon } from '../nlp/normalize.js';

const METADATA = 'http://metadata.google.internal/computeMetadata/v1';

const ITEM_RULES = `Rules: keep the customer's own product words in Latin script (e.g. "sun oil", "aata", "ande", "akki"); do not invent brands or products;
numbers can be digits or words in Hindi, English, Kannada, Tamil or Marathi (ek, do, teen, chhah, ondu, eradu, rendu...);
"aadha"=0.5, "dedh"=1.5, "dhai"=2.5, "paav"=0.25, "darjan"/"dozen"=dozen; unit is one of kg|g|l|ml|pack|pc|dozen or null;
ignore greetings and filler like "bhaiya", "anna", "bhej do", "kodi". A change like "ande 12 kar do" is still an item with quantity 12.
Never add an item or a quantity that was not actually said. If nothing is being ordered (small talk like "dukaan khuli hai?"), return "items": [].`;

/** The shop's own product words, so Gemini hears "akki" and "Colgate" instead of guessing similar words. */
const vocabularyHint = (vocab) => (vocab?.length
  ? `\nWords this shop's customers use for its products (prefer these spellings when the audio matches them; do not add them if not said): ${vocab.join(', ')}.\n`
  : '');

const EXTRACT_PROMPT = `You read grocery orders sent to an Indian kirana shop, spoken in Hindi, Hinglish, English, Kannada, Tamil or Marathi, often mixed in one sentence.
Return JSON only: {"items":[{"item":"<product words>","quantity":<number or null>,"unit":"kg|g|l|ml|pack|pc|dozen|null"}]}.
${ITEM_RULES}
Order: `;

const VOICE_PROMPT = `This is a WhatsApp voice note sent to an Indian kirana shop. It may be noisy, fast, and mix Hindi, English, Kannada, Tamil or Marathi.
Transcribe exactly what is said. Numbers matter: "aath" or "eight" is 8, "ek" is 1; do not guess a number you cannot hear.
Return JSON only: {"transcript":"<what was said, Hindi/Kannada words written in Latin script>","clear":true|false,"items":[{"item":"<product words>","quantity":<number or null>,"unit":"kg|g|l|ml|pack|pc|dozen|null"}]}.
Set "clear": false only if the audio is mostly noise or no words can be made out.
${ITEM_RULES}`;

export class Gemini {
  constructor({ apiKey = process.env.GEMINI_API_KEY, model = process.env.GEMINI_MODEL || 'gemini-3-flash-preview',
    location = process.env.GEMINI_LOCATION || 'global', project = process.env.GOOGLE_CLOUD_PROJECT,
    useVertex = process.env.GEMINI_VERTEX, timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS) || 30000 } = {}) {
    // A placeholder copied from .env.example ("your-gemini-api-key-here") counts as no key.
    this.apiKey = apiKey && !/^your-/i.test(apiKey) ? apiKey : '';
    this.model = model;
    this.location = location;
    this.project = project || '';
    this.timeoutMs = timeoutMs;
    // Vertex is used when explicitly enabled, or automatically when running on Cloud Run.
    this.vertexWanted = useVertex === 'true' || (useVertex !== 'false' && Boolean(process.env.K_SERVICE));
    this.vertexReady = false;
    this.lastError = null;
    this.stats = { calls: 0, ok: 0, failed: 0 };
  }

  /** Call once at startup; detects Vertex credentials without blocking the app. */
  async init() {
    if (!this.vertexWanted) return this;
    try {
      if (!this.project) this.project = await this.metadata('project/project-id');
      await this.accessToken();
      this.vertexReady = true;
    } catch (e) {
      this.lastError = `Vertex AI not available: ${e.message}`;
    }
    return this;
  }

  // A permission/billing refusal (401/403) means every call will fail the same way:
  // report Gemini as unavailable so the app uses its fallbacks instead of erroring.
  // It retries after a few minutes, because access changes (like a billing upgrade) take
  // a while to reach every Google server.
  get enabled() {
    if (this.blockedReason && Date.now() > this.blockedUntil) this.blockedReason = null;
    return !this.blockedReason && (this.vertexReady || Boolean(this.apiKey));
  }
  get backend() { return this.vertexReady ? 'vertex' : this.apiKey ? 'api-key' : 'off'; }

  // Local development only (GEMINI_USE_GCLOUD=true): use your own gcloud login instead of
  // the Cloud Run metadata server, so Vertex AI features can be tried on a laptop.
  get useGcloud() { return process.env.GEMINI_USE_GCLOUD === 'true' && !process.env.K_SERVICE; }

  async metadata(path) {
    if (this.useGcloud && path === 'project/project-id') return execFileSync('gcloud', ['config', 'get-value', 'project']).toString().trim();
    const res = await fetch(`${METADATA}/${path}`, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`metadata ${res.status}`);
    return res.text();
  }

  async accessToken() {
    if (this.token && this.token.expires > Date.now() + 60_000) return this.token.value;
    if (this.useGcloud) {
      this.token = { value: execFileSync('gcloud', ['auth', 'print-access-token']).toString().trim(), expires: Date.now() + 30 * 60 * 1000 };
      return this.token.value;
    }
    const json = JSON.parse(await this.metadata('instance/service-accounts/default/token'));
    this.token = { value: json.access_token, expires: Date.now() + json.expires_in * 1000 };
    return this.token.value;
  }

  endpoint() {
    if (this.vertexReady) {
      const host = this.location === 'global' ? 'aiplatform.googleapis.com' : `${this.location}-aiplatform.googleapis.com`;
      return `https://${host}/v1/projects/${this.project}/locations/${this.location}/publishers/google/models/${encodeURIComponent(this.model)}:generateContent`;
    }
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
  }

  // Long or noisy voice notes sometimes take Gemini longer than usual: one retry for a
  // timeout, rate limit or server error. Permission errors are not retried.
  async call(parts) {
    try { return await this.callOnce(parts); } catch (e) {
      if (!e.retryable) throw e;
      return this.callOnce(parts);
    }
  }

  async callOnce(parts) {
    this.stats.calls += 1;
    const headers = { 'content-type': 'application/json' };
    if (this.vertexReady) headers.authorization = `Bearer ${await this.accessToken()}`;
    else headers['x-goog-api-key'] = this.apiKey;
    try {
      const res = await fetch(this.endpoint(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            // Gemini 3 "thinks" before answering; this task needs little of it, and less is faster.
            ...(this.model.startsWith('gemini-3') ? { thinkingConfig: { thinkingLevel: process.env.GEMINI_THINKING || 'low' } } : {}),
          },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        if (res.status === 401 || res.status === 403) {
          this.blockedReason = `Gemini ${res.status}: ${(body.match(/"message":\s*"([^"]+)/) || [])[1] || body}`;
          this.blockedUntil = Date.now() + Number(process.env.GEMINI_RETRY_MS || 3 * 60 * 1000);
        }
        throw Object.assign(new Error(`Gemini ${res.status}: ${body.slice(0, 160)}`), { retryable: res.status === 429 || res.status >= 500 });
      }
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '{}';
      let out = JSON.parse(text.replace(/^```json\s*|```$/g, ''));
      // Gemini sometimes wraps the object in a one-element array: [{...}].
      if (Array.isArray(out)) out = out.find((o) => o && typeof o === 'object' && !Array.isArray(o)) || {};
      this.stats.ok += 1;
      this.lastError = null;
      return out;
    } catch (e) {
      this.stats.failed += 1;
      this.lastError = String(e.message || e);
      if (e.name === 'TimeoutError' || e.name === 'AbortError') e.retryable = true;
      throw e;
    }
  }

  static toSegments(items) {
    return (items || [])
      .filter((i) => i && i.item)
      .map((i) => {
        const u = i.unit && i.unit !== 'null' ? UNIT_WORDS.get(canon(i.unit)) || null : null;
        const qty = typeof i.quantity === 'number' && i.quantity > 0 ? i.quantity : null;
        return { item: String(i.item).toLowerCase(), qty, unit: u, qtyExplicit: qty !== null };
      });
  }

  async extract(text, vocab) {
    const out = await this.call([{ text: EXTRACT_PROMPT.replace('\nOrder: ', `${vocabularyHint(vocab)}\nOrder: `) + text }]);
    return Gemini.toSegments(out.items);
  }

  /** One multimodal call: noisy voice note in, transcript + items out.
   *  No shop vocabulary here: with audio it pulled Gemini toward listed words it did not hear
   *  ("akki" became "shakkar"). The catalogue matcher handles spelling after transcription. */
  async voiceNote(base64Audio, mimeType) {
    const out = await this.call([{ inlineData: { mimeType, data: base64Audio } }, { text: VOICE_PROMPT }]);
    return { transcript: String(out.transcript || '').trim(), clear: out.clear !== false, segs: Gemini.toSegments(out.items) };
  }

  /** Groceries needed to cook a dish, as items. Matching to the shop's catalogue happens in code. */
  async recipe(dish, servings, vocab) {
    const out = await this.call([{ text: `A customer of an Indian kirana (grocery) shop wants to cook "${dish}"${servings ? ` for ${servings} people` : ''}.
List the groceries to buy for it: raw ingredients a kirana sells (no water, no utensils), with realistic amounts to buy, at most 10 items.
Use simple Indian grocery words${vocab?.length ? `, and prefer these words this shop uses when they fit: ${vocab.slice(0, 200).join(', ')}` : ''}.
Return JSON only: {"dish":"<dish name in English, title case>","servings":<number>,"items":[{"item":"<grocery words>","quantity":<number>,"unit":"kg|g|l|ml|pack|pc|dozen"}]}` }]);
    return { dish: String(out.dish || dish), servings: Number(out.servings) || servings || null, segs: Gemini.toSegments(out.items) };
  }

  /**
   * Speaks text in the same "Puck" voice that Gemini Live uses (Google Chirp 3 HD voices),
   * in Hindi, Kannada or Indian English. Returns base64 MP3, or null if unavailable.
   */
  async speak(text, lang = 'en-IN') {
    const languageCode = { hi: 'hi-IN', kn: 'kn-IN', en: 'en-IN', hinglish: 'en-IN' }[lang] || lang;
    const voice = `${languageCode}-Chirp3-HD-${process.env.GEMINI_LIVE_VOICE || 'Puck'}`;
    const key = `${voice}|${text}`;
    this.ttsCache ||= new Map();
    if (this.ttsCache.has(key)) return this.ttsCache.get(key);
    const headers = { 'content-type': 'application/json' };
    let url = 'https://texttospeech.googleapis.com/v1/text:synthesize';
    if (this.vertexReady) { headers.authorization = `Bearer ${await this.accessToken()}`; headers['x-goog-user-project'] = this.project; }
    else if (this.apiKey) url += `?key=${encodeURIComponent(this.apiKey)}`;
    else return null;
    const res = await fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ input: { text: String(text).slice(0, 1500) }, voice: { languageCode, name: voice }, audioConfig: { audioEncoding: 'MP3' } }) });
    if (!res.ok) throw new Error(`Text-to-Speech ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const audio = (await res.json()).audioContent;
    if (this.ttsCache.size > 200) this.ttsCache.clear();
    this.ttsCache.set(key, audio);
    return audio;
  }

  /** Rewrites the report's facts as short, friendly tips in the owner's language. Facts only, no new numbers. */
  async reportTips(facts, lang) {
    const language = { hi: 'Hindi in Devanagari script', kn: 'Kannada in Kannada script', en: 'simple Indian English', hinglish: 'Hinglish (Hindi in Latin script)' }[lang] || 'Hinglish (Hindi in Latin script)';
    const out = await this.call([{ text: `You advise the owner of a small Indian kirana shop. Rewrite these weekly facts as 4 to 5 short, warm, practical tips in ${language}, speaking to the owner directly.
Use ONLY the numbers and items given; never invent numbers, items or percentages. Write money with the ₹ sign exactly as given (e.g. ₹17,123). When you mention the percentage change, also say last week's amount so the comparison is clear. Each tip is one sentence.
Facts: ${JSON.stringify(facts)}
Return JSON only: {"tips":["..."]}` }]);
    return Array.isArray(out.tips) ? out.tips.map(String).filter(Boolean).slice(0, 5) : null;
  }

  async transcribe(base64Audio, mimeType) {
    const r = await this.voiceNote(base64Audio, mimeType);
    return { transcript: r.transcript, clear: r.clear };
  }

  status() {
    return { gemini: this.enabled, backend: this.backend, model: this.model, location: this.vertexReady ? this.location : null, blocked: this.blockedReason || null, lastError: this.lastError, stats: this.stats };
  }
}
