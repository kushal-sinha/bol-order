// The Bol Order conversation engine.
// Customer speech -> segments -> catalogue search -> pack plan -> draft cart,
// with clarifying questions instead of guesses, and owner approval by voice.
import { parseOrder, parseCatalogue, detectIntent, stripCommandWords, quantityMode } from '../nlp/parse.js';
import { phraseSimilarity, cleanText, tokenize, canon } from '../nlp/normalize.js';
import { productSimilarity } from '../search/local.js';
import { planLine, formatAmount } from './units.js';
import { say, rupees } from './replies.js';
import { detectRecipeRequest, readServings, builtinIngredients } from './recipes.js';
import { deductForOrder } from './inventory.js';
import { buildUpiPayment, isValidUpiId, isDemoUpiId } from './upi.js';

export const THRESHOLDS = { accept: 0.82, confirm: 0.6, lineMatch: 0.7 };
const flag = (code, customer, owner) => ({ code, customer, owner });
const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * People often name the general thing, then the specific one: "tel, sarson ka tel"
 * or "oil, Saffola wala". That is one item said twice, not two items. When a general
 * mention and a more specific mention land in the same category, keep only the
 * specific one (carrying over the quantity if only the general one had it).
 * Two mentions that both carry a quantity ("2 litre tel aur 1 litre sarson ka tel")
 * are treated as two real items and left alone.
 */
/** Customer-facing list of what the owner changed: "Badla: Eggs 6 pcs → 12 pcs". */
export function describeChanges(before, afterLines) {
  const after = afterLines.map((l) => ({ productId: l.productId, name: l.name, describe: l.describe }));
  const changes = [];
  for (const b of before) {
    const a = after.find((x) => x.productId === b.productId);
    if (!a) changes.push(`Hataya: ${b.name}`);
    else if (a.describe !== b.describe) changes.push(`Badla: ${b.name} ${b.describe} → ${a.describe}`);
  }
  for (const a of after) {
    if (!before.some((b) => b.productId === a.productId)) changes.push(`Joda: ${a.name} ${a.describe}`);
  }
  return changes;
}

export function mergeGenericMentions(results) {
  const words = (r) => new Set(tokenize(r.seg.item).filter((t) => t !== ',').map(canon));
  const isHit = (r) => (r.status === 'ok' || r.status === 'confirm') && r.product;
  const categoriesOf = (r) => (r.product ? [r.product.category] : (r.options || []).map((p) => p.category));
  const dropped = new Set();

  for (const general of results) {
    if (dropped.has(general) || !(isHit(general) || general.status === 'choose')) continue;
    const gWords = words(general);
    const pickedByDefault = general.status === 'choose' || (general.flags || []).some((f) => f.code === 'default_brand');
    for (const specific of results) {
      if (specific === general || dropped.has(specific) || !isHit(specific)) continue;
      if (!categoriesOf(general).includes(specific.product.category)) continue;
      if (general.seg.qty != null && specific.seg.qty != null) continue; // two real items
      const sWords = words(specific);
      const contained = [...gWords].every((w) => sWords.has(w)) && sWords.size > gWords.size;
      if (!contained && !pickedByDefault) continue;
      if (specific.seg.qty == null && general.seg.qty != null) {
        specific.seg = { ...specific.seg, qty: general.seg.qty, unit: general.seg.unit, qtyExplicit: true };
      }
      specific.flags = [...(specific.flags || []), flag('merged_mention', `"${general.seg.item}" aur "${specific.seg.item}" ek hi item maana`, `Merged "${general.seg.item}" into "${specific.seg.item}" (same item said twice)`)];
      dropped.add(general);
      break;
    }
  }
  return results.filter((r) => !dropped.has(r));
}

export class BolEngine {
  constructor({ store, search, ai = null, payments = null, now = () => new Date() }) {
    this.store = store;
    this.search = search;
    this.ai = ai;
    this.payments = payments;
    this.now = now;
    this.unclearCount = 0;
  }

  get state() { return this.store.state; }
  product(id) { return this.state.products.find((p) => p.id === id); }
  order(id) { return this.state.orders.find((o) => o.id === id); }
  openOrder() { return this.state.orders.find((o) => o.status === 'draft'); }
  nextId(prefix) { this.state.seq = (this.state.seq || 100) + 1; return `${prefix}${this.state.seq}`; }

  post(msg) {
    const m = { id: this.nextId('m'), at: this.now().toISOString(), ...msg };
    this.state.thread.push(m);
    return m;
  }

  // ---------- search and line building ----------

