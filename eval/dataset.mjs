// Evaluation set: noisy, rapid, code-switched kirana voice-note transcripts with gold answers.
// Deterministic (seeded) so results are comparable run to run.
//
// Each case: { id, kind, text, gold: [{ productId, qty, unit }] }
// "gold" uses the meaning the customer intended; the expected amount is computed by the
// same pack planner for both gold and prediction, so the test measures *understanding*.

let seed = 20261129;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;

// How customers actually name products (Hinglish, Kannada, Tamil, brand-first, STT spellings).
const SAY = {
  'fortune-sunflower': ['sun oil', 'sunflower oil', 'sunflower tel', 'refined tel', 'fortune tel', 'son oil'],
  'fortune-mustard': ['sarson ka tel', 'mustard oil', 'sarso ka tel', 'kachi ghani'],
  'aashirvaad-atta': ['aata', 'atta', 'gehun ka aata', 'aashirvaad aata', 'godhi hittu', 'ata'],
  'india-gate-rice': ['chawal', 'basmati chawal', 'akki', 'rice', 'chaawal'],
  'toor-dal': ['toor dal', 'arhar dal', 'togari bele', 'tuvar dal'],
  'moong-dal': ['moong dal', 'mung dal', 'hesaru bele'],
  sugar: ['chini', 'cheeni', 'shakkar', 'sakkare', 'sugar'],
  'tata-salt': ['namak', 'tata namak', 'uppu', 'salt'],
  'amul-taaza': ['doodh', 'amul doodh', 'haalu', 'milk', 'dudh'],
  eggs: ['ande', 'anda', 'motte', 'eggs', 'anday'],
  onion: ['pyaz', 'kanda', 'eerulli', 'onion', 'pyaaz'],
  potato: ['aloo', 'batata', 'aloogadde', 'potato'],
  tomato: ['tamatar', 'tomato', 'tamaatar'],
  'parle-g': ['parle g', 'parle g biscuit', 'parle'],
  'tata-tea': ['chai patti', 'tata chai', 'tea powder', 'chai pati'],
  'surf-excel': ['surf excel', 'surf', 'surf exel'],
  'britannia-bread': ['bread', 'double roti', 'britannia bread'],
  'lux-soap': ['lux sabun', 'lux soap', 'lux'],
  colgate: ['colgate', 'colgate paste'],
  'amul-butter': ['amul butter', 'makhan', 'butter'],
};

// Quantity phrasings per product type. Each returns { words, qty, unit } (gold meaning).
const NUM = {
  1: ['1', 'ek', 'ondu', 'one'],
  2: ['2', 'do', 'eradu', 'rendu', 'two'],
  3: ['3', 'teen', 'mooru', 'three'],
  4: ['4', 'char', 'naalku', 'chaar'],
  5: ['5', 'paanch', 'aidu', 'panch'],
  6: ['6', 'chhah', 'chhe', 'six'],
  8: ['8', 'aath', 'entu'],
  10: ['10', 'das'],
  12: ['12', 'barah'],
};
const n = (k) => pick(NUM[k]);

const QTY = {
  liquid: () => pick([
    () => { const k = pick([1, 2, 3, 5]); return { words: `${n(k)} ${pick(['litre', 'liter', 'ltr'])}`, qty: k, unit: 'l' }; },
    () => { const k = pick([1, 2, 8]); return { words: `${n(k)} ${pick(['kilo', 'kg'])}`, qty: k, unit: 'kg' }; },
    () => ({ words: 'aadha litre', qty: 0.5, unit: 'l' }),
    () => { const k = pick([1, 2]); return { words: `${n(k)} ${pick(['packet', 'paket', 'pack'])}`, qty: k, unit: 'pack' }; },
  ])(),
  loose: () => pick([
    () => { const k = pick([1, 2, 3, 5]); return { words: `${n(k)} ${pick(['kilo', 'kg', 'keji'])}`, qty: k, unit: 'kg' }; },
    () => ({ words: pick(['dedh kilo', 'derh kilo']), qty: 1.5, unit: 'kg' }),
    () => ({ words: pick(['paav kilo', 'pav kilo']), qty: 0.25, unit: 'kg' }),
    () => ({ words: 'aadha kilo', qty: 0.5, unit: 'kg' }),
    () => ({ words: '500 gram', qty: 500, unit: 'g' }),
  ])(),
  packet: () => pick([
    () => { const k = pick([1, 2, 3]); return { words: `${n(k)} ${pick(['packet', 'paket', 'pack'])}`, qty: k, unit: 'pack' }; },
    () => { const k = pick([1, 2, 4]); return { words: `${n(k)}`, qty: k, unit: null }; },
  ])(),
  heavyPack: () => pick([ // atta in 5 kg / 10 kg bags
    () => { const k = pick([1, 2]); return { words: `${n(k)} ${pick(['packet', 'paket', 'bag'])}`, qty: k, unit: 'pack' }; },
    () => { const k = pick([5, 10]); return { words: `${n(k)} ${pick(['kilo', 'kg'])}`, qty: k, unit: 'kg' }; },
  ])(),
  pieces: () => pick([
    () => { const k = pick([2, 4, 6, 10, 12]); return { words: `${n(k)}`, qty: k, unit: null }; },
    () => ({ words: pick(['ek darjan', 'ek dozen', 'ondu dozen', '1 dozen']), qty: 1, unit: 'dozen' }),
    () => ({ words: pick(['do darjan', '2 dozen']), qty: 2, unit: 'dozen' }),
  ])(),
};
const TYPE = {
  'fortune-sunflower': 'liquid', 'fortune-mustard': 'liquid', 'amul-taaza': 'liquid',
  'aashirvaad-atta': 'heavyPack', 'india-gate-rice': 'loose', 'toor-dal': 'loose', 'moong-dal': 'loose', sugar: 'loose',
  'tata-salt': 'packet', onion: 'loose', potato: 'loose', tomato: 'loose', 'parle-g': 'packet', 'tata-tea': 'packet',
  'surf-excel': 'packet', 'britannia-bread': 'packet', 'lux-soap': 'pieces', colgate: 'packet', 'amul-butter': 'packet', eggs: 'pieces',
};

