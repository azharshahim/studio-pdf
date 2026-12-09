/**
 * Regroupement des mots reconnus par l'OCR en segments horizontaux cohérents,
 * avec préservation intégrale des montants (espaces/points de milliers,
 * décimales, signe négatif) et de leur symbole ou code monétaire.
 */

const SIGN_ONLY_RE = /^[-+−–]$/;

// Jeton numérique complet ou partiel (ex. "2", "-35,20", "1.250,00", "147,48", "2147,48€")
const NUMBER_TOKEN_RE =
  /^[-+−–]?\d{1,4}(?:[.,]\d{1,3})*(?:[.,]\d{1,4})?$/;

const NUMBER_WITH_CURRENCY_RE =
  /^[-+−–]?\d[\d\s.,\u00a0\u202f]*(?:€|\$|£|¥|CHF|EUR|USD|GBP|CAD|MAD|TND|DZD|FCFA|XOF|DH)s?\.?$/i;

// Groupe de milliers ou fraction décimale qui suit un premier groupe de chiffres (ex. "147,48", "000", "250,00", ",48")
const THOUSANDS_OR_DEC_CONT_RE =
  /^(?:\d{3}(?:[.,]\d{1,4})?|[.,]\d{1,4}|\d{1,3}[.,]\d{2})$/;

// Symbole ou code ISO de devise
const CURRENCY_TOKEN_RE =
  /^(?:€|\$|£|¥|CHF|EUR|USD|GBP|CAD|MAD|TND|DZD|FCFA|XOF|DH)\.?$/i;

const PREFIX_CURRENCY_RE = /^(?:€|\$|£|¥)$/;

const ISOLATED_SEP_RE = /^[.,]$/;

/**
 * Indique si `text` se termine par un nombre susceptible d'être prolongé par un
 * groupe de milliers, une partie décimale ou une devise.
 */
