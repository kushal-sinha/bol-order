// Optional Gemini integration. With GEMINI_API_KEY set, Gemini extracts items from
// messy speech and can transcribe recorded audio. Without a key, the rule-based
// Hinglish parser does the work and the UI shows "Gemini key not set".
import { UNIT_WORDS } from '../nlp/lexicon.js';
import { canon } from '../nlp/normalize.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const EXTRACT_PROMPT = `You read grocery orders spoken to an Indian kirana shop in Hindi, Hinglish, English, Marathi or Tamil.
Return JSON only: {"items":[{"item":"<product words as spoken, Latin script>","quantity":<number or null>,"unit":"kg|g|l|ml|pack|pc|dozen|null"}]}.
Rules: keep the customer's own product words (e.g. "sun oil", "aata", "ande"); do not invent brands; "aadha"=0.5, "dedh"=1.5, "paav"=0.25, "darjan"=dozen;
ignore greetings and filler like "bhaiya", "bhej do". If nothing is being ordered, return {"items":[]}.
Order: `;

export class Gemini {
  constructor({ apiKey, model = 'gemini-2.5-flash', timeoutMs = 8000 } = {}) {
    this.apiKey = apiKey || '';
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  get enabled() { return Boolean(this.apiKey); }

  async call(parts) {
    const res = await fetch(`${ENDPOINT}/${encodeURIComponent(this.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}`);
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '{}';
    return JSON.parse(text);
  }

  async extract(text) {
    const out = await this.call([{ text: EXTRACT_PROMPT + text }]);
    return (out.items || [])
      .filter((i) => i && i.item)
      .map((i) => {
        const u = i.unit ? UNIT_WORDS.get(canon(i.unit)) || null : null;
        const qty = typeof i.quantity === 'number' && i.quantity > 0 ? i.quantity : null;
        return { item: String(i.item).toLowerCase(), qty, unit: u, qtyExplicit: qty !== null };
      });
  }

  async transcribe(base64Audio, mimeType) {
    const out = await this.call([
      { inline_data: { mime_type: mimeType, data: base64Audio } },
      { text: 'Transcribe this grocery order exactly as spoken. Write Hindi words in Latin script (Hinglish). Return JSON {"transcript":"...","clear":true|false}. Set clear=false if the audio is mostly noise.' },
    ]);
    return { transcript: String(out.transcript || '').trim(), clear: out.clear !== false };
  }
}
