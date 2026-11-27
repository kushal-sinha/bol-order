# Requirements

What you need to run Bol Order, and what happens if something is missing.

## To run it

| Need | Details |
|---|---|
| **Docker** with Docker Compose | Docker Desktop (Mac or Windows) or Docker Engine with the Compose plugin (Linux). Start with `docker compose up --build`. |
| **Memory (RAM)** | About **1.5 GB free**. OpenSearch uses about **1 GB** while running; the app itself uses about 30 MB. |
| **Disk and download** | About **2.3 GB**: the OpenSearch image is about 2 GB, the app image about 250 MB. The first start downloads the OpenSearch image, which can take a few minutes on a slow connection. |
| **Startup time** | The app is ready a few seconds after the build finishes. **OpenSearch takes about 30–60 seconds to boot.** You don't need to wait: the app works straight away with its built-in search (status chip: **Search · Local**) and switches to **Search · OpenSearch** by itself once it's ready. The very first run also downloads and builds the images, which adds a few minutes. |
| **Port** | **3000** must be free. Open http://localhost:3000. |
| **API keys** | **None.** No `.env` file is needed. Gemini is optional (see `.env.example`). |

### If OpenSearch can't start
The app does **not** depend on OpenSearch to work. If the machine is short of memory, the image can't be downloaded, or OpenSearch is still booting (it takes 30–60 seconds), the app uses its **built-in search with the same scoring**. The status chip at the top shows **Search · Local** instead of **Search · OpenSearch**. Ordering, matching, owner edits and UPI bills all keep working, and the app switches to OpenSearch by itself once it becomes available.

## To use voice

| Browser | Voice input | What to do |
|---|---|---|
| **Chrome** (desktop or Android) | ✅ Works | Recommended. Allow the microphone when asked. |
| **Edge** | ✅ Works | Allow the microphone when asked. |
| **Safari** (Mac or iPhone) | ✅ Usually works | Allow the microphone; Siri/dictation may need to be enabled in system settings. |
| **Firefox** | ❌ No speech recognition | **Type** the order in the chat box, or **tap a sample** under the chat (it sends the same text as if spoken). Everything else works the same. |

Notes:
- **Microphone access only works on `localhost` or `https://`.** Running it locally at http://localhost:3000 is fine. A hosted copy must use HTTPS.
- **Internet is needed for voice input.** Chrome and Edge send the audio to their own speech service to turn it into text. No key or account is needed. Everything after the text (understanding, search, billing) runs locally.
- **Replies read aloud** use voices already installed on the device and work offline. They can be turned off with "Speak replies".
- **Language:** pick **Hinglish** for mixed Hindi-English; **ಕನ್ನಡ**, **हिंदी**, **मराठी** and **தமிழ்** are also available.
- **Typing works everywhere**, including dictation tools like Wispr Flow.

## Optional
- **Gemini API key** (`GEMINI_API_KEY`): better understanding of messy speech, and recorded-audio transcription for browsers without speech recognition (such as Firefox). Without it, the built-in Hinglish parser is used.
- **Shop UPI ID** (`SHOP_UPI_ID`, or Shop owner → Catalogue → Shop details): where customer payments go. Without it, bills use the demo ID `demo.kirana@example`, which every UPI app rejects, so no test payment can reach anyone.

## Without Docker
Node.js 20 or newer: `npm install && npm start`. This uses the built-in search unless `OPENSEARCH_URL` points to a running OpenSearch.
