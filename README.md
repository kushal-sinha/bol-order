# Bol Order · Build with Google Gemini

**Voice orders for India's kirana stores, understood by Gemini.** A customer sends a WhatsApp-style voice note in Hinglish, Kannada or Hindi. Gemini on Vertex AI hears it, Bol Order matches every item to the shop's own catalogue and prices it in code, the owner approves by voice, and the customer gets a UPI payment link. The order is marked paid by a **verified webhook**, not by hand.

**Live:** https://bol-order-842489322767.asia-south1.run.app · **Accuracy report:** https://bol-order-842489322767.asia-south1.run.app/eval.html · **Demo video:** https://youtu.be/TIBMn4r084g · **Build journey:** https://x.com/kushalsinha851/status/2127817182885335522

Built for **Build with Google Gemini** (Hack2skill), problem statement **Customer & Frontline Voice Agents**, by team Bol Bachchan Labs.

## Talk live: a real-time voice agent (Gemini Live API)

Tap **Talk live** in the customer chat and just talk to the shop. This is a real-time, voice-to-voice conversation using the **Gemini Live API** on Vertex AI (`gemini-live-2.5-flash-native-audio`):

- **Natural turn-taking and interruptions.** The browser streams 16 kHz microphone audio; Gemini answers in its own voice. Talk over it and it stops at once (shown as *Interrupted ✋*).
- **Code-switched and noisy speech.** Hinglish, Hindi, Kannada and Tamil words in one sentence, from a noisy street.
- **Action-oriented agent, grounded in the shop's knowledge.** Gemini calls tools instead of guessing: `update_order` (catalogue search, pack planning and prices in code), `look_up_product` (price and stock), `finish_order`, `hand_off_to_shopkeeper` (credit, discounts, complaints).
- **Human in control.** The agent can build the order but cannot send a bill: the shop owner approves every bill before the UPI payment link goes out.
- **Visible response latency.** Each reply shows how long it took from the moment the customer stopped speaking (about 2 to 3 s including the catalogue lookup, measured with `scripts/live-test.mjs`).

```bash
node scripts/live-test.mjs https://bol-order-842489322767.asia-south1.run.app   # streams real noisy voice notes into a live call
```

## What the judges asked for, and where it is

| Feedback | What we built | See it |
|---|---|---|
| "Test noisy, rapid code-switched WhatsApp voice notes against your 90% auto-match target" | 175 noisy, rapid, code-switched orders and 60 real noisy voice notes (OGG/Opus, sped up, background noise down to 6 dB SNR) scored end to end | `/eval.html` on the live app, `eval/`, results below |
| "Show live UPI payment-link generation" | Every confirmed bill creates a payment link (Razorpay Payment Links with `upi_link`, or the built-in test gateway) with a QR code | Confirm an order, tap **Pay via UPI** |
| "…and webhook confirmation" | HMAC-SHA256 signed webhooks, verified in constant time; duplicates ignored; amount checked; the order turns **Paid** automatically and the customer is told | Pay on the payment page; watch **Payment events** on the owner's order |

## Results (measured on the live Cloud Run service, 29 Nov 2026)

| Test | Cases | Auto-matched (target 90%) | Silent errors | Avg time |
|---|---|---|---|---|
| Built-in Hinglish parser, no AI | 175 typed orders | **97.9%** | 0.9% | instant |
| Gemini, text transcripts | 175 typed orders | **98.6%** | 0.2% | 3.4 s |
| **Gemini, noisy voice notes, Google Cloud natural Indian voices** | 60 voice notes | **92.1%** ✓ | 5.2% | 4.9 s |
| Gemini, noisy voice notes, macOS voices | same 60 | 79.1%, below target | 11.3% | 5.2 s |

"Auto-matched" means the right product and quantity went on the bill with no question to the owner. A "silent error" is a wrong line added without asking, the costly kind.

**How the voice notes are made.** The same 60 code-switched orders (Hinglish, Kannada and Tamil words, fillers, rapid run-on speech) are spoken by text-to-speech, sped up 1.1–1.25×, mixed with background noise (quiet room 25 dB SNR, home 12 dB, street 6 dB) and encoded as OGG/Opus, the WhatsApp voice-note format. Gemini receives the audio itself. With Google Cloud's natural Indian voices (Chirp 3 HD, `eval/make-audio-gcp.mjs`): quiet 94.1%, home 90.0%, street 91.7%.