  async resolve(seg) {
    const { engine, hits } = await this.search.search(seg.item, { limit: 6 });
    const best = hits[0];
    const debug = { engine, query: seg.item, top: hits.slice(0, 3).map((h) => ({ id: h.product.id, score: Math.round(h.score * 100) / 100 })) };
    if (!best || best.score < THRESHOLDS.confirm) return this.resolvePartial(seg, debug);

    let chosen = best;
    const flags = [];
    const close = hits.filter((h) => h.score >= best.score - 0.06);
    if (close.length > 1 && best.score >= THRESHOLDS.accept) {
      const categories = new Set(close.map((h) => h.product.category));
      const def = close.find((h) => h.product.default);
      if (categories.size === 1 && def) {
        chosen = def;
        flags.push(flag('default_brand', `${def.product.brand} bheja (dukaan ka default)`, `Several brands matched; used shop default ${def.product.name}`));
      } else {
        return { status: 'choose', seg, options: close.slice(0, 4).map((h) => h.product), debug };
      }
    }
    const p = chosen.product;
    if (!p.variants.some((v) => v.inStock !== false)) {
      return { status: 'out_of_stock', seg, product: p, alt: this.alternative(p), debug };
    }
    return { status: chosen.score >= THRESHOLDS.accept ? 'ok' : 'confirm', seg, product: p, score: chosen.score, flags, debug };
  }

  /**
   * Safety net when a phrase is not found: speech-to-text often adds a stray word
   * ("chhah ande", where "chhah" is an unrecognised spelling of six). Drop one word
   * from either end; if the rest matches confidently, ask the customer instead of failing.
   */
  async resolvePartial(seg, debug) {
    const words = cleanText(seg.item).split(' ').filter(Boolean);
    if (words.length < 2) return { status: 'not_found', seg, debug };
    let best = null;
    for (const sub of [words.slice(1).join(' '), words.slice(0, -1).join(' ')]) {
      const { hits } = await this.search.search(sub, { limit: 1 });
      if (hits[0] && hits[0].score >= THRESHOLDS.accept && (!best || hits[0].score > best.hit.score)) best = { hit: hits[0], sub };
    }
    if (!best) return { status: 'not_found', seg, debug };
    const p = best.hit.product;
    if (!p.variants.some((v) => v.inStock !== false)) return { status: 'out_of_stock', seg, product: p, alt: this.alternative(p), debug };
    const flags = [flag('partial_match', `"${seg.item}" mein "${best.sub}" samjha`, `Partly understood: "${seg.item}" → ${p.name} (check the quantity)`)];
    return { status: 'confirm', seg: { ...seg, item: best.sub }, product: p, score: THRESHOLDS.confirm, flags, debug: { ...debug, partial: best.sub } };
  }

  alternative(product) {
    const alts = this.state.products.filter((p) => p.id !== product.id && p.category === product.category && p.variants.some((v) => v.inStock !== false));
    const alt = alts.find((p) => p.default) || alts[0];
    if (!alt) return null;
    const v = alt.variants.find((x) => x.default) || alt.variants[0];
    return { id: alt.id, name: alt.name, price: v.price };
  }

  makeLine(product, seg, { flags = [], status = 'ok', id } = {}) {
    const plan = planLine(product, seg);
    return {
      id: id || this.nextId('l'),
      productId: product.id,
      name: product.name,
      brand: product.brand,
      category: product.category,
      said: seg.item,
      request: { qty: seg.qty ?? null, unit: seg.unit ?? null, item: seg.item },
      ...plan,
      flags: [...flags, ...plan.flags],
      status,
    };
  }

  recompute(order) {
    order.total = order.lines.reduce((s, l) => s + l.total, 0);
    order.updatedAt = this.now().toISOString();
    return order;
  }

  matchLine(order, phrase, min = THRESHOLDS.lineMatch) {
    let best = null;
    for (const line of order.lines) {
      const p = this.product(line.productId);
      const s = Math.max(p ? productSimilarity(phrase, p) : 0, phraseSimilarity(phrase, line.said || ''));
      if (!best || s > best.s) best = { line, s };
    }
    return best && best.s >= min ? best.line : null;
  }