export function endsWithNumericAmount(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  // Un montant déjà suivi de sa devise est complet : une colonne chiffrée plus loin ne s'y rattache pas.
  if (NUMBER_WITH_CURRENCY_RE.test(s) && !/\d$/.test(s)) return false;
  return /(?:^|[\s(])[-+−–]?\d{1,4}(?:[\s.\u00a0\u202f]\d{3})*(?:[.,]\d{1,4})?[.,]?$/.test(s);
}

/**
 * Décide si le jeton `nextText` continue un montant commencé dans `prevText`,
 * même lorsque Tesseract a mesuré une graisse (`bold`) différente sur le symbole
 * monétaire ou un espace un peu plus large entre milliers et devise.
 */
export function isAmountContinuation(prevText, nextText, gap, refHeight) {
  const prev = String(prevText || '').trim();
  const next = String(nextText || '').trim();
  if (!prev || !next) return false;
  const h = Math.max(8, Number(refHeight) || 12);
  // Garde-fou : jamais de fusion à travers un vide de colonne de tableau, ni en cas de retour arrière.
  if (gap < -h * 0.45) return false;

  // 1. Signe négatif / positif isolé suivi des chiffres ("-" + "35,20" ou "-" + "35,20€")
  if ((SIGN_ONLY_RE.test(prev) || /[\s(][-+−–]$/.test(prev)) && /^(\d|\d.*(?:€|\$|£|EUR|USD|CHF))/i.test(next)) {
    return gap <= Math.max(h * 1.2, 14);
  }

  // 2. Symbole monétaire en préfixe suivi d'un nombre ("€" + "45,00", "$" + "1,250.00")
  if (PREFIX_CURRENCY_RE.test(prev) && (NUMBER_TOKEN_RE.test(next) || NUMBER_WITH_CURRENCY_RE.test(next))) {
    return gap <= Math.max(h * 1.6, 18);
  }

  if (!endsWithNumericAmount(prev)) return false;

  // 3. Séparateur décimal/milliers isolé ("," ou ".") collé aux chiffres
  if (ISOLATED_SEP_RE.test(next)) {
    return gap <= Math.max(h * 0.9, 10);
  }

  // 4. Si le segment précédent finit par "." ou "," (ex. "1." + "250,00" ou "2147," + "48")
  if (/[.,]$/.test(prev) && /^\d/.test(next)) {
    return gap <= Math.max(h * 1.1, 12);
  }

  // 5. Groupe de milliers ou décimales suivant un préfixe court de 1 à 3 chiffres (ex. "2" + "147,48")
  const lastChunk = prev.split(/\s+/).pop() || '';
  if (/^[-+−–]?\d{1,3}$/.test(lastChunk) && THOUSANDS_OR_DEC_CONT_RE.test(next)) {
    return gap <= Math.max(h * 1.65, 18);
  }

  // 6. Symbole ou code monétaire suivant immédiatement un montant ("2 147,48" + "€", "1.250,00" + "EUR")
  if (CURRENCY_TOKEN_RE.test(next)) {
    return gap <= Math.max(h * 1.9, 22);
  }

  // 7. Cas où l'OCR a attaché les derniers chiffres et la devise ensemble ("2" + "147,48€")
  if (/^[-+−–]?\d{1,3}$/.test(lastChunk) && /^\d{3}(?:[.,]\d{1,4})?(?:€|\$|£|EUR|USD|CHF)$/i.test(next)) {
    return gap <= Math.max(h * 1.65, 18);
  }

  return false;
}

/**
 * Concatène les mots d'un même segment OCR en respectant le collage visuel :
 *  - `-` collé à `35,20` -> `-35,20` (normalisé en tiret ASCII `-` si signe moins)
 *  - `2147,48` collé à `€` sans espace sur l'image -> `2147,48€`
 *  - `2 147,48` suivi d'un espace avant `€` -> `2 147,48 €`
 */
export function joinSegmentTokens(items) {
  if (!items || !items.length) return '';
  let out = items[0].text.trim();
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    const cur = items[i];
    const tok = cur.text.trim();
    if (!tok) continue;
    const gap = cur.x0 - prev.x1;
    const refH = Math.max(8, prev.h || 12, cur.h || 12);

    const prevTrim = out.trimEnd();
    const unarySign =
      (SIGN_ONLY_RE.test(prevTrim) || /\s[-+−–]$/.test(prevTrim)) &&
      /^\d/.test(tok) &&
      gap <= Math.max(refH * 0.55, 6);
    const aroundIsolatedSep =
      ISOLATED_SEP_RE.test(tok) || (/[.,]$/.test(prevTrim) && /^\d/.test(tok) && gap <= Math.max(refH * 0.45, 5));
    const tightSymbolCurrency =
      /\d$/.test(prevTrim) &&
      /^(?:€|\$|£|¥)$/.test(tok) &&
      gap <= Math.max(refH * 0.14, 1.5);

    if (unarySign || aroundIsolatedSep || tightSymbolCurrency) {
      out = prevTrim + tok;
    } else {
      out = `${prevTrim} ${tok}`;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}


/**
 * Pente (dy/dx) de l'inclinaison des lignes d'un scan, estimée sur les mots
 * voisins de gauche à droite. Sans cette correction, un scan incliné de 1° fait
 * dériver de plusieurs pixels le bas d'une longue ligne, qui éclate alors en
 * autant de lignes que de mots.
 */
export function estimateSkew(items) {
  const slopes = [];
  const sorted = [...items].sort((a, b) => a.x0 - b.x0);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const acx = (a.x0 + a.x1) / 2;
    const acy = (a.y0 + a.y1) / 2;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      const dx = (b.x0 + b.x1) / 2 - acx;
      const refH = Math.max(a.h, b.h);
      if (dx > refH * 10) break;
      if (dx < refH * 2) continue;
      const dy = (b.y0 + b.y1) / 2 - acy;
      if (Math.abs(dy) <= refH * 0.5 + dx * 0.06) slopes.push(dy / dx);
    }
  }
  if (slopes.length < 8) return 0;
  slopes.sort((x, y) => x - y);
  const med = slopes[slopes.length >> 1];
  return Math.abs(med) < 0.004 ? 0 : Math.max(-0.06, Math.min(0.06, med));
}

function medianOf(values) {
  const a = [...values].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

const alnumCount = (t) => (String(t).match(/[\p{L}\p{N}]/gu) || []).length;

/**
 * Décide le gras des mots d'après l'épaisseur de trait mesurée (`ratio`), de
 * façon prudente : une mesure isolée ou ambiguë ne suffit jamais.
 *  - le trait doit être nettement plus épais que la médiane de la page ;
 *  - une ligne n'est grasse que si la grande majorité de ses mots l'est ;
 *  - une ligne mixte (libellé gras + valeur normale) exige des mots gras francs
 *    ET des mots normaux francs ; les mots ambigus prennent le style voisin.
 * Le réglage manuel (bouton B) reste prioritaire à l'édition.
 */
export function decideWeights(rows, pageRatios) {
  const all = pageRatios.filter((r) => r > 0);
  // Référence « texte normal » : 1er quartile de la page (une page où le gras est
  // fréquent ne doit pas fausser la référence, comme le ferait la médiane).
  const sortedAll = [...all].sort((x, y) => x - y);
  const m = all.length >= 6 ? sortedAll[Math.floor(sortedAll.length * 0.25)] : 0.14;
  const boldMin = Math.max(0.19, m * 1.25);
  const boldMixed = Math.max(0.21, m * 1.35);
  const regMax = Math.max(0.16, m * 1.1);

  const allH = rows.flatMap((r) => r.items.map((i) => i.h || 0)).filter((h) => h > 0);
  const medH = allH.length ? medianOf(allH) : 0;

  for (const row of rows) {
    const rated = row.items.filter((i) => typeof i.ratio === 'number' && alnumCount(i.text) >= 2);
    if (!rated.length) continue;
    // Gros titre : sur un scan dégradé, le trait d'un grand titre gras ressort moins
    // (flou, binarisation) ; on abaisse le seuil, mais seulement pour des lignes
    // nettement plus hautes que le texte courant et dont tous les mots sont un peu épais.
    const rowH = medianOf(row.items.map((i) => i.h || 0));
    if (medH && rowH >= medH * 1.5 && rated.every((i) => i.ratio >= Math.max(0.15, m * 1.1))) {
      for (const i of row.items) i.bold = true;
      continue;
    }
    const strongBold = rated.filter((i) => i.ratio >= boldMin);
    const strongReg = rated.filter((i) => i.ratio <= regMax);
    const chars = (list) => list.reduce((acc, i) => acc + alnumCount(i.text), 0);
    const total = chars(rated);

    let mode = 'regular';
    if (strongBold.length && !strongReg.length) {
      // Un seul mot mesuré : il doit être franchement gras.
      const solid = rated.length > 1 ? chars(strongBold) >= total * 0.7 : strongBold[0].ratio >= boldMixed;
      mode = solid ? 'bold' : 'regular';
    } else if (strongBold.length && strongReg.length) {
      // Ligne mixte : les mots gras doivent former UN bloc franc collé au début ou à
      // la fin de la ligne (libellé gras + valeur, ou l'inverse). Un mot gras au
      // milieu, ou des mots gras éparpillés, sont du bruit de mesure.
      const flags = rated.map((i) => i.ratio >= boldMixed);
      const first = flags.indexOf(true);
      const last = flags.lastIndexOf(true);
      const contiguous = flags.slice(first, last + 1).every(Boolean);
      const touchesEdge = first === 0 || last === flags.length - 1;
      const noAmbiguousBold = strongBold.every((i) => i.ratio >= boldMixed);
      mode = contiguous && touchesEdge && noAmbiguousBold && chars(strongBold) >= 2 ? 'mixed' : 'regular';
    }

    if (mode === 'bold') {
      for (const i of row.items) i.bold = true;
    } else if (mode === 'regular') {
      for (const i of row.items) i.bold = false;
    } else {
      let last = false;
      for (const i of row.items) {
        const isRated = typeof i.ratio === 'number' && alnumCount(i.text) >= 2;
        if (isRated && i.ratio >= boldMixed) last = true;
        else if (isRated && i.ratio <= regMax) last = false;
        // mot ambigu ou non mesuré : style du voisin de gauche
        i.bold = last;
      }
    }
  }
}

/**
 * Vrai si deux mots voisins n'ont pas la même graisse. Les mots trop courts (ponctuation,
 * « € ») ne décident de rien. (La couleur n'est pas mesurable de façon fiable sur un scan.)
 */
export function styleDiffers(a, b) {
  if (!a || !b) return false;
  if (alnumCount(a.text) < 2 || alnumCount(b.text) < 2) return false;
  if (typeof a.bold === 'boolean' && typeof b.bold === 'boolean' && a.bold !== b.bold) return true;
  return false;
}

const AMOUNT_TOKEN_RE = /^[-+]?[\d.,\u00a0]+$|^[€%$£]$/;

/**
 * « NET SOCIAL 2102,08 € » : le libellé et son montant sont deux champs. Détache le montant
 * final (chiffres avec décimales ou devise) d'un libellé qui le précède, comme le fait
 * Acrobat avec deux zones de texte. Un montant seul, ou une phrase sans libellé, ne bouge pas.
 */
export function splitTrailingAmount(seg) {
  const items = seg.items;
  if (!items || items.length < 2) return [seg];
  let k = items.length;
  while (k > 0 && AMOUNT_TOKEN_RE.test(items[k - 1].text)) k--;
  if (k === 0 || k === items.length) return [seg];
  const amountText = items.slice(k).map((i) => i.text).join('');
  const digits = (amountText.match(/\d/g) || []).length;
  const hasMark = /[,€%$£]/.test(amountText) || /\d\.\d{2}$/.test(amountText);
  if (digits < 2 || !hasMark) return [seg];
  const label = items.slice(0, k);
  if (!label.some((i) => (i.text.match(/\p{L}/gu) || []).length >= 3)) return [seg];
  const box = (list) => ({
    x0: Math.min(...list.map((i) => i.x0)),
    y0: Math.min(...list.map((i) => i.y0)),
    x1: Math.max(...list.map((i) => i.x1)),
    y1: Math.max(...list.map((i) => i.y1)),
    h: Math.max(...list.map((i) => i.h)),
  });
  const amount = items.slice(k);
  return [
    { ...seg, ...box(label), items: label },
    { ...seg, ...box(amount), items: amount, bold: amount[0].bold },
  ];
}

/**
 * Regroupe les mots OCR en segments horizontaux cohérents tout en gardant
 * solidaires les montants chiffrés et leur devise.
 */
export function groupOcrWords(words) {
  const items = (words || [])
    .filter((w) => w && w.text && w.text.trim() && w.bbox)
    .map((w) => ({
      text: w.text.trim(),
      x0: w.bbox.x0,
      y0: w.bbox.y0,
      x1: w.bbox.x1,
      y1: w.bbox.y1,
      h: Math.max(1, w.bbox.y1 - w.bbox.y0),
      confidence: w.confidence || 0,
      ratio: w.ratio,
      bold: typeof w.bold === 'boolean' ? w.bold : undefined,
    }))
    ;

  // Redressement virtuel : on compare les hauteurs de ligne le long de la pente.
  const slope = estimateSkew(items);
  for (const it of items) it.cyd = (it.y0 + it.y1) / 2 - slope * ((it.x0 + it.x1) / 2);
  items.sort((a, b) => a.cyd - b.cyd || a.x0 - b.x0);

  const rows = [];
  for (const it of items) {
    const cy = it.cyd;
    let row = null;
    for (const r of rows) {
      // Tolérance basée sur la hauteur de la ligne pour qu'un petit signe « - »
      // ou une virgule basse reste rattaché à la même ligne horizontale.
      const tol = Math.max(5, Math.min(it.h, r.h) * 0.6, r.h * 0.42);
      if (Math.abs(r.cy - cy) <= tol) {
        row = r;
        break;
      }
    }
    if (!row) {
      row = { cy, h: it.h, items: [] };
      rows.push(row);
    }
    row.items.push(it);
    // Met à jour le centre vertical pondéré vers les glyphes pleins (évite qu'un '-' isolé décentre la ligne).
    if (it.h >= row.h * 0.65) {
      row.cy = (row.cy * (row.items.length - 1) + cy) / row.items.length;
    }
    row.h = Math.max(row.h, it.h);
  }

  const segments = [];
  for (const row of rows) row.items.sort((a, b) => a.x0 - b.x0);
  decideWeights(
    rows,
    items.filter((i) => typeof i.ratio === 'number' && alnumCount(i.text) >= 2).map((i) => i.ratio)
  );
  for (const row of rows) {
    let seg = null;
    for (const it of row.items) {
      const gap = seg ? it.x0 - seg.x1 : 0;
      const maxH = Math.max(it.h, seg ? seg.h : 0);
      const prevText = seg ? joinSegmentTokens(seg.items) : '';
      const keepAsAmount = seg ? isAmountContinuation(prevText, it.text, gap, maxH) : false;

      const gapBreak = !keepAsAmount && gap > Math.max(maxH * 1.4, 10);
      // Libellé et valeur de graisse différente (gras / normal) : un bloc
      // chacun, comme Acrobat, pour qu'éditer l'un ne mélange pas la mise en forme de l'autre.
      const styleBreak = !!seg && !keepAsAmount && !gapBreak && styleDiffers(seg.items[seg.items.length - 1], it);

      if (!seg || gapBreak || styleBreak) {
        if (seg) segments.push(seg);
        seg = {
          x0: it.x0,
          y0: it.y0,
          x1: it.x1,
          y1: it.y1,
          h: it.h,
          items: [it],
          bold: it.bold,
        };
      } else {
        seg.items.push(it);
        seg.x1 = Math.max(seg.x1, it.x1);
        seg.y0 = Math.min(seg.y0, it.y0);
        seg.y1 = Math.max(seg.y1, it.y1);
        seg.h = Math.max(seg.h, it.h);
      }
    }
    if (seg) segments.push(seg);
  }

  return segments
    .flatMap(splitTrailingAmount)
    .map((seg) => ({
      text: joinSegmentTokens(seg.items),
      bbox: { x0: seg.x0, y0: seg.y0, x1: seg.x1, y1: seg.y1 },
      // Gras de ligne : seulement si tous les mots le sont ; sinon le style se lit mot par mot.
      bold: seg.items.every((i) => i.bold === true),
      words: seg.items.map((i) => ({
        text: i.text,
        bbox: { x0: i.x0, y0: i.y0, x1: i.x1, y1: i.y1 },
        ...(typeof i.bold === 'boolean' ? { bold: i.bold } : {}),
      })),
      confidence: Math.round(
        seg.items.reduce((sum, i) => sum + (i.confidence || 0), 0) / Math.max(1, seg.items.length)
      ),
    }))
    .filter((seg) => seg.text);
}
