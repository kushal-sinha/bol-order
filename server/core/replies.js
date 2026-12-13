// Everything the shop "says" back, in short Hinglish (Latin script), with amounts in ₹.
const inr = new Intl.NumberFormat('en-IN');
export const rupees = (n) => `₹${inr.format(Math.round(n))}`;

export const say = {
  cartIntro: () => 'Aapka order:',
  cartFooterDraft: (total) => `Total ${rupees(total)}. Dukaan ke confirm karne ka intezaar karein.`,
  confirmMatch: (name) => `Kya aapka matlab ${name} tha? (haan / nahi)`,
  chooseBrand: (names) => `${names.slice(0, -1).join(', ')} ya ${names.at(-1)}?`,
  outOfStock: (name, alt) => alt ? `${name} abhi stock mein nahi hai. ${alt.name} ${rupees(alt.price)} de dein?` : `${name} abhi stock mein nahi hai.`,
  notFound: (item) => `"${item}" dukaan mein nahi mila. Dukaan ko bata diya hai.`,
  partial: (got, missing) => `${got} mil gaye. "${missing}" samajh nahi aaya, dobara bolenge?`,
  didNotHear: () => 'Awaaz saaf nahi aayi, ek baar phir bolenge?',
  suggestTyping: () => 'Awaaz saaf nahi aa rahi. Aap likh kar bhi bhej sakte hain.',
  forwarded: () => 'Aapka message dukaan ko bhej diya hai. Thodi der mein jawab aayega.',
  removed: (name) => `Theek hai, ${name} hata diya.`,
  askAgain: (name) => `Theek hai, ${name} hata diya. Kaunsa item chahiye tha? Phir se boliye.`,
  updated: () => 'Order update ho gaya:',
  ownerUpdated: () => 'Dukaan ne aapka order update kiya:',
  confirmed: (code, total) => `Order ${code} confirm ho gaya. Total ${rupees(total)}.`,
  paid: (code) => `Payment mil gaya. Order ${code} jaldi pahunch jayega. Dhanyavaad!`,
  nothingToChange: () => 'Kaunsa item badalna hai? Item ka naam boliye.',
  emptyOrder: () => 'Order khaali hai. Kya chahiye, boliye.',
  recipeIntro: (dish, n) => `${dish}${n ? ` (${n} log)` : ''} ke liye yeh saaman chahiye:`,
  recipeAsk: (total) => `Total lagbhag ${rupees(total)}. Order kar doon?`,
  recipeMissing: (items) => `Dukaan mein nahi hai: ${items.join(', ')}.`,
  recipeUnknown: () => 'Is dish ki list nahi mili. Jo items chahiye, unke naam bol dijiye.',
  recipeCancelled: () => 'Theek hai, order nahi kiya. Kuch aur chahiye to boliye.',
};