  /**
   * Adds a line on top of what is already in the cart. Used when a substitute or a
   * chosen brand is already there: "Yippee 2 aur Maggi 1" + "haan" means 3 Yippee, not 1.
   */
  addToLine(order, line, note) {
    const existing = order.lines.find((l) => l.productId === line.productId);
    if (!existing) {
      line.flags.unshift(note);
      order.lines.push(line);
      return line;
    }
    const base = existing.baseUnit;
    const combinedSeg = { item: existing.said, qty: existing.amount + line.amount, unit: base === 'pc' ? 'pc' : base, qtyExplicit: true };
    const merged = this.makeLine(this.product(existing.productId), combinedSeg, { id: existing.id });
    merged.said = existing.said;
    merged.request = existing.request;
    merged.flags = [
      { ...note, customer: `${note.customer} (+${line.describe})`, owner: `${note.owner}: ${existing.describe} + ${line.describe} → ${merged.describe}` },
      ...existing.flags.filter((f) => f.code !== 'qty_assumed'),
      ...merged.flags.filter((f) => !existing.flags.some((e) => e.code === f.code)),
    ];
    order.lines[order.lines.indexOf(existing)] = merged;
    return merged;
  }

  /** One rule for every write: add on top when the speaker said "bhi / aur / extra", otherwise set. */
  writeLine(order, line, add) {
    if (add && order.lines.some((l) => l.productId === line.productId)) {
      return this.addToLine(order, line, flag('added_more', 'aur joda', 'Customer added more'));
    }
    return this.upsertLine(order, line);
  }

  /** Adds a line, or replaces the existing line for the same product (a quantity change). */
  upsertLine(order, line) {
    const i = order.lines.findIndex((l) => l.productId === line.productId);
    if (i === -1) { order.lines.push(line); return line; }
    const old = order.lines[i];
    line.id = old.id;
    line.flags.unshift(flag('customer_changed', 'aapne badla', `Customer changed: ${old.describe} → ${line.describe}`));
    order.lines[i] = line;
    order.pending = order.pending.map((q) => (q.lineId === old.id ? { ...q, lineId: line.id } : q));
    return line;
  }

  cartSnapshot(order) {
    return {
      orderId: order.id,
      code: order.code,
      status: order.status,
      total: order.total,
      lines: order.lines.map((l) => ({
        name: l.name, describe: l.describe, total: l.total, status: l.status,
        notes: l.flags.map((f) => f.customer),
      })),
    };
  }

  /**
   * Fixes up segments from fast speech before matching:
   *  - "amul doodh sarso ka tel" (two products, no quantity between) is split in two
   *    when each half matches a different product clearly better than the whole does;
   *  - a stray quantity ("... sarso ka tel, aadha litre") goes to the item before it
   *    that has none.
   */
  async segmentByCatalogue(segs) {
    const out = [];
    for (const seg of segs) {
      if (seg.orphan) { out.push(seg); continue; }
      const words = cleanText(seg.item).split(' ').filter(Boolean);
      if (words.length < 2) { out.push(seg); continue; }
      const whole = (await this.search.search(seg.item, { limit: 1 })).hits[0];
      if (whole && whole.score >= 0.97) { out.push(seg); continue; }
      let best = null;
      for (let i = 1; i < words.length; i++) {
        const left = words.slice(0, i).join(' '), right = words.slice(i).join(' ');
        const [l, r] = await Promise.all([this.search.search(left, { limit: 1 }), this.search.search(right, { limit: 1 })]);
        const lh = l.hits[0], rh = r.hits[0];
        if (!lh || !rh || lh.product.id === rh.product.id) continue;
        if (lh.score < THRESHOLDS.accept || rh.score < THRESHOLDS.accept) continue;
        const total = lh.score + rh.score;
        if (Math.min(lh.score, rh.score) > (whole?.score || 0) + 0.05 && (!best || total > best.total)) best = { left, right, total };
      }
      if (!best) { out.push(seg); continue; }
      const qtyGoesLeft = seg.qtyPos !== 'post';
      const base = { qty: null, unit: null, qtyExplicit: false, qtyPos: null };
      const withQty = { qty: seg.qty, unit: seg.unit, qtyExplicit: seg.qtyExplicit, qtyPos: seg.qtyPos };
      out.push({ ...seg, ...(qtyGoesLeft ? withQty : base), item: best.left, split: true });
      out.push({ ...seg, ...(qtyGoesLeft ? base : withQty), item: best.right, split: true });
    }
    // Place stray quantities on the nearest earlier item without one.
    const placed = [];
    for (const seg of out) {
      if (!seg.orphan) { placed.push(seg); continue; }
      const target = [...placed].reverse().find((x) => x.qty == null);
      if (target) Object.assign(target, { qty: seg.qty, unit: seg.unit, qtyExplicit: true, qtyPos: 'post' });
    }
    return placed;
  }

