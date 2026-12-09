import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { assetUrl } from './utils.js';
import { matchCatalogByName } from './fonts.js';
import { resolveFontFamily } from './fontMatch.js';
import { isAmountContinuation } from './ocrGrouping.js';

// Le build `legacy` de pdf.js inclut les polyfills (Promise.try,
// Map#getOrInsertComputed…) nécessaires aux navigateurs un peu anciens.
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const PDF_OPTS = {
  cMapUrl: assetUrl('pdfjs/cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: assetUrl('pdfjs/standard_fonts/'),
  wasmUrl: assetUrl('pdfjs/wasm/'),
  fontExtraProperties: true, // garde le vrai nom de la police (Times, Calibri…) pour retrouver la même
};

function mapFontFamily(family = '') {
  const f = String(family).toLowerCase();
  if (f.includes('mono')) return 'Courier';
  if (f.includes('serif') && !f.includes('sans')) return 'Times';
  return 'Helvetica';
}

/** Devine famille / graisse / style depuis le nom réel de la police. */
export function fontTraits(font, cssFamily = '') {
  const name = String(font?.name || '');
  const lower = name.toLowerCase();
  const bold =
    typeof font?.bold === 'boolean'
      ? font.bold
      : /bold|black|heavy|semibold|demi|extrabold/.test(lower);
  const italic =
    typeof font?.italic === 'boolean'
      ? font.italic
      : /italic|oblique/.test(lower);
  // Indications de pdf.js quand le nom ne dit rien (« g_d0_f1 ») : police à empattements ou à chasse fixe.
  const css = String(cssFamily).toLowerCase();
  const hint =
    font?.isMonospace || css.includes('mono')
      ? 'Courier'
      : font?.isSerifFont || (css.includes('serif') && !css.includes('sans'))
        ? 'Times'
        : 'Helvetica';
  const { family } = resolveFontFamily(name, matchCatalogByName, hint);
  return { family, bold, italic, name };
}

/** Distance entre deux couleurs « #rrggbb » (0 à ~441). */
function inkDistance(a, b) {
  const n = (h) => parseInt(String(h).slice(1), 16);
  const x = n(a);
  const y = n(b);
  return Math.hypot(((x >> 16) & 255) - ((y >> 16) & 255), ((x >> 8) & 255) - ((y >> 8) & 255), (x & 255) - (y & 255));
}

/** Nom de police sans préfixe de sous-ensemble (« ABCDEF+Arial » → « arial »). */
function baseFontName(name) {
  return String(name || '').replace(/^[A-Z]{6}\+/, '').toLowerCase();
}

/** Empreinte courte et déterministe (FNV-1a 32 bits, en base 36). */
function stableHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Sessions enregistrées avant les identifiants stables : remplace les anciens lineId (rang,
 * « p1-l12 ») par les identifiants actuels de la page. Idempotent.
 * @returns {number} nombre de modifications migrées
 */
export function migrateEditLineIds(edits, pageNo, lines) {
  const map = new Map();
  const current = new Set();
  for (const l of lines || []) {
    current.add(l.id);
    if (l.legacyId) map.set(l.legacyId, l.id);
  }
  const conv = (id) => (typeof id === 'string' && !current.has(id) && map.has(id) ? map.get(id) : id);
  let changed = 0;
  for (const e of edits || []) {
    if (!e || e.page !== pageNo || e.kind !== 'edit') continue;
    let touched = false;
    const lineId = conv(e.lineId);
    if (lineId !== e.lineId) {
      e.lineId = lineId;
      touched = true;
    }
    if (Array.isArray(e.lineIds)) {
      const ids = e.lineIds.map(conv);
      if (ids.some((id, i) => id !== e.lineIds[i])) {
        e.lineIds = ids;
        touched = true;
      }
    }
    if (touched) changed++;
  }
  return changed;
}

/** Regroupe les fragments de texte de pdf.js en lignes éditables. */
export function buildLines(items, styles, pageNo, fontMap = {}) {
  const raw = [];
  for (const it of items) {
    if (typeof it.str !== 'string' || !it.str.length) continue;
    const tr = it.transform;
    // On ignore le texte pivoté (rare, ex. titres verticaux)
    const rotated = Math.abs(tr[1]) > Math.abs(tr[0]) * 0.12 && Math.abs(tr[2]) > Math.abs(tr[3]) * 0.12;
    if (rotated) continue;
    const fontSize = Math.hypot(tr[2], tr[3]) || it.height || 10;
    const traits = fontMap[it.fontName];
    // Texte à l'envers dans l'espace du fichier (page /Rotate 180 dont le contenu est écrit
    // tête-bêche, typique des scans) : on le range dans le repère « à l'endroit » (x, y
    // opposés), où il se lit de gauche à droite, puis on remet les boîtes dans le repère du fichier.
    const flip = tr[0] < 0 && tr[3] < 0 && Math.abs(tr[1]) < Math.abs(tr[0]) * 0.12 && Math.abs(tr[2]) < Math.abs(tr[3]) * 0.12;
    raw.push({
      flip,
      str: it.str,
      x: flip ? -tr[4] : tr[4],
      baseline: flip ? -tr[5] : tr[5],
      width: it.width || 0,
      fontSize,
      hasEOL: !!it.hasEOL,
      fontId: it.fontName || null,
      fontFamily: styles?.[it.fontName]?.fontFamily || '',
      bold: !!traits?.bold,
      italic: !!traits?.italic,
      traitsKnown: !!traits,
      traitsFamily: traits?.family || '',
      traitsName: baseFontName(traits?.name),
      color: typeof it.color === 'string' ? it.color : null,
    });
  }

  raw.sort((a, b) => b.baseline - a.baseline || a.x - b.x);

  const out = [];
  let cur = null;
  const seenIds = new Map();

  const finalize = (line) => {
    const text = (line.mono ? line.text.replace(/\t/g, ' ') : line.text.replace(/\s+/g, ' ')).trim();
    if (!text) return;
    // Identifiant stable : dérivé de la position et du texte, pas du rang. Ajouter ou retirer
    // une ligne ailleurs ne décale plus les lineId des sessions enregistrées.
    const baseId = `p${pageNo}-s${stableHash(`${Math.round(line.x)}|${Math.round(line.baseline)}|${text}`)}`;
    const dup = seenIds.get(baseId) || 0;
    seenIds.set(baseId, dup + 1);
    out.push({
      id: dup ? `${baseId}-${dup + 1}` : baseId,
      legacyId: `p${pageNo}-l${out.length}`,
      text,
      x: line.x,
      y: line.baseline,
      width: line.width,
      fontSize: line.fontSize,
      fontFamily: line.fontFamily,
      fontId: line.fontId,
      bold: !!line.bold,
      italic: !!line.italic,
      traitsFamily: line.traitsFamily,
      traitsName: line.traitsName,
      color: line.color,
      flip: !!line.flip,
      hasEOL: line.hasEOL,
      justified: (line.justifiedSpaces || 0) >= 2,
    });
  };

  const close = () => {
    if (cur) finalize(cur);
    cur = null;
  };

  for (const it of raw) {
    if (!it.str.trim()) {
      if (
        cur &&
        it.str === ' ' &&
        Math.abs(it.baseline - cur.baseline) <= Math.max(1.4, cur.fontSize * 0.42) &&
        it.x - cur.endX <= Math.max(3, cur.fontSize * 0.35) &&
        it.width > 0 &&
        // Un « espace » large entre deux cellules d'un tableau (ex. 16 pt à corps 9)
        // n'est pas un espace entre mots : on ne le comble pas, sinon « 2388239 »,
        // « 12/02 » et « 12/02 » deviennent une seule ligne et se déforment à l'édition.
        (it.width <= Math.max(6, cur.fontSize * 1.5) ||
          // Un montant « 2147, » + « 48 € » séparé par un grand vide reste un seul montant.
          /\d[.,]$/.test(cur.text))
      ) {
        cur.bridgedSpace = {
          endX: it.x + it.width,
          width: it.width,
          wide: it.width > Math.max(6, cur.fontSize * 1.5),
        };
      }
      if (cur && it.hasEOL) close();
      continue;
    }
    const tol = Math.max(1.4, Math.min(it.fontSize, 48) * 0.42);
    // Changement de style au milieu d'une ligne (« N° SS » gras puis un numéro
    // normal) : un bloc par style, comme Acrobat, pour qu'éditer l'un ne
    // transforme pas l'autre (graisse, taille).
    const styleChange =
      !!cur &&
      cur.fontId !== it.fontId &&
      (!cur.traitsKnown ||
        !it.traitsKnown ||
        cur.bold !== it.bold ||
        cur.italic !== it.italic ||
        (!!cur.traitsFamily && !!it.traitsFamily && cur.traitsFamily !== it.traitsFamily) ||
        // Deux polices réellement différentes (même famille de substitution et même graisse,
        // mais « Arial » puis « Verdana ») : un cadre d'édition par police.
        (!!cur.traitsName && !!it.traitsName && cur.traitsName !== it.traitsName)) &&
      it.str.trim().length > 0;
    // Encre différente (libellé gris, valeur bleue) : un bloc chacun, comme pour un changement de police.
    const colorChange =
      !!cur &&
      !!cur.color &&
      !!it.color &&
      cur.color !== it.color &&
      inkDistance(cur.color, it.color) >= 40 &&
      it.str.trim().length > 0;
    const sizeChange = !!cur && Math.max(cur.fontSize, it.fontSize) / Math.max(0.1, Math.min(cur.fontSize, it.fontSize)) > 1.18;
    const bridged =
      !!cur?.bridgedSpace &&
      !styleChange &&
      !sizeChange &&
      (!cur.bridgedSpace.wide || /^\d/.test(it.str)) &&
      Math.abs(it.baseline - cur.baseline) <= tol &&
      Math.abs(it.x - cur.bridgedSpace.endX) <= Math.max(3, it.fontSize * 0.35);
    const amountCont =
      !!cur &&
      Math.abs(it.baseline - cur.baseline) <= tol &&
      !sizeChange &&
      isAmountContinuation(cur.text, it.str, it.x - cur.endX, it.fontSize);
    const effectiveGap = bridged ? Math.max(0, it.x - cur.bridgedSpace.endX) : cur ? it.x - cur.endX : 0;
    const startsNew =
      !cur ||
      cur.flip !== it.flip ||
      (!amountCont && (styleChange || colorChange)) ||
      sizeChange ||
      Math.abs(it.baseline - cur.baseline) > tol ||
      (!amountCont && effectiveGap > Math.max(6, it.fontSize * 1.05)) ||
      it.x < cur.x - Math.max(10, it.fontSize * 1.5);

    if (startsNew) {
      close();
      cur = {
        text: it.str,
        x: it.x,
        endX: it.x + it.width,
        width: it.width,
        baseline: it.baseline,
        fontSize: it.fontSize,
        fontFamily: it.fontFamily,
        fontId: it.fontId,
        bold: it.bold,
        italic: it.italic,
        traitsKnown: it.traitsKnown,
        traitsFamily: it.traitsFamily,
        traitsName: it.traitsName,
        color: it.color,
        flip: it.flip,
        hasEOL: it.hasEOL,
        justifiedSpaces: 0,
        bridgedSpace: null,
      };
    } else {
      const gap = it.x - cur.endX;
      const spaceMeasure = bridged ? cur.bridgedSpace.width : gap;
      if (spaceMeasure > it.fontSize * 0.36 && spaceMeasure <= it.fontSize * 3.2) {
        cur.justifiedSpaces = (cur.justifiedSpaces || 0) + 1;
      }
      cur.bridgedSpace = null;
      const needSpace =
        gap > Math.max(0.7, it.fontSize * 0.13) &&
        !/\s$/.test(cur.text) &&
        !/^\s/.test(it.str) &&
        !(/\d[.,]$/.test(cur.text) && /^\d/.test(it.str));
      // Police à chasse fixe : les colonnes alignées par espaces gardent leur nombre d'espaces.
      const mono = /courier|mono|consolas|menlo|typewriter/i.test(`${it.fontFamily} ${it.traitsFamily}`);
      const pad = needSpace ? (mono ? ' '.repeat(Math.max(1, Math.round(gap / (it.fontSize * 0.6)))) : ' ') : '';
      cur.text += pad + it.str;
      cur.mono = cur.mono || mono;
      // Couleurs différentes dans la ligne : on ne propose pas une seule couleur d'origine.
      if (cur.color !== it.color) cur.color = null;
      cur.endX = Math.max(cur.endX, it.x + it.width);
      cur.x = Math.min(cur.x, it.x);
      cur.width = cur.endX - cur.x;
      cur.baseline = Math.max(cur.baseline, it.baseline);
      cur.fontSize = Math.max(cur.fontSize, it.fontSize);
      cur.hasEOL = it.hasEOL;
      if (!cur.fontFamily && it.fontFamily) cur.fontFamily = it.fontFamily;
    }
    if (it.hasEOL) close();
  }
  close();

  // Conversion en objets « line » prêts pour l'édition
  return out.map((l) => {
    const fontSize = Math.max(4, l.fontSize);
    return {
      id: l.id,
      legacyId: l.legacyId,
      text: l.text,
      source: 'pdf',
      font: l.traitsFamily || mapFontFamily(l.fontFamily),
      bold: !!l.bold,
      italic: !!l.italic,
      fontId: l.fontId || null,
      ...(l.traitsName ? { fontName: l.traitsName } : {}),
      ...(l.color ? { color: l.color } : {}),
      traitsResolved: !!l.traitsFamily,
      fontSize,
      ...(l.flip
        ? {
            rot180: true,
            // Repère du fichier ; la ligne de base est celle d'un texte « à l'endroit » dans la
            // même boîte (c'est ce que l'éditeur et l'export retournent ensuite de 180°).
            baseline: -l.y - fontSize * 0.88 + fontSize * 0.26,
          }
        : { baseline: l.y }),
      ...(l.justified ? { justified: true } : {}),
      bbox: l.flip
        ? {
            x: -(l.x + Math.max(2, l.width)),
            y: -l.y - fontSize * 0.88,
            w: Math.max(2, l.width),
            h: fontSize * 1.14,
          }
        : {
            x: l.x,
            y: l.y - fontSize * 0.26,
            w: Math.max(2, l.width),
            h: fontSize * 1.14,
          },
    };
  });
}

const OP = pdfjsLib.OPS || {};

const mulCtm = (m, n) => [
  n[0] * m[0] + n[1] * m[2],
  n[0] * m[1] + n[1] * m[3],
  n[2] * m[0] + n[3] * m[2],
  n[2] * m[1] + n[3] * m[3],
  n[4] * m[0] + n[5] * m[2] + m[4],
  n[4] * m[1] + n[5] * m[3] + m[5],
];

/**
 * Vrai si le texte de la page n'est pas celui qu'on voit : couche de
 * reconnaissance cachée des scans, soit en mode « invisible » (3), soit
 * écrite sous une image qui recouvre la page, soit peinte avec une opacité de
 * remplissage nulle (anciens exports : setGState ca = 0). Sa police (souvent Courier)
 * n'a rien à voir avec ce qu'on voit sur l'image.
 * @param {number} pageArea surface de la page (en unités utilisateur)
 */
export function hasInvisibleText(fnArray = [], argsArray = [], ops = OP, pageArea = 0) {
  const shows = new Set([ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText]);
  const images = new Set([ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintJpegXObject].filter((x) => x !== undefined));
  let mode = 0;
  let alpha = 1;
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let visibleTextSeen = false;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === ops.save) stack.push({ mode, alpha, ctm });
    else if (fn === ops.restore) {
      const top = stack.pop();
      mode = top ? top.mode : 0;
      alpha = top ? top.alpha : 1;
      ctm = top ? top.ctm : [1, 0, 0, 1, 0, 0];
    } else if (fn === ops.transform) {
      const a = argsArray[i];
      if (a && a.length >= 6) ctm = mulCtm(ctm, a);
    } else if (fn === ops.setTextRenderingMode) mode = Number(argsArray[i]?.[0]) || 0;
    else if (ops.setGState !== undefined && fn === ops.setGState) {
      for (const [k, v] of argsArray[i]?.[0] || []) if (k === 'ca' && typeof v === 'number') alpha = v;
    } else if (shows.has(fn)) {
      if (mode === 3 || alpha === 0) return true;
      visibleTextSeen = true;
    } else if (images.has(fn) && pageArea > 0 && visibleTextSeen) {
      // Image qui recouvre l'essentiel de la page, dessinée après le texte.
      const cover = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]) / pageArea;
      if (cover >= 0.6) return true;
    }
  }
  return false;
}

