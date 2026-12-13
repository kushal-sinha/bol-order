// Live talk mode: a real-time, voice-to-voice conversation with the shop, powered by the
// Gemini Live API on Vertex AI (native audio). The browser streams 16 kHz microphone audio
// to /api/live; this server relays it to Gemini Live and streams Gemini's spoken reply back.
//
// Gemini Live is the conversational layer only. Whenever the customer orders, changes the
// order or asks about a product, it calls one of the tools below, and the same order engine
// as the rest of the app does the work: catalogue search, pack planning, prices, questions.
// So the agent never invents a product or a price, and the shop owner still approves every
// bill before it is sent (human in the loop).
import { WebSocketServer, WebSocket } from 'ws';
import { Gemini } from './gemini.js';
import { handlePhoneCall } from './phone.js';

// Vertex AI and the Gemini API (API key from Google AI Studio) name the native-audio Live model differently.
const VERTEX_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-live-2.5-flash-native-audio';
const KEY_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-2.5-flash-native-audio-preview-09-2025';
/** True when Gemini Live can be used: Vertex AI credentials or a Gemini API key. */
export const liveAvailable = (ai) => Boolean(ai?.enabled && (ai.vertexReady || ai.apiKey));
const LIVE_LOCATION = process.env.GEMINI_LIVE_LOCATION || 'us-central1';
export const MAX_SESSION_MS = Number(process.env.LIVE_MAX_SESSION_MS) || 4 * 60 * 1000;
export const MAX_SESSIONS = Number(process.env.LIVE_MAX_SESSIONS) || 3;

const packSize = (v) => (v.unit === 'ml' ? (v.size >= 1000 ? `${v.size / 1000} L` : `${v.size} ml`) : v.unit === 'g' ? (v.size >= 1000 ? `${v.size / 1000} kg` : `${v.size} g`) : `${v.size} ${v.unit}`);
const rupees = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const SYSTEM = (shop) => `You are the voice assistant of ${shop}, a neighbourhood kirana (grocery) shop in Jayanagar, Bengaluru.
Customers talk to you to order groceries. They mix Hindi, English, Kannada and Tamil in one sentence and may be in a noisy street.
How to behave:
- Reply in the customer's own language and style (Hinglish by default). Keep every reply short: one or two sentences, like a friendly shopkeeper.
- Whenever the customer names items to buy, changes a quantity, removes an item, or answers your question about the order, call update_order with their exact words and the items you heard. Never list items or prices from memory: use what the tool returns.
- To answer a price or availability question without ordering, call look_up_product.
- After update_order, say back what was added and the total in a few words. If the tool returns a question (brand choice, unsure match, out of stock substitute), ask it.
- You cannot send the bill or take payment. When the customer is done ("bas", "itna hi", "that's all"), call finish_order, then tell them the shopkeeper will confirm and send the bill with a UPI payment link.
- For anything that needs the owner's judgement (credit/udhaar, discounts, complaints, refunds, delivery time promises), call hand_off_to_shopkeeper and tell the customer Sharma ji will reply.
- If the customer wants to cook a dish ("mujhe paneer butter masala banana hai", "aaj dal tadka banana hai, 6 log"), call suggest_recipe_items with the dish and number of people. Then tell them the items and the approximate total in their own language, mention anything the shop does not sell, and ask whether to place the order. Only if they agree, call order_recipe_items. Never add recipe items without their yes.
- If you could not hear clearly, ask them to repeat instead of guessing.`;

