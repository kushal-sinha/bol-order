# Bol Order

**Voice orders for India's kirana stores.** A customer speaks their grocery order in Kannada, Hindi, Hinglish or their own language. Bol Order matches every item to the shop's own catalogue, turns "8 kilo" into real packs, and drafts a bill. The owner approves or corrects it by voice, and the customer gets the bill with a UPI payment link.

**Live app (with Gemini Live):** https://bol-order-scaler-842489322767.asia-south1.run.app · **Demo video (2:44, Round 2):** https://youtu.be/Xv8YFmN-d6Q

Built for *India Runs on Voice* (Scaler × Wispr Flow), theme **Livelihoods and small business**. **Selected for the finale.** The demo shop is **Sharma Kirana Store, Jayanagar, Bengaluru**, so customers can order in Kannada as well as Hindi, Hinglish and English.

```
Customer: "Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do"
Bol Order: Fortune Sunflower Oil 5 L ×1 + 1 L ×3 ₹1,205   (8 kilo ko 8 litre maana)
           Aashirvaad Atta 5 kg ×2                 ₹520     ("2 packet" = 5 kg maana)
           Ande ×6                                 ₹42
           Total ₹1,767. Dukaan ke confirm karne ka intezaar karein.
Owner:     "ande 12 kar do"  ->  Confirm  ->  customer gets "Pay ₹1,809 via UPI"
```

## New for the finale: talk to the shop

Tap **Talk live** in the customer chat and just talk, like phoning the shop. The shop answers by voice, you can **interrupt** it mid-sentence, it builds the order from the shop's catalogue, and anything that needs the owner (credit, discounts, complaints) is **handed to the shopkeeper**. Every reply shows its **response time**.

| How you run it | What Talk live uses |
|---|---|
| The live app above (Cloud Run + Vertex AI), or a Gemini key (`GEMINI_API_KEY` in `.env`) | **Gemini Live API**, native audio: Gemini's own voice, real-time turn-taking and interruptions, and tool calls into the order engine (`update_order`, `look_up_product`, `finish_order`, `hand_off_to_shopkeeper`) |
| No keys at all (plain `docker compose up`) | **Hands-free mode**: the browser listens continuously and answers with its own voice; talking over it interrupts it. Same order engine, same owner approval |

Either way the agent **cannot send a bill**: the owner approves every order first.

Also new:
- **Live UPI payment links with webhook confirmation.** Confirming a bill creates a payment link (Razorpay Payment Links when `RAZORPAY_*` keys are set, otherwise a built-in test gateway). The gateway's HMAC-signed webhook marks the order paid automatically; forged or repeated webhooks are rejected.
- **Accuracy report** at `/eval.html`: noisy, rapid, code-switched orders scored against a 90% auto-match target.
- **Visible latency** on every reply, in the chat header.

## Run it

```bash
docker compose up --build
```

Open **http://localhost:3000**. No API keys and no `.env` file are needed.

See **[requirements.md](requirements.md)** for memory, disk, browser and microphone requirements (short version: about 1.5 GB of free RAM, Chrome or Edge for voice; in Firefox, type or tap a sample).

- The app starts in a few seconds. OpenSearch takes about 30–60 seconds to boot; until then the app uses its built-in search (same scoring), and the status chip at the top switches to **Search: OpenSearch** when it is ready.
- Voice input uses the browser's speech recognition: use **Chrome or Edge** (Safari also works). Allow the microphone when asked. You can also type, dictate with **Wispr Flow**, or tap a sample under the chat.

Without Docker (Node 20+): `npm install && npm start`. It uses the built-in search unless `OPENSEARCH_URL` points to a running OpenSearch.

**With Gemini Live:**

```bash
echo "GEMINI_API_KEY=your-key-from-aistudio.google.com" > .env
docker compose up --build
```

Or on a laptop with the Google Cloud CLI logged in (uses Vertex AI, no key file):

```bash
GEMINI_VERTEX=true GEMINI_USE_GCLOUD=true npm start
```

The status chips at the top show what is active, and the Talk live panel says **Gemini Live** or **hands-free**.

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
6. **Owner approval and payment** (set the shop's real UPI ID first; until then bills use a demo ID that no UPI app accepts): the owner edits by voice, confirms, and the customer gets a bill with a standard `upi://pay` link and QR code. The payment page (test gateway or Razorpay) calls `/api/payments/webhook`; the HMAC-SHA256 signature is verified in constant time, duplicates are ignored, the amount is checked, and the order turns **Paid** by itself with an event log the owner can see.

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
