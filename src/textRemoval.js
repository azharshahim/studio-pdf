/**
 * Suppression réelle du texte d'origine dans les flux de contenu PDF.
 *
 * Principe : on décode le flux de contenu de la page, on suit l'état du texte
 * (matrices `Tm`/`Td`, taille de police, transformations `cm`) et on repère les
 * opérateurs d'affichage (`Tj`, `TJ`, `'`, `"`). Tout opérateur dont l'emprise
 * tombe dans une zone éditée est retiré du flux : le texte n'est alors plus
 * extractible, au lieu d'être simplement recouvert d'un rectangle.
 *
 * Le procédé est volontairement prudent :
 * - si le flux utilise un filtre non géré ou un objet de formulaire (XObject),
 *   la page est signalée comme non traitée et l'appelant retombe sur le masque ;
 * - si un opérateur semble couvrir beaucoup plus que la ligne éditée
 *   (paragraphe entier), on abandonne aussi pour ne pas effacer du texte voisin.
 */

import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
} from 'pdf-lib';

const WS = new Set(['\0', '\t', '\n', '\f', '\r', ' ']);
const DELIM = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);

const isWs = (c) => WS.has(c);
const isDelim = (c) => DELIM.has(c);

/** Décodage latin-1 : chaque octet devient un caractère, sans perte. */
function bytesToLatin1(bytes) {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return out;
}

function latin1ToBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

/** Tokenise un flux de contenu en conservant les positions exactes. */
export function tokenizeContent(src) {
  const tokens = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (c === '%') {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }
    if (isWs(c)) {
      i++;
      continue;
    }
    const start = i;

    if (c === '(') {
      // chaîne littérale : gérer les parenthèses imbriquées et les échappements
      let depth = 1;
      i++;
      while (i < n && depth > 0) {
        const ch = src[i];
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        i++;
      }
      tokens.push({ type: 'string', start, end: i });
      continue;
    }
    if (c === '<' && src[i + 1] === '<') {
      i += 2;
      tokens.push({ type: 'dictOpen', start, end: i });
      continue;
    }
    if (c === '>' && src[i + 1] === '>') {
      i += 2;
      tokens.push({ type: 'dictClose', start, end: i });
      continue;
    }
    if (c === '<') {
      i++;
      while (i < n && src[i] !== '>') i++;
      i = Math.min(n, i + 1);
      tokens.push({ type: 'string', start, end: i });
      continue;
    }
    if (c === '[') {
      i++;
      tokens.push({ type: 'arrOpen', start, end: i });
      continue;
    }
    if (c === ']') {
      i++;
      tokens.push({ type: 'arrClose', start, end: i });
      continue;
    }
    if (c === '/') {
      i++;
      while (i < n && !isWs(src[i]) && !isDelim(src[i])) i++;
      tokens.push({ type: 'name', start, end: i });
      continue;
    }

    i++;
    while (i < n && !isWs(src[i]) && !isDelim(src[i])) i++;
    const word = src.slice(start, i);
    const isNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word);
    tokens.push({
      type: isNumber ? 'number' : 'operator',
      start,
      end: i,
      value: isNumber ? Number(word) : word,
    });
    if (!isNumber && word === 'ID') {
      // Image en ligne (BI … ID <octets> EI) : les octets ne sont pas du contenu. On les saute
      // d'un bloc jusqu'à EI (entouré de blanc), sans les tokeniser (parenthèses, Tj parasites).
      const dataStart = i + 1; // un seul blanc sépare ID des données
      let ei = -1;
      for (let k = dataStart; k < n - 1; k++) {
        if (src[k] === 'E' && src[k + 1] === 'I' && (k === dataStart || isWs(src[k - 1])) && (k + 2 >= n || isWs(src[k + 2]))) {
          ei = k;
          break;
        }
      }
      if (ei >= 0) {
        if (ei > dataStart) tokens.push({ type: 'inlineData', start: dataStart, end: ei });
        i = ei;
      }
    }
  }
  return tokens;
}

