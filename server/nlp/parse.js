// Turns a spoken sentence into structured segments.
//   "Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do"
//   -> [{item:"sun oil", qty:8, unit:"kg"}, {item:"aata", qty:2, unit:"pack"}, {item:"ande", qty:6}]
import { canon, tokenize } from './normalize.js';
import {
  NUMBER_WORDS, FRACTION_WORDS, SAVA, UNIT_WORDS, SEPARATORS, FILLERS,
  YES, NO, REMOVE_WORDS, SET_WORDS,
} from './lexicon.js';

const VERBS_BEFORE_DO = new Set(['bhej', 'bhejo', 'de', 'kar', 'le', 'dal', 'daal', 'rakh', 'bata', 'hata', 'nikal', 'dikha', 'send', 'bhijwa', 'pahuncha', 'dila'].map(canon));
const MONEY_WORDS = new Set(['rs', 'rupay', 'rupaye', 'rupee', 'rupees', 'rupiya', 'inr', 'only'].map(canon));

/**
 * Reads a number starting at tokens[i]. Returns { value, next } or null.
 * Handles digits, number words, fractions ("dedh"), "sava do" and "ek" / "do" ambiguity.
 */
export function readNumber(tokens, i) {
  const tok = tokens[i];
  if (tok === undefined) return null;
  const c = canon(tok);
  if (/^\d+(\.\d+)?$/.test(tok)) return { value: Number(tok), next: i + 1 };
  if (FRACTION_WORDS.has(c)) return { value: FRACTION_WORDS.get(c), next: i + 1 };
  if (SAVA.has(c)) {
    const n = readNumber(tokens, i + 1);
    if (n) return { value: n.value + 0.25, next: n.next };
    return null;
  }
  if (NUMBER_WORDS.has(c)) {
    const nextTok = tokens[i + 1];
    const prev = tokens[i - 1] ? canon(tokens[i - 1]) : '';
    if (c === 'do' || c === 'ek') {
      // "bhej do", "kar do", "de do": a verb, not 2.
      // ...unless a unit follows: "arhar dal do kilo" (dal = lentils) is 2 kilo.
      if (VERBS_BEFORE_DO.has(prev) && !(nextTok && UNIT_WORDS.has(canon(nextTok)))) return null;
      const atEnd = !nextTok || SEPARATORS.has(canon(nextTok));
      // "colgate do", "chai patti ek": after a product word, at the end of an item, it is a number.
      const afterContent = prev && !FILLERS.has(prev) && !SEPARATORS.has(prev) && !NUMBER_WORDS.has(prev) && !UNIT_WORDS.has(prev);
      if (atEnd) return afterContent ? { value: NUMBER_WORDS.get(c), next: i + 1 } : null;
      // "ek order hai", "do na": followed by filler, not a quantity.
      if (FILLERS.has(canon(nextTok)) && !UNIT_WORDS.has(canon(nextTok))) return null;
    }
    return { value: NUMBER_WORDS.get(c), next: i + 1 };
  }
  return null;
}

/** Splits a customer's order into item segments. */
export function parseOrder(text) {
  const tokens = tokenize(text);
  const segments = [];
  let cur = { qty: null, unit: null, words: [], pos: null };

  // Does this speaker put quantities before items ("2 kilo aata") or after ("aata 2 kilo")?
  // Decided from the first meaningful word; mixed sentences are still handled per item.
  const firstIdx = tokens.findIndex((t) => !FILLERS.has(canon(t)) && !SEPARATORS.has(canon(t)) && !MONEY_WORDS.has(canon(t)));
  const prefixStyle = firstIdx === -1 || Boolean(readNumber(tokens, firstIdx)) || UNIT_WORDS.has(canon(tokens[firstIdx]));

  const flush = () => {
    if (cur.words.length) {
      segments.push({ item: cur.words.join(' '), qty: cur.qty, unit: cur.unit, qtyExplicit: cur.qty !== null, qtyPos: cur.qty !== null ? cur.pos : null });
    } else if (cur.qty !== null) {
      if (segments.length && segments.at(-1).qty === null) {
        Object.assign(segments.at(-1), { qty: cur.qty, unit: cur.unit, qtyExplicit: true, qtyPos: 'post' }); // "aata, 2 kilo"
      } else {
        segments.push({ item: '', qty: cur.qty, unit: cur.unit, qtyExplicit: true, orphan: true }); // placed later by the engine
      }
    }
    cur = { qty: null, unit: null, words: [], pos: null };
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const c = canon(tok);
    if (SEPARATORS.has(c)) { flush(); continue; }
    if (MONEY_WORDS.has(c)) continue;

    const num = readNumber(tokens, i);
    if (num) {
      let j = num.next;
      let unit = null;
      if (tokens[j] && UNIT_WORDS.has(canon(tokens[j]))) { unit = UNIT_WORDS.get(canon(tokens[j])); j++; }
      const endsHere = j >= tokens.length || SEPARATORS.has(canon(tokens[j])) ||
        tokens.slice(j).every((t) => FILLERS.has(canon(t)) && !readNumber(tokens, tokens.indexOf(t)));
      if (cur.words.length && cur.qty === null && (endsHere || !prefixStyle)) {
        // Quantity after the item: "Fortune oil 5 litre", "sakkare ondu kilo uppu ondu packet".
        cur.qty = num.value; cur.unit = unit; cur.pos = 'post';
        if (!prefixStyle) flush();
      } else {
        if (cur.words.length || cur.qty !== null) flush();
        cur.qty = num.value; cur.unit = unit; cur.pos = 'pre';
      }
      i = j - 1;
      continue;
    }
    if (UNIT_WORDS.has(c)) {
      const unit = UNIT_WORDS.get(c);
      if (cur.qty === null && !cur.words.length) { cur.qty = 1; cur.unit = unit; continue; } // "darjan ande"
      // After a product word, a unit-like token is part of the name: "parle g", "5 star".
      if (cur.words.length) { cur.words.push(tok); continue; }
      if (!cur.unit) cur.unit = unit;
      continue;
    }
    if (FILLERS.has(c)) continue;
    cur.words.push(tok);
  }
  flush();
  return segments;
}