**Why two voice sets.** The macOS voices often mispronounce Indian words ("aath kilo" comes out close to "ek kilo", "akki" sounds like "Horlicks"), so a person would mishear them too. They are kept as a harder stress test. Neither set is a real customer: the next step is the same test with recorded WhatsApp voice notes from shop customers. Every voice order still goes to the shop owner for approval before a bill is sent, so a mishearing is caught there.

## Architecture on Google Cloud

```mermaid
flowchart LR
  V[Voice note<br/>OGG/Opus] -->|audio| G[Gemini on Vertex AI<br/>transcript + items JSON]
  G --> P[Catalogue search<br/>phonetic + aliases]
  P --> Q[Pack planner<br/>prices in code]
  Q --> O[Owner approves<br/>by voice]
  O --> L[Payment link<br/>Razorpay / test gateway]
  L -->|signed webhook| W[/api/payments/webhook<br/>verify HMAC, dedupe, amount/]
  W --> D[Order paid<br/>customer notified]
```

- **Cloud Run** (asia-south1, Mumbai) runs the app from this repo's Dockerfile, built by **Cloud Build** from source (`deploy/cloudrun.sh`).
- **Gemini on Vertex AI** (`gemini-3-flash-preview`, global endpoint). The app authenticates with the Cloud Run **service account** through the metadata server: there is no API key anywhere. One multimodal call turns a voice note into a transcript and structured items.
- **Gemini Live API on Vertex AI** (`gemini-live-2.5-flash-native-audio`, us-central1) for *Talk live*: the browser talks to Cloud Run over a WebSocket (`/api/live`), and Cloud Run relays audio to Gemini Live with the same service-account token, running the order tools when Gemini calls them.
- **Gemini understands; code decides.** Matching, quantities, pack planning and every rupee are computed in code. If Gemini is unavailable, the built-in Hinglish parser takes over.
- **Payments:** set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (test mode works) to use Razorpay Payment Links; otherwise the built-in test gateway hosts the pay page and delivers Razorpay-shaped, HMAC-signed webhooks.

## Run the evaluation yourself

```bash
node eval/run.mjs                                  # built-in parser, in-process
node eval/run.mjs --url=https://bol-order-842489322767.asia-south1.run.app --gemini      # Gemini, text transcripts
node eval/make-audio.mjs 60                        # make noisy voice notes (macOS voices + ffmpeg)
node eval/run.mjs --url=https://bol-order-842489322767.asia-south1.run.app --audio       # Gemini, noisy audio (macOS voices)
node eval/make-audio-gcp.mjs                       # same cases with Google Cloud natural voices
node eval/run.mjs --url=https://bol-order-842489322767.asia-south1.run.app --audio --voices=google
```

## Deploy your own copy

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com aiplatform.googleapis.com
bash deploy/check-models.sh                        # which Gemini models your project can call
MODEL=gemini-3-flash-preview bash deploy/cloudrun.sh
```

---

# The prototype in detail

**Voice orders for India's kirana stores.** A customer speaks their grocery order in Kannada, Hindi, Hinglish or their own language. Bol Order matches every item to the shop's own catalogue, turns "8 kilo" into real packs, and drafts a bill. The owner approves or corrects it by voice, and the customer gets the bill with a UPI payment link.

**Demo video:** https://youtu.be/TIBMn4r084g

The demo shop is **Sharma Kirana Store, Jayanagar, Bengaluru**, so customers can order in Kannada as well as Hindi, Hinglish and English.

```
Customer: "Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do"
Bol Order: Fortune Sunflower Oil 5 L ×1 + 1 L ×3 ₹1,205   (8 kilo ko 8 litre maana)
           Aashirvaad Atta 5 kg ×2                 ₹520     ("2 packet" = 5 kg maana)
           Ande ×6                                 ₹42
           Total ₹1,767. Dukaan ke confirm karne ka intezaar karein.