/** Nombre de caractères approximatif d'une chaîne PDF (littérale ou hex). */
function stringLength(raw) {
  if (!raw) return 0;
  if (raw.startsWith('<')) {
    const hex = raw.slice(1, -1).replace(/[^0-9a-fA-F]/g, '');
    return Math.ceil(hex.length / 2);
  }
  let count = 0;
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      count++;
      continue;
    }
    const next = raw[i + 1];
    if (/[0-7]/.test(next)) {
      // octal jusqu'à 3 chiffres
      let j = i + 1;
      let digits = 0;
      while (j < raw.length - 1 && digits < 3 && /[0-7]/.test(raw[j])) {
        j++;
        digits++;
      }
      i = j - 1;
    } else {
      i++;
    }
    count++;
  }
  return count;
}

const identity = () => [1, 0, 0, 1, 0, 0];

/** Multiplie deux matrices PDF (convention ligne : point × matrice). */
function multiply(m, n) {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

function applyMatrix(m, x, y) {
  return { x: x * m[0] + y * m[2] + m[4], y: x * m[1] + y * m[3] + m[5] };
}

/**
 * Vrai si le segment [x0,x1] à la hauteur y croise réellement la boîte éditée.
 * Un simple contact (le mot suivant commence là où la zone s'arrête) ne compte
 * pas : sinon la ligne voisine serait traitée avec la ligne éditée.
 */
function segmentHitsBox(x0, x1, y, box, fontSize) {
  const padY = Math.max(1, fontSize * 0.1);
  if (y < box.y - padY || y > box.y + box.h + padY) return false;
  const lo = Math.min(x0, x1);
  const hi = Math.max(x0, x1);
  const overlap = Math.min(hi, box.x + box.w + 1) - Math.max(lo, box.x - 1);
  if (overlap <= 0) return false;
  return overlap >= Math.max(0.8, 0.25 * Math.min(hi - lo, box.w));
}

/* ------------------------------------------------------------------ */
/* Largeurs réelles des glyphes (polices simples et Type0 Identity-H)   */
/* ------------------------------------------------------------------ */

/** Octets d'une chaîne PDF littérale ou hexadécimale. */
export function decodePdfString(raw) {
  const out = [];
  if (!raw) return out;
  if (raw[0] === '<') {
    let hex = raw.slice(1, -1).replace(/[^0-9a-fA-F]/g, '');
    if (hex.length % 2) hex += '0';
    for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
    return out;
  }
  const body = raw.slice(1, -1);
  const esc = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== '\\') {
      out.push(ch.charCodeAt(0) & 0xff);
      continue;
    }
    const next = body[i + 1];
    if (next === undefined) break;
    if (/[0-7]/.test(next)) {
      let j = i + 1;
      let v = '';
      while (j < body.length && v.length < 3 && /[0-7]/.test(body[j])) v += body[j++];
      out.push(parseInt(v, 8) & 0xff);
      i = j - 1;
    } else if (next === '\n') {
      i += 1;
    } else if (next === '\r') {
      i += body[i + 2] === '\n' ? 2 : 1;
    } else {
      out.push(next in esc ? esc[next] : next.charCodeAt(0) & 0xff);
      i += 1;
    }
  }
  return out;
}

const hex2 = (n) => n.toString(16).padStart(2, '0');

function numberAt(context, arr, i) {
  const v = context.lookup(arr.get(i));
  return v instanceof PDFNumber ? v.asNumber() : 0;
}

/**
 * Largeurs des glyphes d'une police du dictionnaire de ressources de la page.
 * @returns {{bytes:number, width:(code:number)=>number}|null} largeur en 1/1000 em ;
 *   null si la police n'a pas de largeurs exploitables (le repli estimé s'applique).
 */