  async extract(text) {
    if (this.ai?.enabled) {
      try {
        const segs = await this.ai.extract(text, this.vocabulary());
        if (segs?.length) return { segs, by: 'gemini' };
      } catch (e) {
        this.lastAiError = String(e.message || e);
      }
    }
    return { segs: parseOrder(text), by: 'rules' };
  }

  // ---------- customer side ----------

  customerUnclear() {
    this.unclearCount += 1;
    this.post({ from: 'shop', kind: 'info', tone: 'warn', text: this.unclearCount >= 2 ? say.suggestTyping() : say.didNotHear() });
    this.store.save();
  }

  /** Product words customers use for this shop's catalogue (Latin script), for Gemini. */
  vocabulary() {
    const words = new Set();
    for (const p of this.state.products) {
      for (const a of [p.name, ...(p.aliases || [])]) if (!/[\u0900-\u0DFF]/.test(a)) words.add(a.toLowerCase());
    }
    return [...words].slice(0, 300);
  }

  /** A WhatsApp-style voice note: Gemini hears the audio, the engine does the rest. */
  async customerVoiceNote(audio, mimeType) {
    if (!this.ai?.enabled) throw Object.assign(new Error('Gemini is not configured'), { status: 501 });
    const r = await this.ai.voiceNote(audio, mimeType, this.vocabulary());
    if (!r.clear || !r.transcript) { this.customerUnclear(); return { transcript: r.transcript, clear: false }; }
    await this.customerSays(r.transcript, { source: 'voice', segs: r.segs, by: 'gemini-audio' });
    return { transcript: r.transcript, clear: true, items: r.segs };
  }

  async customerSays(text, { source = 'text', segs: givenSegs = null, by: givenByIn = null } = {}) {
    let given = givenSegs;
    let givenBy = givenByIn;
    const t = String(text || '').trim();
    if (!t) return this.customerUnclear();
    this.unclearCount = 0;
    this.post({ from: 'customer', kind: source === 'voice' ? 'voice' : 'text', text: t });

    let order = this.openOrder();

    // A dish suggestion is waiting for "haan" / "nahi".
    if (this.state.pendingRecipe) {
      const pr = this.state.pendingRecipe;
      const ans = detectIntent(t);
      if (ans === 'yes' || /order (kar|karo|kardo|place)|haan|ha ji|yes/i.test(t)) {
        this.state.pendingRecipe = null;
        given = pr.items.map((x) => ({ item: x.name, qty: x.qty, unit: x.unit, qtyExplicit: true }));
        givenBy = 'recipe';
      } else if (ans === 'no') {
        this.state.pendingRecipe = null;
        this.post({ from: 'shop', kind: 'info', text: say.recipeCancelled() });
        return this.finish(order);
      } else this.state.pendingRecipe = null; // moved on to something else
    }

    // "Mujhe paneer butter masala banana hai": suggest the groceries and ask first.
    if (!given?.length && detectRecipeRequest(t)) {
      const suggestion = await this.suggestRecipe(t);
      if (suggestion) return this.finish(order);
    }

    if (order?.pending?.length && (await this.answerPending(order, t))) return this.finish(order);

    const intent = detectIntent(t);
    if (order && intent === 'remove') {
      const line = this.matchLine(order, stripCommandWords(t));
      if (line) {
        order.lines = order.lines.filter((l) => l !== line);
        this.post({ from: 'shop', kind: 'info', text: say.removed(line.name) });
        this.recompute(order);
        this.postCart(order, say.updated());
        return this.finish(order);
      }
    }

    // "nahi nahi, chawal ek kilo hi": the leading "no, no" is a correction marker, not part of the item.
    const forItems = intent === 'items' ? t.replace(/^(\s*(nahi|nahin|nai|no|na)\b[\s,!.]*)+/i, '') || t : t;
    const extracted = given?.length ? { segs: given, by: givenBy || 'gemini' } : await this.extract(forItems);
    const by = extracted.by;
    const segs = await this.segmentByCatalogue(extracted.segs);
    const mode = quantityMode(t);
    const touched = new Set(); // products already written by this message: a second mention adds
    const fresh = [];
    let edited = false;
    for (const seg of segs) {
      // Only a confident match to something already in the cart counts as a change ("ande 12 kar do").
      const line = order && seg.qty != null ? this.matchLine(order, seg.item, THRESHOLDS.accept) : null;
      if (line) {
        this.writeLine(order, this.makeLine(this.product(line.productId), seg), mode === 'add' || touched.has(line.productId));
        touched.add(line.productId);
        edited = true;
      } else fresh.push(seg);
    }

    const resolved = [];
    for (const seg of fresh) resolved.push(await this.resolve(seg));
    const results = mergeGenericMentions(resolved);
    const useful = results.filter((r) => r.status !== 'not_found');

    if (!useful.length && !edited) {
      const looksLikeOrder = fresh.some((s) => s.qtyExplicit);
      if (!looksLikeOrder) {
        this.state.inbox.push({ id: this.nextId('i'), at: this.now().toISOString(), text: t });
        this.post({ from: 'shop', kind: 'info', text: say.forwarded() });
        return this.finish(order);
      }
    }

    if (!order) {
      order = {
        id: this.nextId('o'), code: `#${this.state.seq}`, status: 'draft', createdAt: this.now().toISOString(),
        customer: { ...this.state.customer }, transcripts: [], lines: [], issues: [], pending: [], total: 0, parsedBy: by,
      };
      this.state.orders.unshift(order);
    }
    order.transcripts.push(t);
    order.parsedBy = by;

    const got = [];
    for (const r of results) {
      if (r.status === 'ok' || r.status === 'confirm') {
        const line = this.writeLine(order, this.makeLine(r.product, r.seg, { flags: r.flags, status: r.status }), mode === 'add' || touched.has(r.product.id));
        touched.add(r.product.id);
        if (r.status === 'confirm') {
          if (!line.flags.some((f) => f.code === 'partial_match')) line.flags.unshift(flag('unsure_match', `"${r.seg.item}" se ${r.product.name} samjha`, `Unsure match (${Math.round(r.score * 100)}%): "${r.seg.item}" → ${r.product.name}`));
          order.pending.push({ type: 'confirm', lineId: line.id, name: r.product.name });
        }
        got.push(r.product.name);
      } else if (r.status === 'choose') {
        order.pending.push({ type: 'choose', seg: r.seg, options: r.options.map((p) => p.id) });
      } else if (r.status === 'out_of_stock') {
        order.issues.push({ type: 'out_of_stock', text: `${r.product.name} out of stock`, item: r.seg.item });
        this.post({ from: 'shop', kind: 'info', tone: 'warn', text: say.outOfStock(r.product.name, r.alt) });
        if (r.alt) order.pending.push({ type: 'alt', altId: r.alt.id, seg: r.seg, name: r.alt.name });
      } else {
        order.issues.push({ type: 'not_found', text: `Not in catalogue: "${r.seg.item}"`, item: r.seg.item });
        this.post({ from: 'shop', kind: 'info', tone: 'warn', text: got.length || order.lines.length ? say.partial(got.join(', ') || 'Baaki items', r.seg.item) : say.notFound(r.seg.item) });
      }
    }
    order.lastDebug = results.map((r) => ({ status: r.status, ...r.debug }));
    this.recompute(order);
    if (order.lines.length && (got.length || edited)) this.postCart(order, edited && !got.length ? say.updated() : say.cartIntro());
    return this.finish(order);
  }

