/**
 * Modèle d'édition : construction d'un bloc modifiable à partir d'une ligne ou d'un
 * paragraphe d'origine, et styles d'origine mot à mot.
 *
 * Module pur (ni DOM ni état global) : tout ce qui touche au navigateur est fourni par
 * l'appelant (`env`), ce qui permet de le tester sans page. main.js construit l'`env`
 * (mesure de texte sur canevas, échantillonnage de couleurs, style estimé d'un scan).
 *
 * @typedef {object} EditEnv
 * @property {(prefix:string)=>string} uid                      fabrique d'identifiants
 * @property {(bbox:object)=>{bg:string, fg:string, found?:boolean}} sampleColors  couleurs sous une zone
 * @property {(font:string, italic:boolean, bold:boolean, px:number, text:string)=>number} [measureText]  largeur en px
 * @property {number} [pageWidth]                               largeur de la page (pt)
 * @property {object|null} [scanStyle]                          style estimé d'une ligne de scan
 * @property {boolean} [ready]                                  vue prête (échantillonnage possible)
 */

import * as U from './utils.js';
import { syncRuns, runsFromTokens } from './styleRuns.js';
import { paragraphMetrics } from './paragraphs.js';

/** Distance entre deux couleurs « #rrggbb » (0 à ~441). */
export function colorDistance(a, b) {
  const x = U.hexToRgb01(a || '#000000');
  const y = U.hexToRgb01(b || '#000000');
  return Math.hypot((x.r - y.r) * 255, (x.g - y.g) * 255, (x.b - y.b) * 255);
}

/** Retrait de première ligne effectif d'un bloc à reflux (0 si non applicable). */
export function editFirstIndent(edit) {
  const ind = Number(edit?.indent) || 0;
  if (!(ind > 0) || !edit.wrap) return 0;
  const align = edit.align || 'left';
  if (align !== 'left' && align !== 'justify') return 0;
  return Math.min(ind, Math.max(0, (edit.bbox?.w || 0) * 0.6));
}

/**
 * Mots d'une ligne avec leur cadre sur la page : mots OCR quand ils
 * correspondent au texte, sinon position estimée à partir de la largeur de
 * chaque mot dans la police de la ligne.
 * @param {EditEnv} [env]
 */
export function lineWordTokens(line, offset = 0, env = {}) {
  const text = String(line.text || '');
  const tokens = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(text))) tokens.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  if (!tokens.length) return [];
  // 1. Mots OCR retrouvés dans l'ordre dans le texte (texte non corrigé après coup).
  const words = Array.isArray(line.words) ? line.words : null;
  if (words && words.length) {
    let cursor = 0;
    const placed = [];
    let ok = true;
    for (const w of words) {
      const wt = String(w.text || '').trim();
      const at = wt ? text.indexOf(wt, cursor) : -1;
      if (at < 0) {
        ok = false;
        break;
      }
      placed.push({ start: at, end: at + wt.length, bbox: w.bbox, bold: w.bold });
      cursor = at + wt.length;
    }
    if (ok && placed.length) {
      return placed.map((t) => ({ ...t, start: t.start + offset, end: t.end + offset }));
    }
  }
  // 2. Position estimée.
  const b = line.bbox;
  let widths;
  try {
    if (typeof env.measureText !== 'function') throw new Error('mesure indisponible');
    widths = (str) => env.measureText(line.font || 'Helvetica', !!line.italic, !!line.bold, 20, str);
    widths('x');
  } catch {
    widths = (str) => str.length;
  }
  const full = Math.max(1, widths(text));
  return tokens.map((t) => {
    const f0 = widths(text.slice(0, t.start)) / full;
    const f1 = widths(text.slice(0, t.end)) / full;
    // Ligne tête-bêche (page /Rotate 180) : le texte se lit de droite à gauche dans le repère du fichier.
    const x0 = line.rot180 ? b.x + (1 - f1) * b.w : b.x + f0 * b.w;
    const x1 = line.rot180 ? b.x + (1 - f0) * b.w : b.x + f1 * b.w;
    return {
      start: t.start + offset,
      end: t.end + offset,
      bbox: { x: x0, y: b.y, w: Math.max(1, x1 - x0), h: b.h },
      bold: undefined,
    };
  });
}

/**
 * Style d'origine de chaque mot d'un bloc (gras, couleur) : le bloc garde ces
 * styles à l'édition au lieu de tout passer dans le style du premier mot.
 * `parts` : [{ line, offset }] (offset = position de la ligne dans edit.text).
 * @param {EditEnv} env
 */