/** Reads the owner's catalogue sentence: "Tata namak 1 kilo 28, Amul doodh aadha litre 28". */
export function parseCatalogue(text) {
  const parts = [];
  let buf = [];
  for (const tok of tokenize(text)) {
    if (SEPARATORS.has(canon(tok))) { if (buf.length) parts.push(buf); buf = []; } else buf.push(tok);
  }
  if (buf.length) parts.push(buf);

  return parts.map((tokens) => {
    const words = [];
    const numbers = [];
    let size = null, unit = null;
    for (let i = 0; i < tokens.length; i++) {
      const c = canon(tokens[i]);
      if (MONEY_WORDS.has(c)) continue;
      const num = readNumber(tokens, i);
      if (num) {
        const after = tokens[num.next] && canon(tokens[num.next]);
        if (after && UNIT_WORDS.has(after) && size === null) {
          size = num.value; unit = UNIT_WORDS.get(after); i = num.next;
        } else {
          numbers.push(num.value); i = num.next - 1;
        }
        continue;
      }
      if (UNIT_WORDS.has(c)) { if (size === null) { size = 1; unit = UNIT_WORDS.get(c); } continue; }
      if (FILLERS.has(c) && !['ek'].includes(c)) continue;
      words.push(tokens[i]);
    }
    const price = numbers.length ? numbers.at(-1) : null;
    const missing = [];
    if (!words.length) missing.push('name');
    if (size === null) missing.push('size');
    if (price === null) missing.push('price');
    return { words, size, unit, price, missing };
  }).filter((p) => p.words.length || p.price !== null);
}

/** Classifies a short reply or command. */
export function detectIntent(text) {
  const toks = tokenize(text).map(canon).filter((t) => t !== ',');
  const meaningful = toks.filter((t) => !FILLERS.has(t) || YES.has(t) || NO.has(t));
  if (meaningful.length && meaningful.length <= 3 && meaningful.every((t) => YES.has(t))) return 'yes';
  if (meaningful.length && meaningful.length <= 3 && meaningful.every((t) => NO.has(t))) return 'no';
  const hasRemove = toks.some((t) => REMOVE_WORDS.has(t)) || /nahi chahiye|nahin chahiye|mat bhej|mat bhejo/.test(toks.join(' '));
  const hasSet = toks.some((t) => SET_WORDS.has(t));
  const hasNumber = toks.some((t, i) => readNumber(toks, i));
  // "nahi nahi, chawal ek kilo hi" is a correction of the quantity, not a removal.
  if (hasNumber && NO.has(toks[0]) && !/chahiye|mat bhej|hata|remove|cancel/.test(toks.join(' '))) return 'items';
  if (hasRemove && !hasNumber) return 'remove';
  if (hasRemove && /nahi|nahin|mat/.test(toks.join(' ')) && !hasSet) return 'remove';
  return 'items';
}

const ADD_CUES = new Set(['bhi', 'extra', 'add', 'zyada', 'jyada', 'jada', 'more', 'another', 'plus', 'joda', 'jodo', 'jod', 'daalo', 'aur'].map(canon));
const SET_CUES = new Set(['kar', 'karo', 'kardo', 'karde', 'make', 'change', 'sirf', 'only', 'bas', 'total'].map(canon));

// "daal"/"dal" is left out on purpose: it is also the lentil ("toor dal").
/**
 * Does the speaker want to add to what is already in the cart, or set a new amount?
 *   "aur ek Yippee bhi", "2 ande extra", "aur 2 ande"  -> 'add'
 *   "ande 12 kar do", "sirf 1 Yippee"                  -> 'set'
 *   no cue                                              -> null (callers treat it as a correction)
 * "aur" only counts as "add" at the start of a message ("aur 2 ande"); in the middle it joins items.
 */
export function quantityMode(text) {
  const toks = tokenize(text).map(canon).filter((t) => t !== ',');
  if (!toks.length) return null;
  const add = toks.some((t, i) => ADD_CUES.has(t) && (t !== canon('aur') || i === 0));
  const set = toks.some((t) => SET_CUES.has(t));
  const strongAdd = toks.some((t) => ['bhi', 'extra', 'add', 'more', 'another', 'zyada', 'jyada'].map(canon).includes(t));
  if (add && (!set || strongAdd)) return 'add';
  if (set) return 'set';
  return null;
}

/** Words left after removing edit verbs, used to find which cart line a command is about. */
export function stripCommandWords(text) {
  return tokenize(text)
    .filter((t) => {
      const c = canon(t);
      return !REMOVE_WORDS.has(c) && !SET_WORDS.has(c) && !FILLERS.has(c) && !SEPARATORS.has(c) && !/^chahi/.test(c);
    })
    .join(' ');
}
