# Bol Order · demo video script (about 2:45, hard limit 3:00)

## Before you record
1. Start the app: `docker compose up --build`. Wait until the top bar shows **Search · OpenSearch**.
2. Open **Chrome** at http://localhost:3000 and click **Reset demo**.
3. Click the mic once and **allow the microphone**, then click it again to stop.
4. Language: **Hinglish**. Untick **Speak replies** (it would talk over you).
5. Window about 1440 × 900, zoom 100%. Close other tabs, turn on Do Not Disturb.
6. Record screen and your voice together (QuickTime: File → New Screen Recording → Options → your mic).
7. UPI: bills use the demo ID `demo.kirana@example`, which every UPI app rejects. That's safe to show.
8. Do one practice run, then **Reset demo** before the real take.

**Mic:** press and hold while you speak, release when done.
**Bold quotes** = say it into the app. *Indented quotes* = say it to the camera.

---

## The script

### 1 · Intro and problem (0:00–0:18)
*Screen: the app, empty chat. After clicking Record, stay silent for 2 seconds (trim it later).*

> "Hi, I'm Kushal, and this is Bol Order: voice ordering for your neighbourhood kirana store."

> "Kirana stores in Bengaluru and across India already get orders as WhatsApp voice notes. The owner handles every one by hand: listen, write, find prices, add up, reply. Bol Order makes that voice note do the work."

### 2 · Meet the two sides (0:15–0:25)
*Point at the left, then the right.*

> "On the left is the customer's chat with Sharma Kirana Store in Bengaluru. On the right is the shop owner. The customer just speaks, the way they already do."

### 3 · The main order (0:25–0:55)
*Hold the customer mic and say:*

**"Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do"**

*Cart appears: **₹1,767**.*

> "It understood Hinglish, matched every item to this shop's own catalogue, and turned 8 kilo of oil into real packs: one 5 litre and three 1 litre. Every assumption is shown in yellow, not hidden."

### 4 · Replies by voice (0:55–1:05)
*Tick **Speak replies**, let it read the cart, then untick it.*

> "It also replies by voice."

### 5 · Out of stock (1:05–1:20)
*Hold the mic:*

**"Aur ek Maggi bhi"**

> "Maggi is out of stock, so instead of failing it offers a substitute."

*Tap **Haan**. Total **₹1,782**.*

### 6 · One item said twice (1:20–1:40)
*Hold the mic:*

**"Tel, sarson ka tel bhi"**

> "If I say the general word and then the specific one, it knows that's one item, mustard oil, not two oils."

*Total **₹1,957**.*

### 7 · Owner approves by voice (1:40–2:10)
*Click the **Shop owner** side. Hold the owner mic (on the order):*

**"Ande 12 kar do"**

> "The owner sees exactly what was heard and every flag, and can fix things by voice. Eggs went from 6 to 12."

*Click **Confirm and send bill**. Total **₹1,999**.*

### 8 · UPI bill (2:10–2:25)
*Show the customer chat: bill, Pay button, QR.*

> "The customer gets an itemised bill with a UPI payment link and QR code. Any UPI app works, with no gateway fee."

*Click **Mark as paid** on the owner side.*

### 9 · How matching works (2:25–2:40)
*Owner → **Catalogue** tab. In **Search test**, type `son oil`, then `kanda`.*

> "Matching runs on OpenSearch: fuzzy, sound-alike and Hinglish synonym search, the same idea quick-commerce apps use. 'Son oil' still finds sunflower oil. It also understands Kannada, Tamil and Marathi words. If OpenSearch goes down, the app falls back to the same scoring locally."

### 10 · Close (2:40–2:50)
*Point at the status chips at the top.*

> "It runs with one docker compose command and needs no API keys. Bol Order: quick-commerce speed for the neighbourhood kirana, without anyone typing a word."

---

## Totals to expect
₹1,767 → ₹1,782 (Yippee) → ₹1,957 (mustard oil) → **₹1,999** on the final bill.

## If something goes wrong
- **Speech comes out slightly wrong** ("son oil", "atta", "Maggie"): keep going. It still matches, or asks "Kya aapka matlab…?". Say **"haan"** and add "It asks instead of guessing."
- **Mic does nothing:** check the microphone icon in the address bar is allowed, or tap the matching sample chip under the chat.
- **Running long:** cut scene 4 (replies by voice) first, then scene 9 (Catalogue).

## Upload
- YouTube, **Unlisted** or Public. Not Vimeo or Google Drive (rejected).
- Title: `Bol Order: voice orders for kirana stores (India Runs on Voice, Round 2)`
- Description: one line about the idea, plus https://github.com/kushal-sinha/bol-order
- Check the length is **3:00 or less** before you send me the link.