export function applyOriginalStyles(edit, parts, env) {
  if (!env?.ready) return edit;
  const base = { bold: !!edit.bold, italic: !!edit.italic, color: edit.color || '#111827' };
  const tokens = [];
  for (const { line, offset } of parts) {
    const toks = lineWordTokens(line, offset, env);
    const lineBold = typeof line.bold === 'boolean' ? line.bold : base.bold;
    for (const t of toks) {
      const sampled = t.bbox && !line.color ? env.sampleColors(t.bbox) : null;
      // Couleur lue dans le PDF quand elle est connue : elle ne change pas à la sélection.
      const fg = line.color || (sampled?.found ? sampled.fg : base.color);
      tokens.push({
        start: t.start,
        end: t.end,
        bold: line.source === 'ocr' && typeof t.bold === 'boolean' ? t.bold : lineBold,
        italic: !!line.italic,
        color: fg,
      });
    }
  }
  if (tokens.length < 2) return edit;
  // Couleurs : un mot fin ou une ponctuation paraît plus clair (anticrénelage) sans
  // changer d'encre. Une couleur est « la même encre » si elle se trouve entre le
  // fond et la couleur de référence (même teinte, contraste moindre).
  const bgHex = edit.bg && edit.bg !== 'none' ? edit.bg : '#ffffff';
  const sameInk = (c, ref) => {
    const B = U.hexToRgb01(bgHex);
    const C = U.hexToRgb01(c);
    const R = U.hexToRgb01(ref);
    const v = [(C.r - B.r) * 255, (C.g - B.g) * 255, (C.b - B.b) * 255];
    const r = [(R.r - B.r) * 255, (R.g - B.g) * 255, (R.b - B.b) * 255];
    const rr = r[0] * r[0] + r[1] * r[1] + r[2] * r[2];
    if (rr < 1) return colorDistance(c, ref) < 40;
    const t = (v[0] * r[0] + v[1] * r[1] + v[2] * r[2]) / rr;
    const perp = Math.hypot(v[0] - t * r[0], v[1] - t * r[1], v[2] - t * r[2]);
    return t > 0.2 && t < 1.6 && perp < 45;
  };
  const inkStrength = (c) => colorDistance(c, bgHex);
  const groups = [{ color: base.color, members: [] }];
  for (const t of tokens) {
    let g = groups.find((x) => sameInk(t.color, x.color));
    if (!g) {
      g = { color: t.color, members: [] };
      groups.push(g);
    }
    g.members.push(t);
    // Représentant d'un groupe secondaire : sa nuance la plus marquée.
    if (g !== groups[0] && inkStrength(t.color) > inkStrength(g.color)) g.color = t.color;
  }
  for (const g of groups) for (const t of g.members) t.color = g.color;
  // Une ponctuation ou un mot d'un ou deux caractères isolé ne crée pas à lui seul une couleur.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.end - t.start > 2 || t.color === base.color) continue;
    const prev = tokens[i - 1]?.color;
    const next = tokens[i + 1]?.color;
    if (prev !== t.color && next !== t.color) t.color = prev || next || base.color;
  }
  const { runs, major } = runsFromTokens(edit.text, tokens, base);
  edit.bold = major.bold;
  edit.italic = major.italic;
  edit.color = major.color;
  edit.runs = runs;
  syncRuns(edit);
  return edit;
}

