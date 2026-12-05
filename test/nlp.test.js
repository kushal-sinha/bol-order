import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOrder, parseCatalogue, detectIntent } from '../server/nlp/parse.js';
import { transliterate, canon, phoneticKey, phraseSimilarity } from '../server/nlp/normalize.js';

const items = (text) => parseOrder(text).map((s) => [s.item, s.qty, s.unit]);

test('splits the reference Hinglish order', () => {
  assert.deepEqual(items('Bhaiya 8 kilo sun oil, 2 packet aata aur 6 ande bhej do'), [
    ['sun oil', 8, 'kg'], ['aata', 2, 'pack'], ['ande', 6, null],
  ]);
});

test('reads Devanagari speech', () => {
  const segs = parseOrder('भैया 2 किलो आटा और एक दर्जन अंडे भेज दो');
  assert.equal(segs.length, 2);
  assert.equal(canon(segs[0].item), canon('aata'));
  assert.deepEqual([segs[1].qty, segs[1].unit], [1, 'dozen']);
});

test('understands Indian fractions', () => {
  assert.deepEqual(items('dedh kilo chini aur paav kilo pyaz'), [['chini', 1.5, 'kg'], ['pyaz', 0.25, 'kg']]);
  assert.deepEqual(items('aadha litre doodh'), [['doodh', 0.5, 'l']]);
  assert.deepEqual(items('sava do kilo tamatar'), [['tamatar', 2.25, 'kg']]);
});

test('"do" is a verb at the end but a number before an item', () => {
  assert.deepEqual(items('do packet doodh bhej do'), [['doodh', 2, 'pack']]);
});

test('speech-to-text spellings of Hindi numbers', () => {
  assert.deepEqual(items('bhaiya 8 kilo Sun oil do packet Aata aur chhah Ande bhej do'), [['sun oil', 8, 'kg'], ['aata', 2, 'pack'], ['ande', 6, null]]);
  assert.deepEqual(items('chheh ande'), [['ande', 6, null]]);
  assert.deepEqual(items('baarah ande'), [['ande', 12, null]]);
});

test('fast speech: quantity after each item, brand + local word, product names with unit letters', () => {
  assert.deepEqual(items('sakkare ondu kilo uppu ondu packet haalu eradu litre'), [['sakkare', 1, 'kg'], ['uppu', 1, 'pack'], ['haalu', 2, 'l']]);
  assert.deepEqual(items('basmati chaawal paanch kilo aur arhar dal do kilo'), [['basmati chaawal', 5, 'kg'], ['arhar dal', 2, 'kg']]);
  assert.deepEqual(items('naalku parle g biscuit'), [['parle g biscuit', 4, null]]);
  assert.deepEqual(items('amul butter ek aur colgate do'), [['amul butter', 1, null], ['colgate', 2, null]]);
  assert.deepEqual(items('hello bhaiya two packet colgate'), [['colgate', 2, 'pack']]);
});

test('Marathi and Tamil numbers', () => {
  assert.deepEqual(items('don kilo kanda'), [['kanda', 2, 'kg']]);
  assert.deepEqual(items('rendu kilo arisi'), [['arisi', 2, 'kg']]);
});

test('quantity after the item and implicit splits', () => {
  assert.deepEqual(items('Fortune oil 5 litre aur aata'), [['fortune oil', 5, 'l'], ['aata', null, null]]);
  assert.deepEqual(items('2 kilo aata 6 ande'), [['aata', 2, 'kg'], ['ande', 6, null]]);
});

test('catalogue sentence with a missing pack size', () => {
  const parts = parseCatalogue('Tata namak 1 kilo 28, Amul doodh aadha litre 28, Maggi 14');
  assert.equal(parts.length, 3);
  assert.deepEqual([parts[0].size, parts[0].unit, parts[0].price], [1, 'kg', 28]);
  assert.deepEqual([parts[1].size, parts[1].unit, parts[1].price], [0.5, 'l', 28]);
  assert.deepEqual(parts[2].missing, ['size']);
});

test('intent detection for answers and edits', () => {
  assert.equal(detectIntent('haan'), 'yes');
  assert.equal(detectIntent('ji haan'), 'yes');
  assert.equal(detectIntent('nahi'), 'no');
  assert.equal(detectIntent('oil hata do'), 'remove');
  assert.equal(detectIntent('oil nahi chahiye'), 'remove');
  assert.equal(detectIntent('ande 12 kar do'), 'items');
});

test('Kannada in Latin script', () => {
  assert.deepEqual(items('Anna 2 kilo akki mattu ondu dozen motte kodi'), [['akki', 2, 'kg'], ['motte', 1, 'dozen']]);
  assert.deepEqual(items('aidu kilo eerulli beku'), [['eerulli', 5, 'kg']]);
});

test('Kannada script is transliterated, units included', () => {
  assert.equal(transliterate('ಅಕ್ಕಿ'), 'akki');
  assert.equal(transliterate('ಮೊಟ್ಟೆ'), 'motte');
  assert.deepEqual(items('ಎರಡು ಕೆಜಿ ಅಕ್ಕಿ ಮತ್ತು ಒಂದು ಲೀಟರ್ ಹಾಲು ಕೊಡಿ'), [['akki', 2, 'kg'], ['haalu', 1, 'l']]);
  assert.equal(detectIntent('houdu'), 'yes');
  assert.equal(detectIntent('beda'), 'no');
});

test('normalisation collapses spelling variants', () => {
  assert.equal(transliterate('नमक'), 'namak');
  assert.equal(canon('aata'), canon('atta'));
  assert.equal(phoneticKey('bhaiya'), phoneticKey('baiya'));
  assert.ok(phraseSimilarity('surf exel', 'surf excel') > 0.8);
  assert.ok(phraseSimilarity('paneer', 'aashirvaad atta') < 0.6);
});

test('"nahi nahi, chawal ek kilo hi" corrects the quantity instead of removing', async () => {
  const { detectIntent } = await import('../server/nlp/parse.js');
  assert.equal(detectIntent('nahi nahi chawal ek kilo hi'), 'items');
  assert.equal(detectIntent('oil nahi chahiye'), 'remove');
  assert.equal(detectIntent('nahi'), 'no');
});