  /** Groceries for a dish, matched to this shop's catalogue. Gemini knows any dish; the built-in book covers common ones. */
  async ingredientsFor(dish, servings) {
    // Common dishes come from the built-in book instantly; Gemini handles any other dish.
    const known = builtinIngredients(dish, servings);
    if (known) return known;
    if (this.ai?.enabled && this.ai.recipe) {
      try {
        const r = await this.ai.recipe(dish, servings, this.vocabulary());
        if (r.segs?.length) return { ...r, by: 'gemini' };
      } catch (e) { this.lastAiError = String(e.message || e); }
    }
    return null;
  }

  /**
   * Suggest what to buy for a dish and ask "order kar doon?". Nothing is added to the order
   * until the customer says yes. Returns a summary (also used by the Gemini Live tool), or null.
   */
  async suggestRecipe(text, { dish: dishIn = null, servings: servingsIn = null } = {}) {
    const dish = dishIn || detectRecipeRequest(text);
    const servings = servingsIn || readServings(text || '');
    const ing = dish ? await this.ingredientsFor(dish, servings) : null;
    if (!ing?.segs?.length) return null;
    const items = [];
    const missing = [];
    for (const seg of ing.segs) {
      const r = await this.resolve(seg);
      let product = null;
      if ((r.status === 'ok' || r.status === 'confirm') && r.product) product = r.product;
      else if (r.status === 'choose') product = r.options.find((p) => p.default) || r.options[0];
      else if (r.status === 'out_of_stock' && r.alt) product = r.alt;
      if (!product || items.some((x) => x.productId === product.id)) { if (!product) missing.push(seg.item); continue; }
      const line = this.makeLine(product, seg);
      items.push({ productId: product.id, name: product.name, qty: seg.qty, unit: seg.unit, describe: line.describe, total: line.total });
    }
    if (!items.length) return null;
    const total = items.reduce((a, x) => a + x.total, 0);
    this.state.pendingRecipe = { dish: ing.dish, servings: ing.servings, items, missing, total, by: ing.by };
    this.post({
      from: 'shop', kind: 'recipe', text: say.recipeIntro(ing.dish, ing.servings),
      items: items.map((x) => ({ name: x.name, describe: x.describe, total: x.total })),
      missing, total, footer: say.recipeAsk(total), options: ['Haan, order karo', 'Nahi'],
    });
    this.store.save();
    return this.state.pendingRecipe;
  }