/**
 * Couleur de remplissage de chaque affichage de texte (showText…) de la page, dans l'ordre
 * du flux de contenu. Elle vient du PDF lui-même : l'échantillonner sur l'image rendue
 * donne une teinte plus claire (anticrénelage des caractères fins).
 * @returns {Array<string|null>}
 */
export function textFillColors(fnArray = [], argsArray = [], ops = OP) {
  const shows = new Set([ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText]);
  const out = [];
  let fill = '#000000';
  const stack = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === ops.save) stack.push(fill);
    else if (fn === ops.restore) fill = stack.length ? stack.pop() : '#000000';
    else if (fn === ops.setFillRGBColor) {
      const a = argsArray[i]?.[0];
      fill = typeof a === 'string' && /^#[0-9a-f]{6}$/i.test(a) ? a.toLowerCase() : null;
    } else if (shows.has(fn)) {
      // Seuls les affichages qui portent du texte visible comptent : pdf.js ne rend pas les
      // espaces seuls comme des éléments de texte de la même façon.
      const glyphs = (argsArray[i]?.[0] || []).filter((g) => g && typeof g === 'object');
      if (glyphs.some((g) => String(g.unicode ?? '').trim())) out.push(fill);
    }
  }
  return out;
}

export class PdfEngine {
  constructor(bytes) {
    this.bytes = bytes;
    this.doc = null;
    this.numPages = 0;
    this.pageCache = new Map();
  }