Owner:     "ande 12 kar do"  ->  Confirm  ->  customer gets "Pay ₹1,809 via UPI"
```

## Run it

```bash
docker compose up --build
```

Open **http://localhost:3000**. No API keys and no `.env` file are needed.

See **[requirements.md](requirements.md)** for memory, disk, browser and microphone requirements (short version: about 1.5 GB of free RAM, Chrome or Edge for voice; in Firefox, type or tap a sample).

- The app starts in a few seconds. OpenSearch takes about 30–60 seconds to boot; until then the app uses its built-in search (same scoring), and the status chip at the top switches to **Search: OpenSearch** when it is ready.
- Voice input uses the browser's speech recognition: use **Chrome or Edge** (Safari also works). Allow the microphone when asked. You can also type, dictate with **Wispr Flow**, or tap a sample under the chat.

Without Docker (Node 20+): `npm install && npm start`. It uses the built-in search unless `OPENSEARCH_URL` points to a running OpenSearch.

## Try this

| Say (customer) | What happens |
|---|---|
| "Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do" | Draft bill ₹1,767 with the unit and pack assumptions shown |
| "Aur ek Maggi bhi" | Maggi is out of stock, so it offers Yippee; tap **Haan** |
| "Son oil 1 litre" | Unsure match: "Kya aapka matlab Fortune Sunflower Oil tha?" |
| "Amul 2 packet" | Two Amul products: "Amul Taaza Milk ya Amul Butter?" |
| "Tel, sarson ka tel" | One item, not two: the general "tel" is merged into mustard oil |
| "Dedh kilo chini aur paav kilo pyaz" | Loose items priced by weight (1.5 kg, 250 g) |
| "Anna 2 kilo akki mattu ondu dozen motte kodi" | Kannada: akki → rice, motte → eggs, ondu dozen → 12 |
| "ಎರಡು ಕೆಜಿ ಅಕ್ಕಿ ಮತ್ತು ಒಂದು ಲೀಟರ್ ಹಾಲು ಕೊಡಿ" | Kannada script works the same way |
| "भैया दो किलो चावल और एक दर्जन अंडे" | So does Devanagari |
| "Oil nahi chahiye" / "Ande 12 kar do" | The customer edits the draft |
| "Bhaiya dukaan khuli hai?" | Not an order: forwarded to the owner's Messages |
| Silence or noise | "Awaaz saaf nahi aayi, ek baar phir bolenge?" (after 2 tries, suggests typing) |

| Say (owner, on an order) | What happens |
|---|---|
| "Ande 12 kar do" | Quantity changed, shown as *Edited by voice: 6 pcs → 12 pcs* |
| "Saffola de do" | Swaps the oil brand, keeping the amount |
| "Atta hata do" | Removes the line |
| "2 kilo chini bhi" | Adds a line |

In **Catalogue**, say "Tata namak 1 kilo 30, Paneer 200 gram 90, Maggi 14": existing products are updated, new ones are added, and anything missing (pack size, price) is asked, never guessed. The **Search test** box shows how a spoken word maps to products, with confidence.

## How it works

```mermaid
flowchart LR
  A[Customer speaks] -->|Web Speech API<br/>or Gemini audio| B[Transcript]
  B --> C[Hinglish parser<br/>numbers, fractions, units<br/>or Gemini JSON]
  C --> D[OpenSearch<br/>fuzzy + synonyms + phonetic]
  D --> E[Re-rank and confidence]
  E -->|>= 82%| F[Pack planner]
  E -->|60–82%| Q[Ask: kya aapka matlab...?]
  E -->|< 60%| N[Not found: flag, never invent]
  F --> G[Draft cart + flags]
  G --> H[Owner: confirm or edit by voice]
  H --> I[UPI link + QR]