export function fontWidthsFor(context, fontDict) {
  try {
    if (!(fontDict instanceof PDFDict)) return null;
    const subtype = fontDict.get(PDFName.of('Subtype'))?.toString();
    if (subtype === '/Type0') {
      const enc = fontDict.get(PDFName.of('Encoding'))?.toString();
      if (enc !== '/Identity-H' && enc !== '/Identity-V') return null;
      const desc = context.lookup(fontDict.get(PDFName.of('DescendantFonts')));
      const cid = desc instanceof PDFArray ? context.lookup(desc.get(0)) : null;
      if (!(cid instanceof PDFDict)) return null;
      const dwObj = context.lookup(cid.get(PDFName.of('DW')));
      const dw = dwObj instanceof PDFNumber ? dwObj.asNumber() : 1000;
      const map = new Map();
      const w = context.lookup(cid.get(PDFName.of('W')));
      if (w instanceof PDFArray) {
        for (let i = 0; i < w.size(); ) {
          const first = numberAt(context, w, i);
          const second = context.lookup(w.get(i + 1));
          if (second instanceof PDFArray) {
            for (let k = 0; k < second.size(); k++) map.set(first + k, numberAt(context, second, k));
            i += 2;
          } else {
            const last = second instanceof PDFNumber ? second.asNumber() : first;
            const width = numberAt(context, w, i + 2);
            if (last - first > 70000) return null;
            for (let c = first; c <= last; c++) map.set(c, width);
            i += 3;
          }
        }
      }
      return { bytes: 2, width: (code) => (map.has(code) ? map.get(code) : dw) };
    }
    if (subtype === '/Type1' || subtype === '/TrueType' || subtype === '/MMType1') {
      const first = context.lookup(fontDict.get(PDFName.of('FirstChar')));
      const widths = context.lookup(fontDict.get(PDFName.of('Widths')));
      if (!(first instanceof PDFNumber) || !(widths instanceof PDFArray)) return null;
      const f = first.asNumber();
      const descriptor = context.lookup(fontDict.get(PDFName.of('FontDescriptor')));
      const mwObj = descriptor instanceof PDFDict ? context.lookup(descriptor.get(PDFName.of('MissingWidth'))) : null;
      const missing = mwObj instanceof PDFNumber ? mwObj.asNumber() : 0;
      return {
        bytes: 1,
        width: (code) => {
          const i = code - f;
          return i >= 0 && i < widths.size() ? numberAt(context, widths, i) : missing;
        },
      };
    }
  } catch {
    /* police illisible : repli estimé */
  }
  return null;
}

/**
 * Retire le texte situé dans `boxes` du flux `src`.
 *
 * Quand les largeurs de la police sont connues (`resolveFont`), le retrait est
 * exact, glyphe par glyphe : seuls les caractères placés dans la zone éditée
 * disparaissent, le reste de la ligne ne bouge pas (un décalage équivalent est
 * conservé à la place du texte retiré). Sinon, l'opérateur entier est retiré
 * d'après une largeur estimée, et abandonné s'il déborde trop de la zone.
 *
 * @param {string} src
 * @param {Array<{x:number,y:number,w:number,h:number}>} boxes
 * @param {((fontName:string) => ({bytes:number,width:(code:number)=>number}|null))|null} [resolveFont]
 * @returns {{ content: string, removed: number, skipped: boolean, boxes: Set<object> }}
 */
