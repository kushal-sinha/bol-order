# Bol Order · demo video script (target 2:45, hard limit 3:00)

## Before you record
1. `docker compose up --build`, wait until the top bar says **Search · OpenSearch** (about a minute).
2. Open **Chrome** at http://localhost:3000, click **Reset demo**, allow the microphone once (click the mic, then cancel).
3. Language dropdown: **Hinglish**. Turn **Speak replies** off (it talks over your narration); you switch it on once in scene 2.
4. Browser window about 1440 × 900, zoom 100%, close other tabs and notifications (Do Not Disturb).
5. Record the screen and your mic together: QuickTime (File → New Screen Recording, Options → your mic) or OBS.
6. UPI: by default bills use the demo ID `demo.kirana@example`, which every UPI app rejects (safe to show on video). To show a real payment screen instead, enter **your own** UPI ID in Shop owner → Catalogue → Shop details, scan the QR once and check it shows your name.
7. Do one full practice run, then **Reset demo** before the real take.

To use the mic: **press and hold** while you speak, release when done (or tap once to start, tap again to stop).

## Script

| Time | On screen | You say (narration) | You say into the mic |
|---|---|---|---|
| 0:00–0:15 | App, empty chat | "Lakhs of kirana stores already get orders as WhatsApp voice notes, and the owner handles every one by hand: listen, write, price, total, reply. Bol Order makes that voice note do the work." | — |
| 0:15–0:25 | Point at both panes | "On the left is the customer's chat. On the right is the shop owner. The customer just speaks, the way they already do." | — |
| 0:25–0:55 | Hold the customer mic | (after the cart appears) "It understood Hinglish, matched every item to this shop's own catalogue, and turned 8 kilo of oil into real packs: one 5 litre and three 1 litre. Every assumption is shown, not hidden." | **"Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do"** |
| 0:55–1:05 | Tick **Speak replies**, then untick | "It also replies by voice." | — (let it read the cart) |
| 1:05–1:25 | Customer mic | "Maggi is out of stock, so instead of failing it offers a substitute." Then tap **Haan**. | **"Aur ek Maggi bhi"** |
| 1:25–1:45 | Customer mic | "If I say the general word and then the specific one, it understands that's one item, mustard oil, not two oils." | **"Tel, sarson ka tel bhi"** |
| 1:45–2:15 | Click **Shop owner** side, hold the owner mic | "The owner sees exactly what was heard and every flag. They can fix things by voice." (after it updates) "Eggs went from 6 to 12." Then click **Confirm and send bill**. | **"Ande 12 kar do"** |
| 2:15–2:30 | Back to the customer chat, bill with UPI button and QR | "The customer gets an itemised bill with a UPI link and QR code. Any UPI app works, with no payment gateway fee." Click **Mark as paid** on the owner side. | — |
| 2:30–2:45 | Owner → **Catalogue** tab, type in Search test: `son oil`, then `kanda` | "Matching runs on OpenSearch, with fuzzy, phonetic and Hinglish synonym search, the same idea quick-commerce apps use. 'Son oil' still finds sunflower oil, 'kanda' finds onion. If OpenSearch goes down, the app falls back to the same scoring locally." | — |
| 2:45–2:55 | Top bar status chips | "It runs with one docker compose command and needs no API keys. Bol Order: quick-commerce speed for the neighbourhood kirana, without anyone typing a word." | — |

Total spoken narration is about 230 words, which fits comfortably.

What you should see along the way: first cart **₹1,767** → after Yippee **₹1,782** → after mustard oil **₹1,957** → after "ande 12 kar do" and Confirm, the bill is **₹1,999**.

**Optional Bengaluru touch (adds ~15 s):** after the Maggi scene, switch the language to **ಕನ್ನಡ** and say **"ಎರಡು ಕೆಜಿ ಅಕ್ಕಿ ಮತ್ತು ಒಂದು ಲೀಟರ್ ಹಾಲು ಕೊಡಿ"** (two kilo rice and one litre milk), or in Hinglish mode **"Anna 2 kilo akki mattu ondu dozen motte kodi"**, and say "It works in Kannada too." This changes the totals in the table above. If you're short on time, drop the Catalogue scene instead.

## If something goes wrong while recording
- **Speech comes out slightly wrong** ("son oil", "atta", "anday", "Maggie"): keep going. The app either still matches it or asks "Kya aapka matlab…?". Say **"haan"** or tap **Haan**, and say "It asks instead of guessing." That makes the demo stronger.
- **Mic does nothing**: check the address bar's microphone icon is allowed, or click a sample chip under the chat (they send the same text as if spoken), and say "I'll use a sample here".
- **You run long**: drop the Catalogue scene (2:30–2:45) first, then the "replies by voice" scene.

## Upload
- YouTube, visibility **Unlisted** (or Public). **Not** Vimeo or Google Drive (rejected).
- Title: `Bol Order: voice orders for kirana stores (India Runs on Voice, Round 2)`
- Description: one line about the idea, plus the GitHub link.
- Check the length shows **3:00 or less** before you paste the link into the form.