const TOOLS = [{
  functionDeclarations: [
    {
      name: 'update_order',
      description: 'Add items to the customer\'s order, change a quantity, remove an item, or answer a pending question about the order (like "haan" or a brand name). Uses the shop\'s own catalogue and prices.',
      parameters: {
        type: 'OBJECT',
        properties: {
          customer_words: { type: 'STRING', description: 'What the customer said about the order, in their own words, in Latin script (e.g. "do kilo chawal aur ek darjan ande", "ande 12 kar do", "oil nahi chahiye", "haan").' },
          items: {
            type: 'ARRAY',
            description: 'Items and quantities you heard. Empty for a removal or a yes/no answer.',
            items: {
              type: 'OBJECT',
              properties: {
                item: { type: 'STRING', description: 'Product words as the customer said them, in Latin script (e.g. "sun oil", "aata", "ande").' },
                quantity: { type: 'NUMBER', description: 'Number said, if any.' },
                unit: { type: 'STRING', description: 'kg, g, l, ml, pack, pc or dozen, if said.' },
              },
              required: ['item'],
            },
          },
        },
        required: ['customer_words'],
      },
    },
    {
      name: 'look_up_product',
      description: 'Check whether the shop sells a product, its pack sizes, prices and stock, without adding it to the order.',
      parameters: { type: 'OBJECT', properties: { query: { type: 'STRING', description: 'Product words, e.g. "Fortune oil", "doodh".' } }, required: ['query'] },
    },
    {
      name: 'suggest_recipe_items',
      description: 'The customer wants to cook a dish. Works out the groceries it needs and matches them to this shop\'s catalogue and prices. Does NOT order anything; returns the list to read out and confirm.',
      parameters: { type: 'OBJECT', properties: { dish: { type: 'STRING', description: 'The dish, e.g. "paneer butter masala", "dal tadka".' }, servings: { type: 'NUMBER', description: 'Number of people, if said.' } }, required: ['dish'] },
    },
    {
      name: 'order_recipe_items',
      description: 'The customer said yes to the suggested recipe items: add them all to the order.',
      parameters: { type: 'OBJECT', properties: {} },
    },
    {
      name: 'finish_order',
      description: 'The customer has finished ordering. Sends the draft to the shopkeeper for approval. Returns the final summary.',
      parameters: { type: 'OBJECT', properties: {} },
    },
    {
      name: 'hand_off_to_shopkeeper',
      description: 'Pass the conversation to the shop owner for something that needs a human decision: credit (udhaar), discount, complaint, refund, delivery promise.',
      parameters: { type: 'OBJECT', properties: { reason: { type: 'STRING', description: 'Short summary of what the customer wants.' } }, required: ['reason'] },
    },
  ],
}];

/** The order as plain text for Gemini to speak from. */
function describeOrder(engine, order) {
  if (!order) return 'No open order yet.';
  const lines = order.lines.map((l) => {
    const flags = (l.flags || []).map((f) => f.customer).filter(Boolean);
    return `${l.name}: ${l.describe} = ${rupees(l.total ?? 0)}${flags.length ? ` (note: ${flags.join('; ')})` : ''}`;
  });
  const q = order.pending?.[0];
  let question = '';
  if (q?.type === 'confirm') question = `Ask: did they mean ${q.name}?`;
  if (q?.type === 'choose') question = `Ask which brand: ${q.options.map((id) => engine.product(id)?.name).filter(Boolean).join(' or ')}.`;
  if (q?.type === 'alt') question = `That item is out of stock. Ask if ${q.name} is fine instead.`;
  const issues = (order.issues || []).slice(-3).map((i) => i.text);
  return [
    `Order ${order.code} (${order.status === 'draft' ? 'draft, waiting for the shopkeeper' : order.status}).`,
    lines.length ? `Items:\n${lines.join('\n')}` : 'No items yet.',
    `Total: ${rupees(order.total || 0)}.`,
    issues.length ? `Problems: ${issues.join('; ')}.` : '',
    question,
  ].filter(Boolean).join('\n');
}

export class LiveTools {
  constructor({ engine, search, store }) {
    this.engine = engine; this.search = search; this.store = store;
  }

  /** Orders taken on a phone call carry the caller's number, so the bill can go by SMS. */
  tagCaller(order) {
    if (!order || !this.caller) return;
    order.channel = 'phone';
    const digits = String(this.caller.phone || '').replace(/\D/g, '');
    order.customer = { ...order.customer, name: 'Phone caller', area: digits ? `+${digits.slice(0, -4).replace(/./g, '•')}${digits.slice(-4)}` : 'phone call', phone: this.caller.phone || null };
    this.store.save();
  }

