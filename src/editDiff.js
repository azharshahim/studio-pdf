/**
 * Édition différentielle : quand une modification ne change qu'un ou deux mots d'une
 * ligne, l'export ne retire / n'efface / ne redessine que ces mots et laisse le reste de
 * la ligne d'origine intact (police d'origine, pixels du scan). Évite qu'un chiffre
 * corrigé réécrive toute la ligne avec une police de substitution ou des erreurs de
 * lecture OCR.
 *
 * Module pur : la mesure de texte est fournie par l'appelant.
 */

const words = (str) => {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(str))) out.push({ t: m[0], start: m.index, end: m.index + m[0].length });
  return out;
};

/**
 * Compare deux textes mot à mot.
 * @returns {{oldFrom:number, oldTo:number, newText:string, newStart:number, newEnd:number}|null}
 *   `oldFrom..oldTo` : mots d'origine remplacés (indices de mots) ; `newText` : texte qui les remplace.
 *   null si rien n'a changé, s'il s'agit d'un pur ajout, si plus de `maxWords` mots changent
 *   ou si aucun mot n'est conservé.
 */
export function diffWords(original, text, maxWords = 2) {
  const o = words(String(original ?? ''));
  const n = words(String(text ?? ''));
  let p = 0;
  while (p < o.length && p < n.length && o[p].t === n[p].t) p++;
  let s = 0;
  while (s < o.length - p && s < n.length - p && o[o.length - 1 - s].t === n[n.length - 1 - s].t) s++;
  const oldCount = o.length - p - s;
  const newCount = n.length - p - s;
  if (oldCount < 1 || oldCount > maxWords || newCount > maxWords || p + s < 1) return null;
  const first = n[p];
  const last = n[n.length - s - 1];
  return {
    oldFrom: p,
    oldTo: o.length - s,
    newText: newCount ? String(text).slice(first.start, last.end) : '',
    newStart: newCount ? first.start : 0,
    newEnd: newCount ? last.end : 0,
  };
}

/**
 * Prépare l'édition différentielle d'un bloc d'une ligne dont les mots d'origine ont des
 * boîtes exactes (`edit.origWords`, mots OCR). Renvoie null quand il faut garder la ligne
 * entière : bloc à reflux, pas de boîtes, trop de mots changés, ou mot de remplacement qui
 * ne tient pas dans la place laissée avant le mot suivant (il le recouvrirait).
 * @param {object} edit
 * @param {(text:string, edit:object)=>number} measure largeur en points du texte dans la police du bloc
 */
export function planDifferential(edit, measure) {
  if (!edit || edit.kind !== 'edit' || edit.wrap) return null;
  if (!Array.isArray(edit.origWords) || !edit.origWords.length) return null;
  const text = String(edit.text ?? '');
  const original = String(edit.originalText ?? '');
  if (!text.trim() || text === original) return null;
  if (words(original).length !== edit.origWords.length) return null;
  const d = diffWords(original, text);
  if (!d) return null;
  const changed = edit.origWords.slice(d.oldFrom, d.oldTo);
  if (changed.some((w) => !w?.bbox)) return null;
  const size = Number(edit.size) || 12;
  const prev = edit.origWords[d.oldFrom - 1]?.bbox;
  const next = edit.origWords[d.oldTo]?.bbox;
  const x0 = Math.min(...changed.map((w) => w.bbox.x));
  const x1 = Math.max(...changed.map((w) => w.bbox.x + w.bbox.w));
  const y0 = Math.min(...changed.map((w) => w.bbox.y));
  const y1 = Math.max(...changed.map((w) => w.bbox.y + w.bbox.h));
  // Marge d'effacement, sans mordre sur les mots voisins.
  const pad = Math.max(1, size * 0.12);
  const left = prev ? Math.max(x0 - pad, prev.x + prev.w + 0.5) : x0 - pad;
  const right = next ? Math.min(x1 + pad, next.x - 0.5) : x1 + pad;
  const removeBox = { x: left, y: y0, w: Math.max(1, right - left), h: y1 - y0 };
  let newW = 0;
  try {
    newW = d.newText ? Number(measure(d.newText, edit)) || 0 : 0;
  } catch {
    return null;
  }
  // Place disponible : jusqu'au mot suivant (avec un espace), sans limite pour le dernier mot.
  if (next) {
    const room = next.x - Math.max(1, size * 0.25) - x0;
    if (newW > room) return null;
  }
  return {
    forText: text,
    forOriginal: original,
    forFont: edit.font,
    forSize: edit.size,
    removeBox,
    drawX: x0,
    newText: d.newText,
    newW,
  };
}

/**
 * Réécrit un bloc pour l'export quand son plan différentiel (`edit.diff`) est encore valable :
 * le bloc ne couvre plus que le mot changé (retrait, effacement et dessin se limitent à lui),
 * et la ligne entière corrigée est conservée pour la couche de texte cachée (`hiddenFull`).
 * Sans plan valable, renvoie le même objet.
 */
export function applyDifferential(edit) {
  const d = edit?.diff;
  if (!d) return edit;
  if (d.forText !== edit.text || d.forOriginal !== edit.originalText || d.forFont !== edit.font || d.forSize !== edit.size) return edit;
  const box = d.removeBox;
  return {
    ...edit,
    text: d.newText,
    runs: undefined,
    wrappedLines: undefined,
    origBbox: { ...box },
    origBboxes: [{ ...box }],
    bbox: { x: d.drawX, y: box.y, w: Math.max(1, d.newW), h: box.h },
    align: 'left',
    fit: false,
    hiddenFull: { text: edit.text, bbox: { ...(edit.origLineBBox || edit.bbox) } },
  };
}
