/**
 * Analyse locale du texte d'un document (aucune IA, rien ne quitte l'appareil) :
 * infos clés (dates, montants, IBAN, e-mails, téléphones…), type de document,
 * résumé par extraits et recherche de lignes.
 *
 * Ce sont des heuristiques : sur un scan mal lu, les valeurs peuvent être fausses,
 * l'écran de l'assistant les présente donc comme « à vérifier ».
 */

const uniq = (arr) => [...new Set(arr)];
const clean = (s) => s.replace(/\s+/g, ' ').trim();

const MONTHS = 'janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre|january|february|march|april|june|july|august|september|october|november|december';

/** Vérifie la clé de contrôle d'un IBAN (mod 97). */
export function isValidIban(raw) {
  const iban = String(raw).replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

/**
 * @param {string} text
 * @returns {{dates:string[], amounts:string[], ibans:string[], emails:string[], phones:string[], urls:string[], refs:string[]}}
 */
export function extractKeyInfo(text) {
  const src = String(text || '');
  const flat = src.replace(/[ \t  ]+/g, ' ');

  const dates = uniq([
    ...(flat.match(/\b(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|1[0-2])[/.-](?:19|20)\d{2}\b/g) || []),
    ...(flat.match(/\b(?:19|20)\d{2}[/-](?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01])\b/g) || []),
    ...(flat.match(new RegExp(`\\b(?:0?[1-9]|[12]\\d|3[01])(?:er)? (?:${MONTHS}) (?:19|20)\\d{2}\\b`, 'gi')) || []),
  ]).map(clean);

  const amountRe = /(?:(?:€|EUR|Rs\.?|MUR|\$|USD|£)\s?\d{1,3}(?:[ .]\d{3})*(?:[.,]\d{1,2})?|\d{1,3}(?:[ .]\d{3})*(?:[.,]\d{1,2})\s?(?:€|EUR|Rs|MUR|\$|USD|£)|\d+(?:[.,]\d{1,2})?\s?(?:€|EUR|Rs|MUR|\$|USD|£))/g;
  const amounts = uniq(flat.match(amountRe) || []).map(clean);

  const ibanCandidates = flat.match(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g) || [];
  const ibans = uniq(ibanCandidates.filter(isValidIban).map(clean));

  const emails = uniq(flat.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []);

  const phones = uniq([
    ...(flat.match(/(?:\+33|0033|\b0)[1-9](?:[ .-]?\d{2}){4}\b/g) || []),
    ...(flat.match(/\+230 ?\d{3,4} ?\d{4}\b/g) || []),
  ]).map(clean);

  const urls = uniq(flat.match(/\bhttps?:\/\/[^\s)>\]]+|\bwww\.[^\s)>\]]+/gi) || []);

  const refs = uniq(
    [...flat.matchAll(/\b(?:facture|invoice|devis|commande|contrat|client|dossier|référence|reference|réf\.?|n°|no\.?)\s*(?:n°|no\.?|:|#)?\s*([A-Z0-9][A-Z0-9/-]{3,})\b/gi)]
      .map((m) => clean(m[0]))
      .filter((r) => /\d/.test(r))
  );

  return { dates, amounts, ibans, emails, phones, urls, refs };
}

const TYPES = [
  { id: 'invoice', words: ['facture', 'invoice', 'tva', 'total ttc', 'montant ht', 'à payer', 'net à payer', 'échéance', 'bill to'] },
  { id: 'receipt', words: ['ticket', 'reçu', 'receipt', 'approved', 'carte bancaire', 'mastercard', 'visa', 'terminal', 'batch no', 'sale'] },
  { id: 'contract', words: ['contrat', 'contract', 'article', 'signataire', 'conditions générales', 'souscription', 'titulaire', 'résiliation', 'engagement'] },
  { id: 'payslip', words: ['bulletin de paie', 'bulletin de salaire', 'salaire brut', 'net à payer avant impôt', 'cotisations', 'payslip'] },
  { id: 'identity', words: ['carte nationale', "carte d'identité", 'passeport', 'passport', 'titre de séjour', 'carte de résident', 'date de naissance', 'nationalité'] },
  { id: 'bank', words: ['relevé', 'iban', 'bic', 'solde', 'virement', 'prélèvement', 'bank statement'] },
  { id: 'letter', words: ['madame', 'monsieur', 'objet :', 'cordialement', 'veuillez agréer', 'dear', 'sincerely'] },
];

/** Type de document le plus probable (mots-clés), ou 'other'. */
export function classifyDoc(text) {
  const low = String(text || '').toLowerCase();
  let best = 'other';
  let bestScore = 1; // il faut au moins 2 mots-clés
  for (const type of TYPES) {
    const score = type.words.reduce((n, w) => n + (low.includes(w) ? 1 : 0), 0);
    if (score > bestScore) {
      best = type.id;
      bestScore = score;
    }
  }
  return best;
}

const STOP = new Set(
  ('le la les un une des du de d l au aux et ou mais donc or ni car que qui quoi dont où ce cet cette ces se sa son ses leur leurs mon ma mes ton ta tes notre nos votre vos il elle on ils elles je tu nous vous en y ne pas plus très est sont été être a ont avoir fait par pour sur sous dans avec sans chez entre vers comme si the a an and or but of to in on at for with by is are was were be been it this that these those as from not no'
  ).split(' ')
);

const words = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w));

/**
 * Résumé par extraits : les phrases les plus représentatives, dans l'ordre du document.
 * Ce n'est pas du texte rédigé : les phrases sont recopiées telles quelles.
 */
export function summarizeExtractive(text, maxSentences = 5) {
  const src = String(text || '').replace(/[ \t ]+/g, ' ');
  const pieces = src
    .split(/(?<=[.!?…])\s+|\n{1,}/)
    .map(clean)
    .filter((s) => s.length >= 25 && /\p{L}{3,}/u.test(s));
  if (!pieces.length) return [];
  const freq = new Map();
  for (const s of pieces) for (const w of words(s)) freq.set(w, (freq.get(w) || 0) + 1);
  const scored = pieces.map((s, i) => {
    const ws = words(s);
    if (!ws.length) return { s, i, score: 0 };
    const sum = ws.reduce((n, w) => n + (freq.get(w) || 0), 0);
    const lengthPenalty = s.length > 280 ? 0.6 : 1;
    const position = i < 3 ? 1.25 : 1;
    return { s, i, score: (sum / Math.sqrt(ws.length)) * lengthPenalty * position };
  });
  const top = scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.i - b.i);
  return top.map((x) => x.s);
}

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Recherche de lignes contenant les mots de la question (sans accents ni casse).
 * @param {string} query
 * @param {Array<{n:number,text:string}>} pages
 * @returns {Array<{page:number,line:string,score:number}>}
 */
export function searchLines(query, pages, limit = 8) {
  const terms = uniq(fold(query).match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w));
  if (!terms.length) return [];
  const out = [];
  for (const p of pages || []) {
    for (const raw of String(p.text || '').split(/\n+/)) {
      const line = clean(raw);
      if (line.length < 2) continue;
      const f = fold(line);
      const hit = terms.filter((w) => f.includes(w)).length;
      if (!hit) continue;
      out.push({ page: p.n, line, score: hit / terms.length + (hit === terms.length ? 1 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.page - b.page).slice(0, limit);
}
