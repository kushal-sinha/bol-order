// Text normalisation for Hinglish, Hindi (Devanagari) and Indian English.
// Speech engines return "aata", "atta", "आटा" or "ata" for the same word.
// Everything is mapped to one canonical Latin form before matching.

const DEV_DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

const DEV_VOWELS = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e', 'ऎ': 'e', 'ऒ': 'o',
};
const DEV_SIGNS = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e', 'ॆ': 'e', 'ॊ': 'o',
};
const DEV_CONSONANTS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'ळ': 'l', 'ऱ': 'r', 'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y',
};
const VIRAMA = '्';
const NUKTA = '़';
const ANUSVARA = new Set(['ं', 'ँ']);

// Kannada (U+0C80–U+0CFF) follows the same Unicode layout as Devanagari (U+0900–U+097F),
// 0x380 apart, so Kannada text is shifted onto Devanagari and read by the same table:
// ಅಕ್ಕಿ -> अक्कि -> "akki", ಎರಡು -> "eradu", ಮೊಟ್ಟೆ -> "motte".
const KANNADA_TO_DEVANAGARI = 0x0c80 - 0x0900;
function kannadaToDevanagari(text) {
  return text.replace(/[\u0C80-\u0CFF]/g, (ch) => {
    const cp = ch.codePointAt(0);
    if (cp === 0x0cd5 || cp === 0x0cd6) return ''; // length marks
    return String.fromCodePoint(cp - KANNADA_TO_DEVANAGARI);
  });
}

/** Rough Devanagari / Kannada to Latin transliteration, tuned for grocery vocabulary. */
export function transliterate(input) {
  const chars = [...kannadaToDevanagari(String(input).normalize('NFC').replace(/[\u200C\u200D]/g, ''))];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    let ch = chars[i];
    if (chars[i + 1] === NUKTA) { ch += NUKTA; i++; }
    if (DEV_DIGITS[ch]) { out += DEV_DIGITS[ch]; continue; }
    if (DEV_VOWELS[ch]) { out += DEV_VOWELS[ch]; continue; }
    if (DEV_CONSONANTS[ch] !== undefined) {
      out += DEV_CONSONANTS[ch];
      const next = chars[i + 1];
      if (next === VIRAMA) { i++; continue; }
      if (next && DEV_SIGNS[next]) { out += DEV_SIGNS[next]; i++; continue; }
      // Inherent "a", dropped at word end (Hindi schwa deletion: "namak", not "namaka").
      const endOfWord = !next || !/[ऀ-ॿ]/.test(next) || ANUSVARA.has(next);
      if (!endOfWord) out += 'a';
      continue;
    }
    if (ANUSVARA.has(ch)) { out += 'n'; continue; }
    if (ch === 'ः' || ch === VIRAMA) continue;
    if (ch === '।' || ch === '॥') { out += ','; continue; }
    out += ch;
  }
  return out;
}

/** Lowercase, transliterate and strip punctuation, keeping separators we split on. */
export function cleanText(text) {
  return transliterate(text)
    .toLowerCase()
    .replace(/₹/g, ' rs ')
    .replace(/(\d)([a-z])/g, '$1 $2') // "5kg" -> "5 kg"
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d),(\d{3})/g, '$1$2') // "1,000" -> "1000"
    .replace(/[^a-z0-9.,&\s/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Canonical spelling of one token so "aata", "atta" and "ata" compare equal. */
export function canon(token) {
  return String(token)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/aa+/g, 'a')
    .replace(/(ee|ii)+/g, 'i')
    .replace(/(oo|uu)+/g, 'u')
    .replace(/([bcdfgjklmnpqrstvwxyz])\1+/g, '$1');
}

/**
 * Phonetic key for fuzzy, accent-tolerant matching. Collapses aspirates (bh, dh),
 * sibilants (sh/s), v/w, z/j and vowel length, then drops a trailing schwa.
 */
export function phoneticKey(token) {
  let s = canon(token);
  if (!s || /^\d+$/.test(s)) return s;
  s = s
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/ch/g, 'C')
    .replace(/sh/g, 's')
    .replace(/([bdgjkpt])h/g, '$1')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/c/g, 'k')
    .replace(/C/g, 'c')
    .replace(/x/g, 'ks')
    .replace(/y$/g, 'i')
    .replace(/ey/g, 'e')
    .replace(/ou/g, 'u')
    .replace(/([a-z])\1+/g, '$1');
  if (s.length > 3) s = s.replace(/a$/, '');
  return s;
}

export function tokenize(text) {
  return cleanText(text)
    .replace(/[,&/]/g, ' , ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Levenshtein distance with an early exit. */
export function editDistance(a, b, max = Infinity) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Similarity of two single words, 0..1, using spelling and sound. */
export function wordSimilarity(a, b) {
  const ca = canon(a), cb = canon(b);
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;
  const pa = phoneticKey(a), pb = phoneticKey(b);
  if (pa === pb) return 0.94;
  if (ca.length >= 4 && cb.length >= 4 && (ca.startsWith(cb) || cb.startsWith(ca))) return 0.86;
  const d = Math.min(editDistance(ca, cb), editDistance(pa, pb));
  const len = Math.max(ca.length, cb.length);
  if (len <= 2) return 0;
  const sim = 1 - d / len;
  return sim < 0.5 ? 0 : sim * 0.9;
}

/**
 * Similarity between a spoken phrase and a catalogue phrase (0..1).
 * Every query word should find a partner; extra catalogue words cost a little.
 */
export function phraseSimilarity(query, target) {
  const q = tokenize(query).filter((t) => t !== ',');
  const t = tokenize(target).filter((x) => x !== ',');
  if (!q.length || !t.length) return 0;
  const joinedQ = q.join(''), joinedT = t.join('');
  let best = wordSimilarity(joinedQ, joinedT); // "sun flower" vs "sunflower"
  let sum = 0;
  for (const qw of q) {
    let m = 0;
    for (const tw of t) m = Math.max(m, wordSimilarity(qw, tw));
    sum += m;
  }
  const coverage = sum / q.length;
  const extra = Math.max(0, t.length - q.length);
  best = Math.max(best, coverage - Math.min(0.15, extra * 0.04));
  return Math.max(0, Math.min(1, best));
}