export function removeTextFromContent(src, boxes, resolveFont = null) {
  const removedBoxes = new Set();
  if (!boxes.length) return { content: src, removed: 0, skipped: false, boxes: removedBoxes };
  const tokens = tokenizeContent(src);

  let ctm = identity();
  let tm = identity();
  let lm = identity();
  // État graphique empilé par q/Q (le texte en fait partie).
  let fontSize = 12;
  let fontInfo = null;
  let leading = 0;
  let hScale = 1;
  let tc = 0;
  let tw = 0;
  const stack = [];
  let removed = 0;
  let skipped = false;
  const skippedBoxes = new Set();
  const ranges = [];

  let operandStart = 0;
  let operands = [];

  const currentBox = (x0, x1, y) => boxes.find((b) => segmentHitsBox(x0, x1, y, b, fontSize));
  const advanceTm = (dx) => {
    tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + dx * tm[0], tm[5] + dx * tm[1]];
  };
  const fmt = (n) => (Math.round(n * 1000) / 1000).toString();

  /** Texte de remplacement : retour à la ligne éventuel + décalage pur. */
  const lineMovePrefix = (op, nums) => {
    if (op === "'") return 'T*\n';
    if (op === '"') return `${fmt(nums[nums.length - 2] ?? 0)} Tw ${fmt(nums[nums.length - 1] ?? 0)} Tc T*\n`;
    return '';
  };

  /** Retrait exact, glyphe par glyphe. Retourne false si la police n'est pas connue. */
  const showExact = (op, nums, rangeStart, rangeEnd) => {
    const f = fontInfo;
    if (!f || !(fontSize > 0)) return false;
    const items = [];
    const pushString = (raw) => {
      const bytes = decodePdfString(raw);
      if (f.bytes === 2) {
        for (let i = 0; i + 1 < bytes.length; i += 2) items.push({ code: (bytes[i] << 8) | bytes[i + 1] });
      } else {
        for (const c of bytes) items.push({ code: c });
      }
    };
    if (op === 'TJ') {
      let inside = false;
      for (const t of operands) {
        if (t.type === 'arrOpen') inside = true;
        else if (t.type === 'arrClose') inside = false;
        else if (inside && t.type === 'string') pushString(src.slice(t.start, t.end));
        else if (inside && t.type === 'number') items.push({ kern: t.value });
      }
    } else {
      const raw = operands.filter((t) => t.type === 'string').pop();
      if (raw) pushString(src.slice(raw.start, raw.end));
    }

    // Positions des glyphes dans l'espace de la page.
    const effFs = fontSize * Math.hypot(tm[2], tm[3]) * Math.hypot(ctm[2], ctm[3]);
    const pad = Math.max(1, effFs * 0.1);
    const at = (x) => applyMatrix(ctm, tm[4] + x * hScale * tm[0], tm[5] + x * hScale * tm[1]);
    let xt = 0;
    let hitBox = null;
    const hit = [];
    for (const it of items) {
      if (it.kern !== undefined) {
        it.adv = (-it.kern / 1000) * fontSize;
        xt += it.adv;
        hit.push(null);
        continue;
      }
      const w = (f.width(it.code) / 1000) * fontSize;
      it.adv = w + tc + (f.bytes === 1 && it.code === 32 ? tw : 0);
      const p0 = at(xt);
      const p1 = at(xt + w);
      const mid = (p0.x + p1.x) / 2;
      const b = boxes.find((bx) => p0.y >= bx.y - pad && p0.y <= bx.y + bx.h + pad && mid >= bx.x - 1 && mid <= bx.x + bx.w + 1);
      hit.push(b || null);
      if (b) hitBox = b;
      xt += it.adv;
    }
    const total = xt;

    if (hitBox) {
      const parts = [];
      let codes = [];
      let pending = 0;
      const flushPending = () => {
        if (Math.abs(pending) > 1e-9) {
          if (codes.length) {
            parts.push(`<${codes.map((c) => (f.bytes === 2 ? hex2(c >> 8) + hex2(c & 255) : hex2(c))).join('')}>`);
            codes = [];
          }
          parts.push(fmt((-pending * 1000) / fontSize));
          pending = 0;
        }
      };
      items.forEach((it, i) => {
        if (it.kern !== undefined || hit[i]) {
          pending += it.adv;
          return;
        }
        flushPending();
        codes.push(it.code);
      });
      flushPending();
      if (codes.length) parts.push(`<${codes.map((c) => (f.bytes === 2 ? hex2(c >> 8) + hex2(c & 255) : hex2(c))).join('')}>`);
      ranges.push({
        start: rangeStart,
        end: rangeEnd,
        text: `${lineMovePrefix(op, nums)}[${parts.join(' ')}] TJ`,
      });
      for (const b of hit) if (b) removedBoxes.add(b);
      removed++;
    }
    advanceTm(total * hScale);
    return true;
  };

  const showText = (op, nums, charCount, kerning, rangeStart, rangeEnd) => {
    if (!charCount) return;
    // Largeur approx. en points : moyenne de 0,5 em (0,6 pour le monospace).
    const avg = 0.5;
    const width = Math.max(0, charCount * fontSize * avg * hScale + kerning);
    const origin = applyMatrix(ctm, tm[4], tm[5]);
    const endPoint = applyMatrix(ctm, tm[4] + width * tm[0], tm[5] + width * tm[1]);
    const box = currentBox(origin.x, endPoint.x, origin.y);
    if (!box) {
      advanceTm(width);
      return;
    }
    // Garde-fou : si l'opérateur couvre beaucoup plus large que la zone,
    // il contient probablement du texte voisin → on n'y touche pas.
    if (width > box.w * 1.9 + 26) {
      skipped = true;
      skippedBoxes.add(box);
      advanceTm(width);
      return;
    }
    // Le texte retiré laisse un décalage de même largeur, pour que la suite de
    // la ligne ne se décale pas vers la gauche.
    const shift = fontSize > 0 && hScale > 0 ? fmt((-(width / hScale) * 1000) / fontSize) : '0';
    ranges.push({ start: rangeStart, end: rangeEnd, text: `${lineMovePrefix(op, nums)}[${shift}] TJ` });
    removedBoxes.add(box);
    removed++;
    advanceTm(width);
  };

  for (const token of tokens) {
    if (token.type !== 'operator') {
      operands.push(token);
      continue;
    }

    const op = token.value;
    const n = operands.filter((t) => t.type === 'number').map((t) => t.value);
    const strings = operands.filter((t) => t.type === 'string');

    switch (op) {
      case 'q':
        stack.push({ ctm: [...ctm], fontSize, fontInfo, leading, hScale, tc, tw });
        break;
      case 'Q': {
        const top = stack.pop();
        if (top) ({ ctm, fontSize, fontInfo, leading, hScale, tc, tw } = top);
        break;
      }
      case 'cm':
        if (n.length >= 6) ctm = multiply(n.slice(-6), ctm);
        break;
      case 'BT':
        tm = identity();
        lm = identity();
        break;
      case 'Tf': {
        if (n.length) fontSize = Math.abs(n[n.length - 1]) || 12;
        const nameTok = operands.find((t) => t.type === 'name');
        fontInfo = nameTok && resolveFont ? resolveFont(src.slice(nameTok.start, nameTok.end)) : null;
        break;
      }
      case 'TL':
        if (n.length) leading = n[n.length - 1];
        break;
      case 'Tc':
        if (n.length) tc = n[n.length - 1];
        break;
      case 'Tw':
        if (n.length) tw = n[n.length - 1];
        break;
      case 'Tz':
        if (n.length) hScale = n[n.length - 1] / 100;
        break;
      case 'Tm':
        if (n.length >= 6) {
          tm = n.slice(-6);
          lm = [...tm];
        }
        break;
      case 'Td':
      case 'TD':
        if (n.length >= 2) {
          const tx = n[n.length - 2];
          const ty = n[n.length - 1];
          lm = multiply([1, 0, 0, 1, tx, ty], lm);
          tm = [...lm];
          if (op === 'TD') leading = -ty;
        }
        break;
      case 'T*':
        lm = multiply([1, 0, 0, 1, 0, -leading], lm);
        tm = [...lm];
        break;
      case 'Tj': {
        if (showExact(op, n, operandStart, token.end)) break;
        const raw = strings.pop();
        const count = raw ? stringLength(src.slice(raw.start, raw.end)) : 0;
        showText(op, n, count, 0, operandStart, token.end);
        break;
      }
      case "'":
      case '"': {
        if (op === '"' && n.length >= 2) {
          tw = n[n.length - 2];
          tc = n[n.length - 1];
        }
        lm = multiply([1, 0, 0, 1, 0, -leading], lm);
        tm = [...lm];
        if (showExact(op, n, operandStart, token.end)) break;
        const raw = strings.pop();
        const count = raw ? stringLength(src.slice(raw.start, raw.end)) : 0;
        showText(op, n, count, 0, operandStart, token.end);
        break;
      }
      case 'TJ': {
        if (showExact(op, n, operandStart, token.end)) break;
        // additionne longueurs de chaînes et crénages (nombres négatifs → avance)
        let count = 0;
        let kerning = 0;
        let inside = false;
        for (const t of operands) {
          if (t.type === 'arrOpen') inside = true;
          else if (t.type === 'arrClose') inside = false;
          else if (inside && t.type === 'string') {
            const raw = src.slice(t.start, t.end);
            let len = stringLength(raw);
            // chaînes CID (2 octets par glyphe) : on divise par deux
            if (!raw.startsWith('<')) {
              const inner = raw.slice(1, -1);
              const high = [...inner].filter((ch) => ch.charCodeAt(0) > 127).length;
              if (inner.length && high / inner.length > 0.7) len = Math.ceil(len / 2);
            } else {
              const hex = raw.slice(1, -1).replace(/[^0-9a-fA-F]/g, '');
              if (hex.length >= 4 && hex.length % 4 === 0) len = Math.ceil(len / 2);
            }
            count += len;
          } else if (inside && t.type === 'number') {
            kerning += (-t.value / 1000) * fontSize * hScale;
          }
        }
        showText(op, n, count, kerning, operandStart, token.end);
        break;
      }
      default:
        break;
    }

    operands = [];
    operandStart = token.end;
  }

  // Zones où un opérateur trop large a été laissé en place : le masque de secours
  // doit les couvrir, même si d'autres opérateurs y ont été retirés.
  for (const b of skippedBoxes) removedBoxes.delete(b);

  if (!ranges.length) return { content: src, removed: 0, skipped, boxes: new Set() };

  ranges.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const r of ranges) {
    if (r.start < cursor) continue;
    out += `${src.slice(cursor, r.start)}${r.text ?? ''}\n`;
    cursor = r.end;
  }
  out += src.slice(cursor);
  return { content: out, removed: ranges.length, skipped, boxes: removedBoxes };
}