  async load(password = '') {
    const task = pdfjsLib.getDocument({
      data: this.bytes,
      password: password || undefined,
      ...PDF_OPTS,
      isEvalSupported: false,
      useSystemFonts: true,
    });
    this.doc = await task.promise;
    this.numPages = this.doc.numPages;
    return this.doc;
  }

  async getPage(n) {
    if (!this.pageCache.has(n)) {
      const promise = this.doc.getPage(n);
      this.pageCache.set(n, promise);
    }
    return this.pageCache.get(n);
  }

  async getPageSize(n) {
    const page = await this.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    return { width: vp.width, height: vp.height, rotation: page.rotate || 0, view: page.view || null };
  }

  async getViewport(n, scale) {
    const page = await this.getPage(n);
    return page.getViewport({ scale });
  }

  async extractLines(n) {
    const page = await this.getPage(n);
    const tc = await page.getTextContent();
    const fontMap = {};
    const ids = new Set(tc.items.map((it) => it.fontName).filter(Boolean));
    for (const id of ids) {
      try {
        const font = page.commonObjs?.get(id);
        if (font) fontMap[id] = fontTraits(font, tc.styles?.[id]?.fontFamily);
      } catch {
        /* police pas encore chargée */
      }
    }
    let items = tc.items;
    try {
      const opList = await page.getOperatorList();
      const colors = textFillColors(opList.fnArray, opList.argsArray, OP);
      const textual = items.filter((it) => typeof it.str === 'string' && it.str.trim());
      // Une couleur par affichage de texte, dans le même ordre : on ne l'attache que si les
      // deux listes se correspondent exactement, sinon on garde l'échantillonnage à l'écran.
      if (colors.length && colors.length === textual.length) {
        const byItem = new Map(textual.map((it, i) => [it, colors[i]]));
        items = items.map((it) => (byItem.get(it) ? { ...it, color: byItem.get(it) } : it));
      }
    } catch {
      /* couleurs d'origine indisponibles : échantillonnage */
    }
    const lines = buildLines(items, tc.styles, n, fontMap);
    if (lines.length && (await this.pageHasHiddenText(page))) {
      // Texte caché d'un scan : on propose une police nette plutôt que Courier.
      for (const l of lines) {
        l.font = 'Helvetica';
        l.bold = false;
        l.italic = false;
        l.fontId = null;
        delete l.color; // la couche cachée n'a pas la couleur de ce qu'on voit
        delete l.fontName;
        l.traitsResolved = true;
        l.hiddenLayer = true;
      }
    }
    return lines;
  }

