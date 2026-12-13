// Festival stock tips for the shop owner: which festival is coming, in the owner's language,
// and what to stock up on, split into items the shop already sells (with stock status) and
// items worth adding. Dates are for 2026–27; festivals that follow the lunar calendar or vary
// by region are marked approximate.

export const FESTIVALS = [
  { id: 'christmas', date: '2026-12-25', names: { en: 'Christmas', hi: 'क्रिसमस', kn: 'ಕ್ರಿಸ್ಮಸ್' },
    stock: ['sugar', 'butter', 'cream', 'doodh', 'ande', 'bread'],
    add: [{ en: 'Maida', hi: 'मैदा', kn: 'ಮೈದಾ' }, { en: 'Cocoa powder', hi: 'कोको पाउडर', kn: 'ಕೋಕೋ ಪುಡಿ' }, { en: 'Baking powder', hi: 'बेकिंग पाउडर', kn: 'ಬೇಕಿಂಗ್ ಪೌಡರ್' }, { en: 'Plum cake', hi: 'प्लम केक', kn: 'ಪ್ಲಮ್ ಕೇಕ್' }, { en: 'Dry fruits', hi: 'ड्राई फ्रूट्स', kn: 'ಒಣ ಹಣ್ಣುಗಳು' }] },
  { id: 'new-year', date: '2027-01-01', names: { en: 'New Year', hi: 'नया साल', kn: 'ಹೊಸ ವರ್ಷ' },
    stock: ['bread', 'butter', 'ande', 'doodh', 'noodles', 'biscuit', 'sunflower oil'],
    add: [{ en: 'Soft drinks', hi: 'कोल्ड ड्रिंक', kn: 'ತಂಪು ಪಾನೀಯ' }, { en: 'Chips and namkeen', hi: 'चिप्स और नमकीन', kn: 'ಚಿಪ್ಸ್ ಮತ್ತು ಖಾರ' }, { en: 'Paper plates and cups', hi: 'पेपर प्लेट और कप', kn: 'ಪೇಪರ್ ಪ್ಲೇಟ್ ಮತ್ತು ಕಪ್' }, { en: 'Ice cream', hi: 'आइसक्रीम', kn: 'ಐಸ್ ಕ್ರೀಮ್' }] },
  { id: 'lohri', date: '2027-01-13', names: { en: 'Lohri', hi: 'लोहड़ी', kn: 'ಲೋಹ್ರಿ' },
    stock: ['sugar', 'butter'],
    add: [{ en: 'Til (sesame)', hi: 'तिल', kn: 'ಎಳ್ಳು' }, { en: 'Gud (jaggery)', hi: 'गुड़', kn: 'ಬೆಲ್ಲ' }, { en: 'Peanuts', hi: 'मूंगफली', kn: 'ಕಡಲೆಕಾಯಿ' }, { en: 'Rewari and gajak', hi: 'रेवड़ी और गजक', kn: 'ರೇವಡಿ ಮತ್ತು ಗಜಕ್' }, { en: 'Popcorn', hi: 'पॉपकॉर्न', kn: 'ಪಾಪ್‌ಕಾರ್ನ್' }] },
  { id: 'sankranti', date: '2027-01-14', approx: true, names: { en: 'Makar Sankranti / Pongal', hi: 'मकर संक्रांति / पोंगल', kn: 'ಮಕರ ಸಂಕ್ರಾಂತಿ / ಪೊಂಗಲ್' },
    stock: ['basmati rice', 'moong dal', 'sugar', 'butter', 'doodh', 'jeera'],
    add: [{ en: 'Til (sesame)', hi: 'तिल', kn: 'ಎಳ್ಳು' }, { en: 'Gud (jaggery)', hi: 'गुड़', kn: 'ಬೆಲ್ಲ' }, { en: 'Peanuts', hi: 'मूंगफली', kn: 'ಕಡಲೆಕಾಯಿ' }, { en: 'Dry coconut', hi: 'सूखा नारियल', kn: 'ಕೊಬ್ಬರಿ' }, { en: 'Ghee', hi: 'घी', kn: 'ತುಪ್ಪ' }, { en: 'Sugarcane', hi: 'गन्ना', kn: 'ಕಬ್ಬು' }, { en: 'Elaichi (cardamom)', hi: 'इलायची', kn: 'ಏಲಕ್ಕಿ' }] },
  { id: 'holi', date: '2027-03-22', approx: true, names: { en: 'Holi', hi: 'होली', kn: 'ಹೋಳಿ' },
    stock: ['sugar', 'doodh', 'sunflower oil', 'butter'],
    add: [{ en: 'Gulal (colours)', hi: 'गुलाल', kn: 'ಬಣ್ಣ (ಗುಲಾಲ್)' }, { en: 'Maida', hi: 'मैदा', kn: 'ಮೈದಾ' }, { en: 'Khoya', hi: 'खोया', kn: 'ಖೋವಾ' }, { en: 'Dry fruits', hi: 'ड्राई फ्रूट्स', kn: 'ಒಣ ಹಣ್ಣುಗಳು' }, { en: 'Thandai mix', hi: 'ठंडाई', kn: 'ಠಂಡಾಯಿ' }] },
];