  postCart(order, intro) {
    this.post({ from: 'shop', kind: 'cart', text: intro, footer: say.cartFooterDraft(order.total), cart: this.cartSnapshot(order) });
  }

  askNext(order) {
    const q = order.pending?.[0];
    if (!q || q.asked) return;
    q.asked = true;
    if (q.type === 'confirm') this.post({ from: 'shop', kind: 'question', text: say.confirmMatch(q.name), options: ['Haan', 'Nahi'] });
    if (q.type === 'choose') {
      const names = q.options.map((id) => this.product(id)?.name).filter(Boolean);
      this.post({ from: 'shop', kind: 'question', text: say.chooseBrand(names), options: names });
    }
    if (q.type === 'alt') this.post({ from: 'shop', kind: 'question', text: `${q.name} chalega?`, options: ['Haan', 'Nahi'] });
  }

  async answerPending(order, text) {
    const q = order.pending[0];
    const intent = detectIntent(text);
    if (q.type === 'confirm') {
      const line = order.lines.find((l) => l.id === q.lineId);
      if (intent === 'yes' && line) {
        line.status = 'ok';
        line.flags = line.flags.map((f) => (f.code === 'unsure_match' ? flag('customer_confirmed', 'aapne confirm kiya', `Customer confirmed ${line.name}`) : f));
      } else if (intent === 'no') {
        order.lines = order.lines.filter((l) => l.id !== q.lineId);
        this.post({ from: 'shop', kind: 'info', text: say.askAgain(q.name) });
      } else return false;
    } else if (q.type === 'choose') {
      const options = q.options.map((id) => this.product(id)).filter(Boolean);
      const scored = options.map((p) => ({ p, s: productSimilarity(text, p) })).sort((a, b) => b.s - a.s);
      if (intent === 'no') { /* drop it */ }
      else if (scored[0] && scored[0].s >= THRESHOLDS.confirm) this.addToLine(order, this.makeLine(scored[0].p, q.seg), flag('customer_chose', 'aapne chuna', `Customer chose ${scored[0].p.name}`));
      else return false;
    } else if (q.type === 'alt') {
      const alt = this.product(q.altId);
      if (intent === 'yes' && alt) this.addToLine(order, this.makeLine(alt, q.seg), flag('substitute', `${titleCase(q.seg.item)} ke badle`, `Substitute accepted: ${alt.name} for "${q.seg.item}"`));
      else if (intent !== 'no') return false;
    }
    order.pending.shift();
    this.recompute(order);
    if (!order.pending.length && order.lines.length) this.postCart(order, say.updated());
    return true;
  }

  finish(order) {
    if (order) {
      this.askNext(order);
      if (!order.lines.length && !order.pending.length && !order.issues.length) {
        this.state.orders = this.state.orders.filter((o) => o !== order);
      }
    }
    this.store.save();
    return order;
  }

  // ---------- owner side ----------