  async pageHasHiddenText(page) {
    try {
      const ops = await page.getOperatorList();
      const [x0, y0, x1, y1] = page.view || [0, 0, 0, 0];
      return hasInvisibleText(ops.fnArray, ops.argsArray, OP, Math.abs((x1 - x0) * (y1 - y0)));
    } catch {
      return false;
    }
  }

  /**
   * Dessine une page dans un canvas.
   * @returns {Promise<import('pdfjs-dist').PageViewport>}
   */
  async renderToCanvas(n, canvas, scale, dpr = 1, ctxOptions = {}) {
    const page = await this.getPage(n);
    const viewport = page.getViewport({ scale });
    const w = Math.max(1, Math.floor(viewport.width * dpr));
    const h = Math.max(1, Math.floor(viewport.height * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    const ctx = canvas.getContext('2d', ctxOptions);
    const task = page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      background: '#ffffff',
    });
    await task.promise;
    return viewport;
  }

  destroy() {
    try {
      // pdf.js 6 : la libération passe par la tâche de chargement ; 5.x : par le document.
      if (this.doc?.loadingTask?.destroy) this.doc.loadingTask.destroy();
      else this.doc?.destroy?.();
    } catch {
      /* ignore */
    }
    this.pageCache.clear();
  }
}

/** Rectangle PDF (x, y, w, h) → rectangle CSS dans le repère du viewport. */
export function pdfRectToViewportRect(bbox, viewport) {
  // pdf.js 6 a retiré convertToViewportRectangle : on convertit deux coins opposés.
  const [x1, y1] = viewport.convertToViewportPoint(bbox.x, bbox.y);
  const [x2, y2] = viewport.convertToViewportPoint(bbox.x + bbox.w, bbox.y + bbox.h);
  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}
