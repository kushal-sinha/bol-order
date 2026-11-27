// Words people use while ordering, in Hindi, Hinglish, English, Marathi and Tamil.
// Every key is stored in canonical form (see canon()) so spelling variants collapse.
import { canon } from './normalize.js';

const build = (pairs) => {
  const map = new Map();
  for (const [words, value] of pairs) for (const w of words.split(' ')) map.set(canon(w), value);
  return map;
};

/** Whole-number words. "do" is ambiguous ("bhej do"), handled by the parser. */
export const NUMBER_WORDS = build([
  ['one ek ekh ondru onnu', 1],
  ['two do don rendu irandu', 2],
  ['three teen tin moonu munu', 3],
  ['four char chaar naalu nalu', 4],
  ['five paanch panch paach anju aindhu', 5],
  ['six chhe che chah saha aaru', 6],
  ['seven saat sat ezhu', 7],
  ['eight aath ath ettu', 8],
  ['nine nau nav ombodhu onbadhu', 9],
  ['ten das dus daha pathu', 10],
  ['eleven gyarah gyara', 11],
  ['twelve barah bara', 12],
  ['fifteen pandrah pandra', 15],
  ['twenty bees bis', 20],
  ['thirty tees', 30],
  ['fifty pachaas pachas', 50],
  ['hundred sau', 100],
]);

/** Fractions spoken before a unit: "dedh kilo", "aadha litre", "paav kilo". */
export const FRACTION_WORDS = build([
  ['aadha adha aadhaa half ardha', 0.5],
  ['paav pav pao quarter', 0.25],
  ['dedh derh', 1.5],
  ['dhai dhaai adhai', 2.5],
  ['paune', 0.75],
]);

/** "sava" means +0.25 of the following number ("sava do" = 2.25). */
export const SAVA = new Set([canon('sava'), canon('savaa'), canon('sawa')]);

export const UNIT_WORDS = build([
  ['kg kgs kilo kilos kilogram kilograms killo', 'kg'],
  ['g gm gms gram grams gramme', 'g'],
  ['l ltr ltrs litre litres liter liters lit', 'l'],
  ['ml millilitre milliliter mls', 'ml'],
  ['packet packets pack packs pkt pkts paket pudiya', 'pack'],
  ['bottle bottles botal', 'pack'],
  ['box boxes dabba dibba', 'pack'],
  ['bag bags bori', 'pack'],
  ['piece pieces pc pcs nag', 'pc'],
  ['dozen dozens darjan darzan', 'dozen'],
]);

/** Separators between items in one sentence. */
export const SEPARATORS = new Set(['aur', 'and', 'or', 'plus', 'phir', 'then', 'also', 'ani', 'aani', 'matrum', 'innum', ','].map(canon));

/** Polite and filler words that carry no product meaning. */
export const FILLERS = new Set([
  'bhaiya bhaiyya bhaiyaa bhai bhaisaab bhaisahab ji uncle aunty didi sir madam dukandar',
  'please plz pls kripya zara jara jaldi',
  'bhej bhejo bhejna bhejiye bhijwa send deliver dedo de dena dijiye dijie dena do',
  'chahiye chaahiye chaiye chahie mangta mangwana lena le lo',
  'mujhe hume humein hamein mera mere meri liye ghar pe par',
  'order karna karo kar kardo karde karna',
  'wala wali wale vala vali vale ka ki ke ko se mein me',
  'the a an of some want need i give me get my us our please',
  'hai hain tha thi aaj abhi bhi also',
  'ek', // "ek" alone before an item behaves like the article "a"; handled as 1 by the parser first
].join(' ').split(' ').map(canon));

/** Words for yes / no answers to a clarifying question. */
export const YES = new Set('haan haa ha han yes ya yeah yep ji sahi theek thik correct right ok okay bilkul hoy ho aamaa'.split(' ').map(canon));
export const NO = new Set('nahi nahin na no nope galat wrong mat illa nako'.split(' ').map(canon));

/** Edit verbs used by owners and customers to change a draft. */
export const REMOVE_WORDS = new Set('hata hatao hatado hataa nikal nikalo nikaldo remove delete cancel mat nahi nahin hatana'.split(' ').map(canon));
export const SET_WORDS = new Set('kar karo kardo karde make change set'.split(' ').map(canon));

export function isNumberToken(tok) {
  return /^\d+(\.\d+)?$/.test(tok) || NUMBER_WORDS.has(canon(tok)) || FRACTION_WORDS.has(canon(tok)) || SAVA.has(canon(tok));
}