  async ownerEdit(orderId, text) {
    const order = this.order(orderId);
    if (!order) throw new Error('Order not found');
    if (order.status !== 'draft') throw new Error('This order is already confirmed');
    const t = String(text || '').trim();
    const notes = [];
    const mode = quantityMode(t);
    const before = order.lines.map((l) => ({ productId: l.productId, name: l.name, describe: l.describe }));
    if (detectIntent(t) === 'remove') {
      const line = this.matchLine(order, stripCommandWords(t));
      if (line) { order.lines = order.lines.filter((l) => l !== line); notes.push(`Removed ${line.name}`); }
      else notes.push('Could not tell which item to remove');
    } else {
      for (const seg of parseOrder(t)) {
        const line = this.matchLine(order, seg.item);
        if (line && seg.qty != null && mode === 'add') {
          const merged = this.addToLine(order, this.makeLine(this.product(line.productId), seg), flag('owner_add', 'dukaan ne joda', 'Added by owner'));
          notes.push(`${line.name}: ${line.describe} → ${merged.describe}`);
          continue;
        }
        if (line && seg.qty != null) {
          const updated = this.makeLine(this.product(line.productId), seg, { id: line.id });
          updated.flags.unshift(flag('owner_edit', 'dukaan ne badla', `Edited by voice: ${line.describe} → ${updated.describe}`));
          order.lines[order.lines.indexOf(line)] = updated;
          notes.push(`${line.name}: ${line.describe} → ${updated.describe}`);
          continue;
        }
        const r = await this.resolve(seg);
        if (!r.product && r.status === 'choose') r.product = this.product(r.options[0].id);
        if (!r.product) { notes.push(`Not in catalogue: "${seg.item}"`); continue; }
        const sameCat = order.lines.find((l) => l.category === r.product.category && l.productId !== r.product.id);
        if (sameCat && seg.qty == null) {
          const swapFlag = flag('owner_swap', 'dukaan ne brand badla', `Swapped by voice: ${sameCat.name} → ${r.product.name}`);
          if (order.lines.some((l) => l.productId === r.product.id)) {
            // The new brand is already in the cart: fold the old line's amount into it.
            order.lines = order.lines.filter((l) => l !== sameCat);
            const merged = this.addToLine(order, this.makeLine(r.product, { ...sameCat.request, qty: sameCat.amount, unit: sameCat.baseUnit === 'pc' ? 'pc' : sameCat.baseUnit }), swapFlag);
            notes.push(`Swapped ${sameCat.name} → ${r.product.name} (now ${merged.describe})`);
          } else {
            const swapped = this.makeLine(r.product, sameCat.request, { id: sameCat.id });
            swapped.flags.unshift(swapFlag);
            order.lines[order.lines.indexOf(sameCat)] = swapped;
            notes.push(`Swapped ${sameCat.name} → ${r.product.name}`);
          }
        } else if (r.status === 'out_of_stock') {
          notes.push(`${r.product.name} is out of stock`);
        } else {
          const added = this.addToLine(order, this.makeLine(r.product, seg), flag('owner_add', 'dukaan ne joda', 'Added by owner'));
          notes.push(`Added ${r.product.name} (${added.describe})`);
        }
      }
    }
    order.pending = order.pending.filter((q) => q.type !== 'confirm' || order.lines.some((l) => l.id === q.lineId));
    order.history = [...(order.history || []), { at: this.now().toISOString(), said: t, notes }];
    this.recompute(order);

    // Tell the customer straight away, so their chat never shows an out-of-date cart.
    const changes = describeChanges(before, order.lines);
    if (changes.length) {
      this.post({
        from: 'shop', kind: 'cart', text: say.ownerUpdated(), changes,
        footer: order.lines.length ? say.cartFooterDraft(order.total) : say.emptyOrder(), cart: this.cartSnapshot(order),
      });
    }
    this.store.save();
    return { order, notes, changes };
  }

  async confirmOrder(orderId, req = null) {
    const order = this.order(orderId);
    if (!order) throw new Error('Order not found');
    if (order.status !== 'draft') throw new Error('Order already confirmed');
    if (!order.lines.length) throw new Error('Order has no items');
    for (const l of order.lines) if (l.status === 'confirm') l.status = 'ok';
    order.pending = [];
    order.status = 'confirmed';
    order.confirmedAt = this.now().toISOString();
    this.recompute(order);
    deductForOrder(this.state.products, order, this.now());
    const shop = this.state.shop;
    order.payment = this.payments
      ? await this.payments.createLink(order, shop, req)
      : await buildUpiPayment({ upiId: shop.upiId, payee: shop.name, amount: order.total, note: `Bol Order ${order.code}` });
    this.post({ from: 'shop', kind: 'bill', text: say.confirmed(order.code, order.total), cart: this.cartSnapshot(order), payment: order.payment });
    this.store.save();
    return order;
  }

  /** Called only after a verified payment webhook. */
  paidByWebhook(order, info) {
    if (order.status === 'paid') return order;
    order.status = 'paid';
    order.paidAt = this.now().toISOString();
    order.paidVia = info;
    this.post({ from: 'shop', kind: 'info', tone: 'success', text: `${say.paid(order.code)} (UPI · ${info.paymentId})` });
    this.store.save();
    return order;
  }