const TEXT = {
  en: {
    coming: (name, days) => (days === 0 ? `${name} is today!` : `${name} ${days === 1 ? 'is tomorrow' : `in ${days} days`}. Stock these early, demand will go up:`),
    have: 'You already sell', add: 'Worth adding to your shop', restock: 'out of stock, restock', approx: 'date varies by region',
  },
  hi: {
    coming: (name, days) => (days === 0 ? `आज ${name} है!` : `${name} ${days === 1 ? 'कल है' : `${days} दिन में आ रहा है`}। यह सामान पहले से स्टॉक कर लीजिए, मांग बढ़ेगी:`),
    have: 'आपकी दुकान में है', add: 'दुकान में जोड़ने लायक', restock: 'स्टॉक खत्म, फिर से मंगाइए', approx: 'तारीख इलाके के हिसाब से बदल सकती है',
  },
  kn: {
    coming: (name, days) => (days === 0 ? `ಇಂದು ${name}!` : `${name} ${days === 1 ? 'ನಾಳೆ' : `ಇನ್ನು ${days} ದಿನಗಳಲ್ಲಿ`} ಬರುತ್ತಿದೆ. ಈ ಸಾಮಾನುಗಳನ್ನು ಮೊದಲೇ ಸ್ಟಾಕ್ ಮಾಡಿ, ಬೇಡಿಕೆ ಹೆಚ್ಚಾಗುತ್ತದೆ:`),
    have: 'ನಿಮ್ಮ ಅಂಗಡಿಯಲ್ಲಿ ಇದೆ', add: 'ಅಂಗಡಿಗೆ ಸೇರಿಸಬಹುದು', restock: 'ಸ್ಟಾಕ್ ಇಲ್ಲ, ಮತ್ತೆ ತರಿಸಿ', approx: 'ದಿನಾಂಕ ಪ್ರದೇಶಕ್ಕೆ ತಕ್ಕಂತೆ ಬದಲಾಗಬಹುದು',
  },
  hinglish: {
    coming: (name, days) => (days === 0 ? `Aaj ${name} hai!` : `${name} ${days === 1 ? 'kal hai' : `${days} din mein aa raha hai`}. Yeh saaman pehle se stock kar lijiye, demand badhegi:`),
    have: 'Aapki dukaan mein hai', add: 'Dukaan mein jodne layak', restock: 'stock khatam, phir se mangaiye', approx: 'tareekh ilaake ke hisaab se badal sakti hai',
  },
};

const DAY = 24 * 60 * 60 * 1000;
const daysUntil = (iso, now) => Math.round((Date.parse(`${iso}T00:00:00+05:30`) - Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00+05:30')) / DAY);

/**
 * Upcoming festivals (within `withinDays`) with stock tips in `lang` (hinglish | hi | kn | en).
 * `search` matches the festival's staple words to this shop's own products.
 */
export async function festivalTips({ now = new Date(), lang = 'hinglish', withinDays = 45, search, limit = 3 }) {
  const t = TEXT[lang] || TEXT.hinglish;
  const nameLang = lang === 'hinglish' ? 'en' : lang;
  const upcoming = FESTIVALS.map((f) => ({ f, days: daysUntil(f.date, now) }))
    .filter(({ days }) => days >= 0 && days <= withinDays)
    .sort((a, b) => a.days - b.days)
    .slice(0, limit);
  const out = [];
  for (const { f, days } of upcoming) {
    const name = f.names[nameLang] || f.names.en;
    const have = [];
    for (const word of f.stock) {
      const { hits } = await search.search(word, { limit: 1 });
      const p = hits[0]?.score >= 0.6 ? hits[0].product : null;
      if (!p || have.some((x) => x.id === p.id)) continue;
      const inStock = p.variants.some((v) => v.inStock !== false);
      const v = p.variants.find((x) => x.default) || p.variants[0];
      have.push({ id: p.id, name: p.name, price: v?.price ?? null, inStock });
    }
    out.push({
      id: f.id, date: f.date, days, approx: Boolean(f.approx), name,
      message: t.coming(name, days),
      labels: { have: t.have, add: t.add, restock: t.restock, approx: t.approx },
      have,
      add: f.add.map((a) => a[nameLang] || a.en),
    });
  }
  return out;
}