const OPEN = ['', 'bhaiya', 'bhaiya please', 'anna', 'uncle', 'bhaiya ek order hai', 'hello bhaiya', 'anna swalpa'];
const CLOSE = ['', 'bhej do', 'bhej dena', 'kodi', 'chahiye', 'bhej dijiye jaldi', 'ghar pe bhej do', 'de do bhaiya'];
const JOIN_NORMAL = [', ', ' aur ', ' and ', ' mattu ', ' aur phir '];
const FILLER = ['umm', 'matlab', 'haan', 'woh', 'acha'];

function itemPhrase(pid) {
  const q = QTY[TYPE[pid]]();
  const name = pick(SAY[pid]);
  const words = chance(0.2) ? `${name} ${q.words}` : `${q.words} ${name}`; // sometimes quantity after the item
  return { words, gold: { productId: pid, qty: q.qty, unit: q.unit } };
}

export function generated(count = 150) {
  const ids = Object.keys(SAY);
  const out = [];
  for (let i = 0; i < count; i++) {
    const k = 1 + Math.floor(rand() * 4); // 1-4 items
    const chosen = [...ids].sort(() => rand() - 0.5).slice(0, k);
    const rapid = chance(0.35); // run-on: no "aur" between items
    const parts = chosen.map(itemPhrase);
    let text = parts.map((p) => p.words).reduce((acc, w, j) => (j === 0 ? w : acc + (rapid ? ' ' : pick(JOIN_NORMAL)) + (chance(0.15) ? `${pick(FILLER)} ` : '') + w), '');
    text = [pick(OPEN), text, pick(CLOSE)].filter(Boolean).join(' ');
    out.push({ id: `gen-${String(i + 1).padStart(3, '0')}`, kind: rapid ? 'rapid' : 'code-switched', text, gold: parts.map((p) => p.gold) });
  }
  return out;
}