  paymentFailed(order, info) {
    order.lastPaymentError = info.reason;
    this.post({ from: 'shop', kind: 'info', tone: 'warn', text: `Payment nahi hua (${info.reason}). Usi link se dobara try karein.` });
    this.store.save();
    return order;
  }

  markPaid(orderId) {
    const order = this.order(orderId);
    if (!order || order.status !== 'confirmed') throw new Error('Only confirmed orders can be marked paid');
    order.status = 'paid';
    order.paidAt = this.now().toISOString();
    this.post({ from: 'shop', kind: 'info', tone: 'success', text: say.paid(order.code) });
    this.store.save();
    return order;
  }

  // ---------- catalogue ----------

  async previewCatalogue(text) {
    const items = [];
    for (const part of parseCatalogue(text)) {
      const spoken = part.words.join(' ');
      const { hits } = spoken ? await this.search.search(spoken, { limit: 1 }) : { hits: [] };
      const match = hits[0] && hits[0].score >= THRESHOLDS.accept ? hits[0].product : null;
      const base = part.unit === 'kg' ? ['g', 1000] : part.unit === 'l' ? ['ml', 1000] : part.unit === 'g' ? ['g', 1] : part.unit === 'ml' ? ['ml', 1] : part.unit ? ['pc', 1] : [null, 1];
      let size = part.size !== null && base[0] ? part.size * base[1] : null;
      if (size === null && match?.variants.length === 1) { size = match.variants[0].size; base[0] = match.variants[0].unit; }
      const name = match ? match.name : titleCase(spoken);
      const missing = part.missing.filter((m) => !(m === 'size' && match && match.variants.length === 1));
      const question = missing.includes('price') ? `${name} ka price kya hai?` : missing.includes('size') ? `${name} kitne ${match?.variants[0]?.unit === 'ml' ? 'ml' : 'gram'} ka hai?` : null;
      items.push({
        key: this.nextId('c'), action: match ? 'update' : 'new', productId: match?.id || null, name, spoken,
        size, unit: base[0], sizeLabel: size ? formatAmount(size, base[0]) : null, price: part.price, missing, question,
      });
    }
    return items;
  }

  async saveCatalogue(items) {
    const saved = [];
    for (const it of items) {
      if (!it.price || it.price <= 0) continue;
      let product = it.productId ? this.product(it.productId) : null;
      if (product) {
        const size = it.size || (product.variants.length === 1 ? product.variants[0].size : null);
        if (!size) continue;
        const v = product.variants.find((x) => x.size === size);
        if (v) { v.price = it.price; v.inStock = true; }
        else product.variants.push({ sku: `${product.id}-${size}`, size, unit: it.unit || product.variants[0].unit, price: it.price, inStock: true });
      } else {
        if (!it.size || !it.unit) continue;
        const id = cleanText(it.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || this.nextId('p');
        product = {
          id: this.product(id) ? `${id}-${this.state.seq}` : id, name: it.name, brand: it.name.split(' ')[0], category: 'other',
          aliases: [it.spoken].filter(Boolean), variants: [{ sku: `${id}-${it.size}`, size: it.size, unit: it.unit, price: it.price, inStock: true, default: true }],
        };
        this.state.products.push(product);
      }
      saved.push(product.id);
    }
    await this.search.setCatalogue(this.state.products);
    this.store.save();
    return saved;
  }

  async setStock(productId, inStock) {
    const p = this.product(productId);
    if (!p) throw new Error('Product not found');
    for (const v of p.variants) v.inStock = inStock;
    await this.search.setCatalogue(this.state.products);
    this.store.save();
    return p;
  }

  async setPrice(productId, sku, price) {
    const p = this.product(productId);
    const v = p?.variants.find((x) => x.sku === sku);
    if (!v || !(price > 0)) throw new Error('Variant or price invalid');
    v.price = Math.round(price);
    this.store.save();
    return p;
  }

  /** Shop details the owner can change: display name and the UPI ID payments go to. */
  setShop({ name, upiId } = {}) {
    const shop = this.state.shop;
    if (upiId !== undefined) {
      const id = String(upiId).trim();
      if (!isValidUpiId(id)) throw new Error('That does not look like a UPI ID. Use the format name@bank, exactly as your UPI app shows it.');
      shop.upiId = id;
    }
    if (name !== undefined) {
      const n = String(name).trim();
      if (n.length < 2 || n.length > 60) throw new Error('Shop name should be 2 to 60 characters.');
      shop.name = n;
    }
    shop.upiIsDemo = isDemoUpiId(shop.upiId);
    this.store.save();
    return shop;
  }

  summary() {
    return { rupees, products: this.state.products.length };
  }
}