```

1. **Voice capture**: Web Speech API in the browser (`en-IN`, `kn-IN`, `hi-IN`, `ta-IN`, `mr-IN`), with live transcript, hold-to-talk or tap-to-toggle, and a 5-second silence cut-off. With a Gemini key, browsers without speech recognition record audio and Gemini transcribes it.
2. **Understanding** (`server/nlp`): transliterates Kannada and Devanagari script, normalises spelling ("aata" = "atta" = "आटा", "akki" = "ಅಕ್ಕಿ"), reads Kannada, Hindi, English, Tamil and Marathi numbers and Indian fractions (*aadha, paav, dedh, dhai, sava*), units (*kilo, litre, packet, darjan*), and drops filler (*bhaiya, bhej do*). "do" is treated as 2 before an item but as a verb in "bhej do". With `GEMINI_API_KEY`, Gemini extracts items as strict JSON and the rules are the fallback.
3. **Search** (`server/search`): each phrase goes to **OpenSearch**, which handles fuzzy matching, Hinglish synonyms (*tel → oil, kanda → onion*), search-as-you-type prefixes and phonetic keys. The hits are re-ranked with a Hinglish phonetic similarity score so the confidence is calibrated. If OpenSearch is down or still starting, the same scoring runs in-process.
4. **Decisions** (`server/core/engine.js`): confident matches go in the cart; unsure ones trigger a yes/no question; brands within one category use the shop's default; different products ("Amul") trigger a choice; out-of-stock items get a same-category substitute; unknown items are never invented.
5. **Pack planning** (`server/core/units.js`): converts the requested amount into the fewest packs with the least overage (8 L → 5 L + 3 × 1 L), prices loose goods by weight, and records every assumption as a flag the owner sees.
6. **Owner approval and payment** (set the shop's real UPI ID first; until then bills use a demo ID that no UPI app accepts): the owner edits by voice, confirms, and the customer gets a bill with a standard `upi://pay` link and QR code. Payment is marked by the owner (a payment-gateway webhook replaces this in production).

Prices, matches and totals are always computed in code. The AI never decides a price.

## Project structure

```
server/
  index.js            Express API and static files
  nlp/                normalisation, lexicon (Kannada/Hindi/English/Tamil/Marathi), parser
  search/             OpenSearch engine, local engine, runtime switch-over
  core/               conversation engine, pack planner, replies, UPI, JSON store
  ai/gemini.js        optional Gemini extraction and transcription
  data/seed-catalogue.json   sample kirana catalogue (23 products)
public/               UI (no build step): index.html, styles.css, app.js, voice.js
test/                 unit and conversation tests (node --test)
scripts/e2e.mjs       end-to-end check against a running server
```

## Tests

```bash
npm test                                     # 42 unit and conversation tests
docker compose up --build -d
node scripts/e2e.mjs --expect-opensearch     # 17 end-to-end checks over HTTP
```

## Configuration

All optional. See `.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | empty | Enables Gemini item extraction and audio transcription. Without it the UI shows "Hinglish rules". |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model name |
| `OPENSEARCH_URL` | set by compose | OpenSearch endpoint. Empty means built-in search only. |
| `DATA_DIR` | `/app/data` in Docker | Where orders and catalogue are saved as JSON. Empty keeps them in memory. |
| `SHOP_UPI_ID` | `demo.kirana@example` | UPI ID customer payments go to. The demo ID is rejected by every UPI app on purpose, so test payments can't reach anyone. Can also be set in the app: Catalogue → Shop details. |
| `SHOP_NAME` | Sharma Kirana Store | Shop name shown on bills and in the payer's UPI app |
| `PORT` | `3000` | HTTP port |

## Dependencies and what happens if they fail

| Dependency | Used for | If it gets costly or stops working |
|---|---|---|
| Browser speech recognition (Chrome/Edge/Safari) | Live voice input, free | Gemini audio transcription (with a key), typing, or Wispr Flow dictation |
| OpenSearch (open source, self-hosted) | Product search at scale | Automatic in-process fallback with the same scoring; status chip shows it |
| Gemini API (optional) | Messier speech, audio transcription | Built-in Hinglish parser; app never needs it to run |
| UPI deep links | Payment, no gateway fee | Standard NPCI format, works with any UPI app |

## Limits of this prototype

- One shop and one demo customer; WhatsApp is simulated inside the app (the production design uses the WhatsApp Business Cloud API).
- Payments are confirmed by the owner, not by a gateway webhook.
- Speech accuracy depends on the browser's recognizer; Hindi-English mixing works best with the "Hinglish" (`en-IN`) setting.

MIT licence.