/** Mots OCR avec boîtes {x,y,w,h} exactes, dans l'ordre du texte ; null sinon. */
function exactWordBoxes(line) {
  if (!Array.isArray(line.words) || !line.words.length) return null;
  const text = String(line.text || '');
  const n = (text.match(/\S+/g) || []).length;
  const toks = lineWordTokens(line, 0, {});
  if (toks.length !== n || toks.length !== line.words.length) return null;
  const out = [];
  for (const t of toks) {
    const b = t.bbox;
    if (!b || !(b.w > 0) || !(b.h > 0) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return null;
    out.push({ start: t.start, end: t.end, bbox: { x: b.x, y: b.y, w: b.w, h: b.h } });
  }
  return out;
}

/**
 * Bloc modifiable d'une ligne d'origine.
 * @param {EditEnv} env
 */
export function buildEditFromLine(line, pageNo, env) {
  const sampledColors = env.sampleColors(line.bbox);
  const bg = sampledColors.bg;
  // Texte natif : la couleur d'origine du PDF, pas celle d'un pixel de l'aperçu.
  const fg = line.color && !env.scanStyle && line.source !== 'ocr' && !line.hiddenLayer ? line.color : sampledColors.fg;
  const scanStyle = env.scanStyle || null;
  const edit = {
    id: env.uid('edit'),
    page: pageNo,
    kind: 'edit',
    lineId: line.id,
    source: line.source || 'pdf',
    hiddenLayer: !!line.hiddenLayer,
    bbox: { ...line.bbox },
    baseline: line.baseline,
    originalText: line.text,
    text: line.text,
    font: scanStyle ? scanStyle.font : line.font || 'Helvetica',
    // Scan : la taille se cale sur la largeur réelle de la ligne et ne dépasse
    // jamais la hauteur visible du texte (sinon l'écriture grossit à l'édition).
    size: U.clamp(
      Math.round(
        Math.min(
          scanStyle ? scanStyle.size || (line.fontSize || 12) * scanStyle.scale : line.fontSize || 12,
          scanStyle ? Math.max(4, line.bbox.h * 1.5) : Infinity
        ) * 2
      ) / 2,
      4,
      120
    ),
    bold: scanStyle ? scanStyle.bold : !!line.bold,
    italic: !!line.italic,
    underline: false,
    ...(scanStyle?.charSpacing ? { charSpacing: scanStyle.charSpacing } : {}),
    align: line.align || 'left',
    lineHeight: 1.16,
    color: fg,
    bg,
    fit: !!scanStyle,
    confidence: typeof line.confidence === 'number' ? line.confidence : undefined,
  };
  // Boîtes exactes des mots d'origine (mots OCR) : permettent l'édition différentielle.
  const exact = exactWordBoxes(line);
  if (exact) {
    edit.origWords = exact;
    edit.origLineBBox = { ...line.bbox };
  }
  return applyOriginalStyles(edit, [{ line: scanStyle && typeof line.bold !== 'boolean' ? { ...line, bold: scanStyle.bold } : line, offset: 0 }], env);
}

/**
 * Bloc modifiable d'un paragraphe d'origine (sans les coupures de ligne, calculées
 * ensuite par l'appelant, qui mesure à l'écran).
 * @param {EditEnv} env
 */
export function buildEditFromParagraph(unit, pageNo, env) {
  const sampledColors = env.sampleColors(unit.bbox);
  const bg = sampledColors.bg;
  const knownColor = unit.lines.every((l) => l.color && l.color === unit.lines[0].color) ? unit.lines[0].color : null;
  const fg = knownColor && !env.scanStyle && unit.source !== 'ocr' && !unit.hiddenLayer ? knownColor : sampledColors.fg;
  const scanStyle = env.scanStyle || null;
  const firstLine = unit.lines[0];
  const font = scanStyle ? scanStyle.font : unit.font || 'Helvetica';
  const rawSize = scanStyle
    ? Math.min(scanStyle.size || (unit.fontSize || 12) * scanStyle.scale, Math.max(4, firstLine.bbox.h * 1.5))
    : unit.fontSize || 12;
  const { size, lineHeight: pitchLineHeight } = paragraphMetrics(unit, { size: rawSize, scan: !!scanStyle });
  const bold = scanStyle ? scanStyle.bold : !!unit.bold;
  const italic = !!unit.italic;
  const align = unit.align || 'left';

  // S'assure que la largeur du cadre accueille les lignes d'origine sans coupure parasite initiale,
  // sans élargir inutilement un bloc justifié, centré ou aligné à droite.
  let minWidthPt = unit.bbox.w;
  try {
    if (typeof env.measureText === 'function') {
      for (const l of unit.lines) {
        const lw = env.measureText(font, italic, bold, size, l.text.trim());
        if (lw > unit.bbox.w) minWidthPt = Math.max(minWidthPt, lw + 1);
      }
    }
  } catch {
    /* mesure facultative */
  }
  const pageW = Number(env.pageWidth) || unit.bbox.x + unit.bbox.w + 12;
  let finalX = unit.bbox.x;
  let finalW = Math.min(Math.max(8, pageW - 12), Math.max(unit.bbox.w, minWidthPt));
  if (finalW > unit.bbox.w) {
    const dw = finalW - unit.bbox.w;
    if (align === 'right') finalX = Math.max(6, unit.bbox.x - dw);
    else if (align === 'center') finalX = Math.max(6, unit.bbox.x - dw / 2);
  }
  if (finalX + finalW > pageW - 6) {
    finalW = Math.max(8, pageW - finalX - 6);
  }

  const edit = {
    id: env.uid('edit'),
    page: pageNo,
    kind: 'edit',
    lineId: unit.id,
    lineIds: [...unit.lineIds],
    paragraph: true,
    wrap: true,
    fit: false,
    source: unit.source || 'pdf',
    hiddenLayer: !!unit.hiddenLayer,
    bbox: { ...unit.bbox, x: finalX, w: finalW },
    origBbox: { ...unit.bbox },
    origBboxes: unit.origBboxes.map((b) => ({ ...b })),
    baseline: unit.baseline,
    originalText: unit.text,
    text: unit.text,
    font,
    size,
    bold,
    italic,
    underline: false,
    ...(scanStyle?.charSpacing && unit.lines.length === 1 ? { charSpacing: scanStyle.charSpacing } : {}),
    align,
    ...(unit.firstIndent > 0 && finalX === unit.bbox.x ? { indent: unit.firstIndent } : {}),
    lineHeight: pitchLineHeight,
    color: fg,
    bg,
    confidence: typeof unit.confidence === 'number' ? unit.confidence : undefined,
  };
  // Position de chaque ligne d'origine dans le texte du paragraphe (lignes jointes par un espace).
  const parts = [];
  let off = 0;
  for (const l of unit.lines) {
    const t = l.text.trim();
    const at = unit.text.indexOf(t, off);
    if (at < 0) break;
    parts.push({ line: { ...l, text: t, bold: typeof l.bold === 'boolean' ? l.bold : bold }, offset: at });
    off = at + t.length;
  }
  if (parts.length === unit.lines.length) applyOriginalStyles(edit, parts, env);
  return edit;
}
