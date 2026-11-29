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
  ['one ek ekh ondru onnu ondu', 1],
  ['two do doh don rendu rindu randu irandu eradu yeradu', 2],
  ['three teen tin tiin moonu munu mooru muru moru', 3],
  ['four char chaar naalu nalu naalku nalku nalaku', 4],
  ['five paanch panch paanc panj paach anju aindhu aidu', 5],
  ['six chhe che chah chhah chheh chha chhey cheh chhai chhaha saha aaru', 6],
  ['seven saat sat ezhu elu yelu', 7],
  ['eight aath ath aat aatth ettu entu yentu', 8],
  ['nine nau nav ombodhu onbadhu ombattu', 9],
  ['ten das dus daha pathu hattu', 10],
  ['eleven gyarah gyara', 11],
  ['twelve barah bara baarah', 12],
  ['thirteen terah tera', 13],
  ['fourteen chaudah chauda', 14],
  ['fifteen pandrah pandra', 15],
  ['sixteen solah sola', 16],
  ['seventeen satrah satra', 17],
  ['eighteen atharah athara', 18],
  ['nineteen unnis unees', 19],
  ['twenty bees bis', 20],
  ['twenty-five pachchis pachis', 25],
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
  ['kg kgs kilo kilos kilogram kilograms killo keji kiloo', 'kg'],
  ['g gm gms gram grams gramme graan gran', 'g'],
  ['l ltr ltrs litre litres liter liters lit leetar litar leter', 'l'],
  ['ml millilitre milliliter mls', 'ml'],
  ['packet packets pack packs pkt pkts paket pudiya pottana pyaaket pyaket', 'pack'],
  ['bottle bottles botal', 'pack'],
  ['box boxes dabba dibba', 'pack'],
  ['bag bags bori', 'pack'],
  ['piece pieces pc pcs nag', 'pc'],
  ['dozen dozens darjan darzan dajan dazan', 'dozen'],
]);

/** Separators between items in one sentence. */
export const SEPARATORS = new Set(['aur', 'and', 'or', 'plus', 'phir', 'then', 'also', 'ani', 'aani', 'matrum', 'innum', 'mattu', 'haagu', ','].map(canon));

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
  'umm um uh hmm matlab woh wo voh acha accha achha haan haa ok okay theek thik bas',
  'hello hi hey namaste namaskar namaskara',
  'anna akka kodi kodu beku bekagide swalpa dayavittu nange namge kalsi kalisi kottu',
  'ek', // "ek" alone before an item behaves like the article "a"; handled as 1 by the parser first
].join(' ').split(' ').map(canon));

/** Words for yes / no answers to a clarifying question. */
export const YES = new Set('haan haa ha han yes ya yeah yep ji sahi theek thik correct right ok okay bilkul hoy ho aamaa houdu haudu sari'.split(' ').map(canon));
export const NO = new Set('nahi nahin na no nope galat wrong mat illa nako beda'.split(' ').map(canon));

/** Edit verbs used by owners and customers to change a draft. */
export const REMOVE_WORDS = new Set('hata hatao hatado hataa nikal nikalo nikaldo remove delete cancel mat nahi nahin hatana beda tegi tegedu'.split(' ').map(canon));
export const SET_WORDS = new Set('kar karo kardo karde make change set'.split(' ').map(canon));

export function isNumberToken(tok) {
  return /^\d+(\.\d+)?$/.test(tok) || NUMBER_WORDS.has(canon(tok)) || FRACTION_WORDS.has(canon(tok)) || SAVA.has(canon(tok));
}