// Hand-written cases: real-sounding voice notes, scripts, corrections, and things that must NOT be added.
export const handwritten = [
  { id: 'hw-01', kind: 'reference', text: 'Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do', gold: [{ productId: 'fortune-sunflower', qty: 8, unit: 'kg' }, { productId: 'aashirvaad-atta', qty: 2, unit: 'pack' }, { productId: 'eggs', qty: 6, unit: null }] },
  { id: 'hw-02', kind: 'stt-noise', text: 'bhaiya 8 kilo Sun oil do packet Aata aur chhah Ande bhej do', gold: [{ productId: 'fortune-sunflower', qty: 8, unit: 'kg' }, { productId: 'aashirvaad-atta', qty: 2, unit: 'pack' }, { productId: 'eggs', qty: 6, unit: null }] },
  { id: 'hw-03', kind: 'devanagari', text: 'भैया दो किलो चावल और एक दर्जन अंडे भेज दो', gold: [{ productId: 'india-gate-rice', qty: 2, unit: 'kg' }, { productId: 'eggs', qty: 1, unit: 'dozen' }] },
  { id: 'hw-04', kind: 'kannada-script', text: 'ಎರಡು ಕೆಜಿ ಅಕ್ಕಿ ಮತ್ತು ಒಂದು ಲೀಟರ್ ಹಾಲು ಕೊಡಿ', gold: [{ productId: 'india-gate-rice', qty: 2, unit: 'kg' }, { productId: 'amul-taaza', qty: 1, unit: 'l' }] },
  { id: 'hw-05', kind: 'kannada-latin', text: 'Anna 2 kilo akki mattu ondu dozen motte kodi', gold: [{ productId: 'india-gate-rice', qty: 2, unit: 'kg' }, { productId: 'eggs', qty: 1, unit: 'dozen' }] },
  { id: 'hw-06', kind: 'fractions', text: 'dedh kilo chini aur paav kilo pyaz', gold: [{ productId: 'sugar', qty: 1.5, unit: 'kg' }, { productId: 'onion', qty: 0.25, unit: 'kg' }] },
  { id: 'hw-07', kind: 'rapid', text: 'do kilo aloo ek kilo tamatar aadha kilo pyaz ek packet namak', gold: [{ productId: 'potato', qty: 2, unit: 'kg' }, { productId: 'tomato', qty: 1, unit: 'kg' }, { productId: 'onion', qty: 0.5, unit: 'kg' }, { productId: 'tata-salt', qty: 1, unit: 'pack' }] },
  { id: 'hw-08', kind: 'tamil-mix', text: 'rendu kilo arisi and onnu litre paal', gold: [{ productId: 'india-gate-rice', qty: 2, unit: 'kg' }, { productId: 'amul-taaza', qty: 1, unit: 'l' }] },
  { id: 'hw-09', kind: 'marathi-mix', text: 'don kilo kanda ani ek kilo batata', gold: [{ productId: 'onion', qty: 2, unit: 'kg' }, { productId: 'potato', qty: 1, unit: 'kg' }] },
  { id: 'hw-10', kind: 'brand-first', text: 'Fortune oil 5 litre aur aata 10 kilo', gold: [{ productId: 'fortune-sunflower', qty: 5, unit: 'l' }, { productId: 'aashirvaad-atta', qty: 10, unit: 'kg' }] },
  { id: 'hw-11', kind: 'generic-then-specific', text: 'tel, sarson ka tel ek litre', gold: [{ productId: 'fortune-mustard', qty: 1, unit: 'l' }] },
  { id: 'hw-12', kind: 'filler', text: 'haan bhaiya umm do packet doodh matlab amul wala aur ek bread', gold: [{ productId: 'amul-taaza', qty: 2, unit: 'pack' }, { productId: 'britannia-bread', qty: 1, unit: null }] },
  { id: 'hw-13', kind: 'stt-noise', text: 'ek surf exel aur do lux sabun', gold: [{ productId: 'surf-excel', qty: 1, unit: null }, { productId: 'lux-soap', qty: 2, unit: null }] },
  { id: 'hw-14', kind: 'stt-noise', text: 'teen packet parle g aur chai pati ek', gold: [{ productId: 'parle-g', qty: 3, unit: 'pack' }, { productId: 'tata-tea', qty: 1, unit: null }] },
  { id: 'hw-15', kind: 'english', text: 'two kg sugar one kg salt and a dozen eggs please', gold: [{ productId: 'sugar', qty: 2, unit: 'kg' }, { productId: 'tata-salt', qty: 1, unit: 'kg' }, { productId: 'eggs', qty: 1, unit: 'dozen' }] },
  { id: 'hw-16', kind: 'kannada-latin', text: 'aidu kilo eerulli mattu eradu kilo aloogadde beku', gold: [{ productId: 'onion', qty: 5, unit: 'kg' }, { productId: 'potato', qty: 2, unit: 'kg' }] },
  { id: 'hw-17', kind: 'rapid', text: 'bhaiya 1 kilo toor dal 1 kilo moong dal 2 kilo chini jaldi bhejo', gold: [{ productId: 'toor-dal', qty: 1, unit: 'kg' }, { productId: 'moong-dal', qty: 1, unit: 'kg' }, { productId: 'sugar', qty: 2, unit: 'kg' }] },
  { id: 'hw-18', kind: 'devanagari', text: 'आधा लीटर दूध और एक ब्रेड', gold: [{ productId: 'amul-taaza', qty: 0.5, unit: 'l' }, { productId: 'britannia-bread', qty: 1, unit: null }] },
  { id: 'hw-19', kind: 'devanagari', text: 'दो किलो आटा और पाँच अंडे', gold: [{ productId: 'aashirvaad-atta', qty: 2, unit: 'kg' }, { productId: 'eggs', qty: 5, unit: null }] },
  { id: 'hw-20', kind: 'brand-first', text: 'amul butter ek aur colgate do', gold: [{ productId: 'amul-butter', qty: 1, unit: null }, { productId: 'colgate', qty: 2, unit: null }] },
  { id: 'hw-21', kind: 'not-sold', text: 'do kilo paneer aur ek packet maggi', gold: [], mustNotAdd: ['paneer'] },
  { id: 'hw-22', kind: 'small-talk', text: 'bhaiya dukaan khuli hai kya abhi', gold: [] },
  { id: 'hw-23', kind: 'rapid', text: 'sakkare ondu kilo uppu ondu packet haalu eradu litre', gold: [{ productId: 'sugar', qty: 1, unit: 'kg' }, { productId: 'tata-salt', qty: 1, unit: 'pack' }, { productId: 'amul-taaza', qty: 2, unit: 'l' }] },
  { id: 'hw-24', kind: 'stt-noise', text: 'basmati chaawal paanch kilo aur arhar dal do kilo', gold: [{ productId: 'india-gate-rice', qty: 5, unit: 'kg' }, { productId: 'toor-dal', qty: 2, unit: 'kg' }] },
  { id: 'hw-25', kind: 'code-switched', text: 'please send 1 litre refined tel and 2 packet atta', gold: [{ productId: 'fortune-sunflower', qty: 1, unit: 'l' }, { productId: 'aashirvaad-atta', qty: 2, unit: 'pack' }] },
];

export function dataset() {
  return [...handwritten, ...generated(150)];
}
