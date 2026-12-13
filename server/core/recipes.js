// "Mujhe paneer butter masala banana hai": turn a dish into the groceries it needs.
// Gemini (when connected) knows any dish; this small built-in recipe book covers common
// dishes when there is no key. Either way the ingredients are then matched to the shop's
// own catalogue by the order engine, so only things the shop sells, at its prices, are offered.
import { canon, cleanText, phraseSimilarity } from '../nlp/normalize.js';
import { readNumber } from '../nlp/parse.js';
import { tokenize } from '../nlp/normalize.js';

// Quantities are for `serves` people; they are scaled to the number asked for.
export const RECIPES = [
  { dish: 'Paneer Butter Masala', names: ['paneer butter masala', 'butter paneer', 'paneer makhani', 'paneer masala', 'shahi paneer'], serves: 4,
    items: [['paneer', 400, 'g'], ['butter', 100, 'g'], ['tomato', 500, 'g'], ['onion', 250, 'g'], ['cream', 250, 'ml'], ['adrak', 50, 'g'], ['lahsun', 50, 'g'], ['lal mirch', 100, 'g'], ['garam masala', 50, 'g']] },
  { dish: 'Dal Tadka', names: ['dal tadka', 'dal fry', 'tadka dal', 'dal', 'daal'], serves: 4,
    items: [['toor dal', 500, 'g'], ['onion', 250, 'g'], ['tomato', 250, 'g'], ['jeera', 100, 'g'], ['haldi', 100, 'g'], ['lahsun', 50, 'g'], ['hari mirch', 50, 'g'], ['butter', 100, 'g']] },
  { dish: 'Jeera Rice', names: ['jeera rice', 'zeera rice', 'cumin rice'], serves: 4,
    items: [['basmati rice', 1, 'kg'], ['jeera', 100, 'g'], ['butter', 100, 'g'], ['namak', 1, 'kg']] },
  { dish: 'Aloo Sabzi', names: ['aloo sabzi', 'aloo ki sabzi', 'aloo jeera', 'jeera aloo', 'potato curry', 'aloo curry'], serves: 4,
    items: [['aloo', 1, 'kg'], ['onion', 250, 'g'], ['tomato', 250, 'g'], ['jeera', 100, 'g'], ['haldi', 100, 'g'], ['lal mirch', 100, 'g'], ['hari mirch', 50, 'g'], ['sunflower oil', 1, 'l']] },
  { dish: 'Masala Chai', names: ['masala chai', 'chai', 'adrak chai', 'tea'], serves: 4,
    items: [['chai patti', 250, 'g'], ['doodh', 1, 'l'], ['sugar', 1, 'kg'], ['adrak', 50, 'g']] },
  { dish: 'Masala Omelette', names: ['omelette', 'omelet', 'anda omelette', 'masala omelette', 'egg omelette'], serves: 2,
    items: [['ande', 6, 'pc'], ['onion', 250, 'g'], ['tomato', 250, 'g'], ['hari mirch', 50, 'g'], ['namak', 1, 'kg'], ['butter', 100, 'g']] },
  { dish: 'Bread Butter Sandwich', names: ['sandwich', 'bread sandwich', 'veg sandwich', 'bread butter'], serves: 4,
    items: [['bread', 1, 'pack'], ['butter', 100, 'g'], ['tomato', 250, 'g'], ['onion', 250, 'g'], ['aloo', 500, 'g']] },
  { dish: 'Masala Noodles', names: ['noodles', 'maggi', 'masala noodles', 'veg noodles'], serves: 2,
    items: [['noodles', 4, 'pack'], ['onion', 250, 'g'], ['tomato', 250, 'g'], ['hari mirch', 50, 'g']] },
];

// "banana hai", "banani hai", "banaunga", "bana do", "make", "cook", "recipe", "ke liye saaman".
const COOK_WORDS = /\b(banana|banani|banane|banaunga|banaungi|banayenge|bana\s*(raha|rahi|rahe)|banau|banaun|maadabeku|madabeku|seyyanum|make|making|cook|cooking|recipe|ingredients?)\b|ke liye (kya|saaman|saman|items?) (chahiye|lagega|lagta)/i;

/** Number of people: "4 logon ke liye", "do log", "for 6 people". */
export function readServings(text) {
  const toks = tokenize(cleanText(text));
  for (let i = 0; i < toks.length; i++) {
    const n = readNumber(toks, i);
    if (n && /^(log|logon|logo|logon|people|persons|person|members|jan|jana|jano|janon|bande|guests)$/.test(toks[n.next] || '')) return Math.min(Math.max(Math.round(n.value), 1), 50);
  }
  return null;
}

/** If the customer is asking to cook a dish, the dish words; otherwise null. */
export function detectRecipeRequest(text) {
  const t = String(text || '');
  if (!COOK_WORDS.test(t)) return null;
  const dish = cleanText(t)
    .replace(/\b(mujhe|mujhko|hume|humein|hamein|main|mai|mein|aaj|abhi|kal|raat|dinner|lunch|breakfast|ke|ki|ka|liye|lie|ko|hai|hain|tha|bhaiya|anna|bhai|please|plz|i|want|to|we|for|a|an|the|tonight|today|banana|banani|banane|banaunga|banaungi|banayenge|bana|raha|rahi|rahe|banau|banaun|make|making|cook|cooking|recipe|ingredients?|ingredient|kya|saaman|saman|items?|chahiye|lagega|lagta|log|logon|logo|people|persons?|members|jan|jana|janon|guests|[0-9]+|ek|do|teen|char|chaar|paanch|panch|chhah|che|saat|aath|nau|das)\b/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return dish || null;
}

/** Best built-in recipe for the dish words, or null. */
export function findRecipe(dish) {
  if (!dish) return null;
  let best = null;
  for (const r of RECIPES) {
    for (const name of r.names) {
      const s = Math.max(phraseSimilarity(dish, name), phraseSimilarity(name, dish));
      if (!best || s > best.score) best = { recipe: r, score: s };
    }
  }
  return best && best.score >= 0.75 ? best.recipe : null;
}

// Pantry items: one pack lasts many meals, so they are not multiplied for more people.
const PANTRY = new Set(['lal mirch', 'haldi', 'garam masala', 'jeera', 'namak', 'sugar', 'chai patti']);

/** Built-in ingredients scaled to the number of people, as parser-style segments. */
export function builtinIngredients(dish, servings) {
  const r = findRecipe(dish);
  if (!r) return null;
  const k = servings ? servings / r.serves : 1;
  const segs = r.items.map(([item, qty, unit]) => {
    if (PANTRY.has(item)) return { item, qty, unit, qtyExplicit: true };
    // Count-like units round up to whole packs/pieces; weights scale and are rounded.
    const scaled = ['pc', 'pack'].includes(unit) ? Math.max(1, Math.ceil(qty * k)) : Math.max(qty * k, unit === 'kg' || unit === 'l' ? 0.25 : 50);
    return { item, qty: Number(scaled.toFixed(2)), unit, qtyExplicit: true };
  });
  return { dish: r.dish, servings: servings || r.serves, segs, by: 'recipe-book' };
}

export const recipeKey = (dish) => canon(String(dish || '').toLowerCase());