  async call(name, args = {}) {
    const { engine } = this;
    if (name === 'update_order') {
      const words = String(args.customer_words || '').trim();
      if (!words) return { result: 'Nothing heard. Ask the customer to repeat.' };
      const segs = Array.isArray(args.items) && args.items.length ? Gemini.toSegments(args.items) : null;
      await engine.customerSays(words, { source: 'voice', segs, by: 'gemini-live' });
      const order = engine.openOrder() || engine.state.orders[0];
      this.tagCaller(order);
      return { result: describeOrder(engine, order) };
    }
    if (name === 'look_up_product') {
      const { hits } = await this.search.search(String(args.query || ''), { limit: 3 });
      const good = hits.filter((h) => h.score >= 0.6);
      if (!good.length) return { result: `The shop does not sell "${args.query}".` };
      return {
        result: good.map((h) => `${h.product.name}: ${h.product.variants.map((v) => `${packSize(v)} ${rupees(v.price)}${v.inStock === false ? ' (out of stock)' : ''}`).join(', ')}`).join('\n'),
      };
    }
    if (name === 'suggest_recipe_items') {
      const r = await engine.suggestRecipe('', { dish: String(args.dish || ''), servings: Number(args.servings) || null });
      if (!r) return { result: `Could not work out the groceries for "${args.dish}". Ask the customer to name the items they need.` };
      return { result: `For ${r.dish}${r.servings ? ` (${r.servings} people)` : ''} the shop has:\n${r.items.map((x) => `${x.name}: ${x.describe} = ${rupees(x.total)}`).join('\n')}\nApprox total ${rupees(r.total)}.${r.missing.length ? `\nNot sold here: ${r.missing.join(', ')}.` : ''}\nNothing is ordered yet. Read this out briefly in the customer's language and ask if you should place the order.` };
    }
    if (name === 'order_recipe_items') {
      if (!engine.state.pendingRecipe) return { result: 'There is no suggested list waiting. Ask what they want to cook or order.' };
      await engine.customerSays('Haan, order karo', { source: 'voice' });
      this.tagCaller(engine.openOrder() || engine.state.orders[0]);
      return { result: `${describeOrder(engine, engine.openOrder() || engine.state.orders[0])}\nThe items are now in the draft order. It is NOT confirmed yet: the shopkeeper checks it and then sends the bill with a UPI link. Say that, briefly.` };
    }
    if (name === 'finish_order') {
      const order = engine.openOrder();
      if (!order || !order.lines.length) return { result: 'There is no order to send yet.' };
      engine.post({ from: 'shop', kind: 'info', text: 'Order Sharma ji ko bhej diya. Woh confirm karke bill aur UPI link bhejenge.' });
      order.sentForApproval = true;
      this.store.save();
      return { result: `${describeOrder(engine, order)}\nSent to the shopkeeper for approval. Tell the customer the bill and UPI link will come once the shopkeeper confirms.` };
    }
    if (name === 'hand_off_to_shopkeeper') {
      const reason = String(args.reason || 'Customer wants to talk to the shopkeeper');
      engine.state.inbox.push({ id: engine.nextId('i'), at: engine.now().toISOString(), text: `Live call hand-off: ${reason}` });
      engine.post({ from: 'shop', kind: 'info', text: 'Yeh baat Sharma ji khud dekhenge. Unko bata diya hai.' });
      this.store.save();
      return { result: 'The shopkeeper has been told and will reply. Tell the customer that politely.' };
    }
    return { result: `Unknown tool ${name}` };
  }
}

/**
 * Opens one Gemini Live session and runs the order tools when Gemini calls them.
 * Used by the browser's Talk live (/api/live) and by phone calls (/api/phone/*).
 * `on` receives: ready, audio(base64 PCM 24 kHz), interrupted, heard, said, turnComplete, tool, state, error, ended.
 */