/**
 * Applique la suppression à toutes les pages comportant des modifications.
 * @param {import('pdf-lib').PDFDocument} pdfDoc
 * @param {Map<number, Array>} editsByPage
 * @returns {Map<number, Set<object>>} pages traitées → boîtes réellement retirées
 */
export function removeTextInBBoxes(pdfDoc, editsByPage) {
  const done = new Map();
  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();

  for (const [pageNo, edits] of editsByPage) {
    const page = pages[pageNo - 1];
    if (!page) continue;
    const boxes = edits
      .filter((e) => e.kind !== 'add' && e.bbox && e.bbox.w > 0 && e.bbox.h > 0)
      .flatMap((e) =>
        Array.isArray(e.origBboxes) && e.origBboxes.length
          ? e.origBboxes.filter((b) => b && b.w > 0 && b.h > 0)
          : [e.origBbox || e.bbox]
      );
    if (!boxes.length) continue;

    try {
      const contentsRef = page.node.get(PDFName.of('Contents'));
      if (!contentsRef) continue;
      const contents = context.lookup(contentsRef);
      const streams = [];
      if (contents instanceof PDFArray) {
        for (let i = 0; i < contents.size(); i++) {
          const s = context.lookup(contents.get(i));
          if (s) streams.push(s);
        }
      } else if (contents) {
        streams.push(contents);
      }
      if (!streams.length) continue;

      let source = '';
      for (const stream of streams) {
        if (!(stream instanceof PDFRawStream)) throw new Error('flux non brut');
        source += `${bytesToLatin1(decodePDFRawStream(stream).decode())}\n`;
      }

      const fontsDict = page.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
      const cache = new Map();
      const resolveFont = (name) => {
        if (!fontsDict) return null;
        if (!cache.has(name)) {
          const key = PDFName.of(name.slice(1).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
          cache.set(name, fontWidthsFor(context, fontsDict.lookupMaybe(key, PDFDict)));
        }
        return cache.get(name);
      };
      const result = removeTextFromContent(source, boxes, resolveFont);
      if (!result.removed) continue;

      const newStream = context.flateStream(latin1ToBytes(result.content));
      page.node.set(PDFName.of('Contents'), context.register(newStream));
      done.set(pageNo, result.boxes);
    } catch (err) {
      console.warn(`[textRemoval] page ${pageNo} non traitée`, err);
    }
  }
  return done;
}