export function openGeminiLive({ ai, store, tools, instruction = '' }, on) {
  const vertex = Boolean(ai.vertexReady);
  const LIVE_MODEL = vertex ? VERTEX_LIVE_MODEL : KEY_LIVE_MODEL;
  const where = vertex ? LIVE_LOCATION : 'Gemini API';
  const started = Date.now();
  let upstream;
  let closed = false;
  const session = {
    sendAudio16k(base64) { if (upstream?.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ realtimeInput: { audio: { data: base64, mimeType: 'audio/pcm;rate=16000' } } })); },
    sendText(text) { if (upstream?.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ realtimeInput: { text: String(text).slice(0, 500) } })); },
    audioEnd() { if (upstream?.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } })); },
    close() { closed = true; try { upstream?.close(); } catch {} },
  };
  (async () => {
    try {
      if (vertex) {
        const token = await ai.accessToken();
        upstream = new WebSocket(`wss://${LIVE_LOCATION}-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent`, { headers: { Authorization: `Bearer ${token}` } });
      } else {
        upstream = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(ai.apiKey)}`);
      }
    } catch (e) { on.error?.(`Could not start Gemini Live: ${e.message}`); on.ended?.(); return; }
    if (closed) { try { upstream.close(); } catch {} return; }
    upstream.on('open', () => {
      upstream.send(JSON.stringify({
        setup: {
          model: vertex ? `projects/${ai.project}/locations/${LIVE_LOCATION}/publishers/google/models/${LIVE_MODEL}` : `models/${LIVE_MODEL}`,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env.GEMINI_LIVE_VOICE || 'Puck' } } },
          },
          systemInstruction: { parts: [{ text: SYSTEM(store.state.shop?.name || 'Sharma Kirana Store') + instruction }] },
          tools: TOOLS,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          // Reply soon after the customer stops; customers on a busy street pause briefly.
          realtimeInputConfig: {
            automaticActivityDetection: { endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH', silenceDurationMs: Number(process.env.LIVE_SILENCE_MS) || 500, prefixPaddingMs: 200 },
          },
        },
      }));
    });
    upstream.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.setupComplete) return on.ready?.({ model: LIVE_MODEL, location: where });
      const sc = msg.serverContent;
      if (sc) {
        if (sc.interrupted) on.interrupted?.();
        if (sc.inputTranscription?.text) on.heard?.(sc.inputTranscription.text);
        if (sc.outputTranscription?.text) on.said?.(sc.outputTranscription.text);
        for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) on.audio?.(p.inlineData.data, p.inlineData.mimeType);
        if (sc.turnComplete) on.turnComplete?.();
      }
      if (msg.toolCall?.functionCalls?.length) {
        const responses = [];
        for (const fc of msg.toolCall.functionCalls) {
          const t0 = Date.now();
          let response;
          try { response = await tools.call(fc.name, fc.args || {}); } catch (e) { response = { result: `Error: ${e.message}` }; }
          on.tool?.({ name: fc.name, args: fc.args || {}, ms: Date.now() - t0 });
          responses.push({ id: fc.id, name: fc.name, response });
        }
        if (upstream.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
        on.state?.();
      }
      if (msg.goAway) { on.error?.('Gemini Live asked to end the session.'); session.close(); }
    });
    upstream.on('close', (code, reason) => {
      if (Date.now() - started < 3000 && code !== 1000) on.error?.(`Gemini Live closed: ${reason.toString().slice(0, 160) || code}`);
      on.ended?.();
    });
    upstream.on('error', (e) => { on.error?.(`Gemini Live error: ${e.message}`); });
  })();
  return session;
}

/** Attach the /api/live WebSocket endpoint (browser) and the phone-call endpoints to the HTTP server. */
export function attachLive(server, { ai, engine, search, store }) {
  const wss = new WebSocketServer({ noServer: true });
  const tools = new LiveTools({ engine, search, store });
  const sessions = { active: 0 };

  server.on('upgrade', (req, socket, head) => {
    if (req.url?.startsWith('/api/phone/')) return wss.handleUpgrade(req, socket, head, (ws) => handlePhoneCall(ws, req, { ai, engine, store, tools, sessions }));
    if (!req.url?.startsWith('/api/live')) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (client) => handleBrowser(client));
  });

  function handleBrowser(client) {
    const send = (m) => { if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(m)); };
    if (!liveAvailable(ai)) { send({ type: 'error', message: 'Gemini Live needs GEMINI_API_KEY (or Vertex AI). Without a key, Talk live uses the browser\'s hands-free mode.' }); return client.close(); }
    if (sessions.active >= MAX_SESSIONS) { send({ type: 'error', message: 'Too many live calls right now. Try again in a minute.' }); return client.close(); }
    sessions.active += 1;
    let live;
    const end = (why) => { if (why) send({ type: 'ended', reason: why }); live?.close(); try { client.close(); } catch {} };
    const timer = setTimeout(() => end('Live calls are limited to a few minutes in this demo.'), MAX_SESSION_MS);
    client.on('close', () => { clearTimeout(timer); sessions.active -= 1; live?.close(); });
    live = openGeminiLive({ ai, store, tools }, {
      ready: (r) => send({ type: 'ready', ...r }),
      audio: (data, mimeType) => send({ type: 'audio', data, mimeType }),
      interrupted: () => send({ type: 'interrupted' }),
      heard: (text) => send({ type: 'heard', text }),
      said: (text) => send({ type: 'said', text }),
      turnComplete: () => send({ type: 'turnComplete' }),
      tool: (t) => send({ type: 'tool', ...t }),
      state: () => send({ type: 'state' }),
      error: (message) => send({ type: 'error', message }),
      ended: () => end(),
    });
    client.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.type === 'audio' && m.data) live.sendAudio16k(m.data);
      if (m.type === 'audioEnd') live.audioEnd();
      if (m.type === 'text' && m.text) live.sendText(m.text);
    });
  }
  return wss;
}
