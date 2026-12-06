/**
 * Photos → PDF : chaque photo devient une page. Les images sont réduites,
 * éventuellement redressées (rotation) et améliorées (« document »), puis
 * encodées en JPEG avant d'être placées dans le PDF.
 */
import { PDFDocument } from 'pdf-lib';
import { enhanceContrast } from './imagePrep.js';

export const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

/**
 * Dimensions de page et rectangle de l'image (en points PDF), image centrée
 * et proportions gardées.
 * @param {number} imgW largeur de l'image (px)
 * @param {number} imgH hauteur de l'image (px)
 * @param {{size?: 'a4'|'letter'|'fit', margin?: number}} opts marge en points
 */
export function layoutPage(imgW, imgH, { size = 'a4', margin = 18 } = {}) {
  if (size === 'fit') {
    // Page à la taille de l'image (96 dpi → points), bornée pour rester lisible.
    const k = Math.min(1, 1400 / Math.max(imgW, imgH)) * 0.75;
    const w = Math.max(72, Math.round(imgW * k));
    const h = Math.max(72, Math.round(imgH * k));
    return { pageW: w, pageH: h, x: 0, y: 0, w, h };
  }
  let [pw, ph] = PAGE_SIZES[size] || PAGE_SIZES.a4;
  // Page paysage pour une photo en paysage.
  if (imgW > imgH) [pw, ph] = [ph, pw];
  const m = Math.max(0, margin);
  const availW = pw - m * 2;
  const availH = ph - m * 2;
  const k = Math.min(availW / imgW, availH / imgH);
  const w = imgW * k;
  const h = imgH * k;
  return { pageW: pw, pageH: ph, x: (pw - w) / 2, y: (ph - h) / 2, w, h };
}

function loadBitmap(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image-illisible'));
    };
    img.src = url;
  });
}

/** Image → canvas réduit (≤ maxSide px), orientation EXIF déjà appliquée par le navigateur. */
export async function fileToCanvas(file, maxSide = 2200) {
  const img = await loadBitmap(file);
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function rotateCanvas(canvas, quarterTurns = 1) {
  const q = ((quarterTurns % 4) + 4) % 4;
  if (!q) return canvas;
  const out = document.createElement('canvas');
  const swap = q % 2 === 1;
  out.width = swap ? canvas.height : canvas.width;
  out.height = swap ? canvas.width : canvas.height;
  const ctx = out.getContext('2d');
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((q * Math.PI) / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}


/**
 * Détecte les bandes unies autour d'une image (barres noires d'une capture
 * d'écran, bords blancs) et renvoie le cadre utile en fractions (0 à 1), ou
 * null s'il n'y a rien à rogner de façon sûre.
 * @param {HTMLCanvasElement} canvas
 * @returns {{l:number,t:number,r:number,b:number}|null}
 */
export function detectContentBox(canvas, { tol = 22, maxSide = 360, minKeep = 0.3 } = {}) {
  if (!canvas?.width || !canvas?.height) return null;
  const k = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const w = Math.max(2, Math.round(canvas.width * k));
  const h = Math.max(2, Math.round(canvas.height * k));
  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  let data;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
  return boxFromPixels(data, w, h, { tol, minKeep });
}

/** Cœur de la détection, sur des pixels RGBA : testable sans navigateur. */
export function boxFromPixels(data, w, h, { tol = 22, minKeep = 0.3 } = {}) {
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) gray[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  const median = (arr) => {
    const a = [...arr].sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)];
  };
  const uniform = (values, ref) => {
    let ok = 0;
    for (const v of values) if (Math.abs(v - ref) <= tol) ok++;
    return ok / values.length >= 0.985;
  };
  const row = (y, x0, x1) => {
    const out = [];
    for (let x = x0; x < x1; x++) out.push(gray[y * w + x]);
    return out;
  };
  const col = (x, y0, y1) => {
    const out = [];
    for (let y = y0; y < y1; y++) out.push(gray[y * w + x]);
    return out;
  };
  const maxCutY = Math.floor(h * 0.45);
  const maxCutX = Math.floor(w * 0.45);
  let top = 0;
  let bottom = h;
  let left = 0;
  let right = w;
  const refT = median(row(0, 0, w));
  while (top < maxCutY && uniform(row(top, 0, w), refT)) top++;
  const refB = median(row(h - 1, 0, w));
  while (h - bottom < maxCutY && bottom - 1 > top && uniform(row(bottom - 1, 0, w), refB)) bottom--;
  const refL = median(col(0, top, bottom));
  while (left < maxCutX && uniform(col(left, top, bottom), refL)) left++;
  const refR = median(col(w - 1, top, bottom));
  while (w - right < maxCutX && right - 1 > left && uniform(col(right - 1, top, bottom), refR)) right--;
  const keep = ((right - left) * (bottom - top)) / (w * h);
  const cutX = (left + (w - right)) / w;
  const cutY = (top + (h - bottom)) / h;
  if (keep < minKeep || (cutX < 0.015 && cutY < 0.015)) return null;
  // Petite marge de sécurité pour ne pas mordre sur le contenu.
  const padX = Math.min(2, Math.ceil(w * 0.004));
  const padY = Math.min(2, Math.ceil(h * 0.004));
  return {
    l: Math.max(0, left - padX) / w,
    t: Math.max(0, top - padY) / h,
    r: Math.min(w, right + padX) / w,
    b: Math.min(h, bottom + padY) / h,
  };
}

/** Rogne un canevas selon un cadre en fractions (0 à 1). Renvoie le même canevas si le cadre est vide. */
export function cropCanvas(canvas, box) {
  if (!box) return canvas;
  const x = Math.max(0, Math.round(box.l * canvas.width));
  const y = Math.max(0, Math.round(box.t * canvas.height));
  const w = Math.min(canvas.width - x, Math.round((box.r - box.l) * canvas.width));
  const h = Math.min(canvas.height - y, Math.round((box.b - box.t) * canvas.height));
  if (w < 8 || h < 8) return canvas;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return out;
}


/** Flou de boîte séparable (rayon r) sur un plan Float32 w×h. */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    let cnt = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) {
      if (x >= 0 && x < w) {
        acc += src[row + x];
        cnt++;
      }
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / cnt;
      const add = x + r + 1;
      const del = x - r;
      if (add < w) {
        acc += src[row + add];
        cnt++;
      }
      if (del >= 0) {
        acc -= src[row + del];
        cnt--;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    let cnt = 0;
    for (let y = -r; y <= r; y++) {
      if (y >= 0 && y < h) {
        acc += tmp[y * w + x];
        cnt++;
      }
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / cnt;
      const add = y + r + 1;
      const del = y - r;
      if (add < h) {
        acc += tmp[add * w + x];
        cnt++;
      }
      if (del >= 0) {
        acc -= tmp[del * w + x];
        cnt--;
      }
    }
  }
  return out;
}

/**
 * Supprime les ombres et l'éclairage inégal : chaque pixel est divisé par le fond
 * estimé (flou fort d'une copie réduite). Principe repris de ScanPro AI.
 * @param {Uint8ClampedArray} data RGBA du canevas à corriger (modifié sur place)
 * @param {Uint8ClampedArray} small RGBA d'une copie réduite (sw×sh) de la même image
 */
export function shadowPixels(data, w, h, small, sw, sh) {
  const bg = [0, 1, 2].map((c) => {
    const plane = new Float32Array(sw * sh);
    for (let i = 0, j = 0; j < sw * sh; i += 4, j++) plane[j] = small[i + c];
    return boxBlur(plane, sw, sh, Math.max(4, Math.round(Math.min(sw, sh) * 0.1)));
  });
  const gx = sw / w;
  const gy = sh / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1.001, y * gy);
    const y0 = fy | 0;
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1.001, x * gx);
      const x0 = fx | 0;
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = fx - x0;
      const di = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const ch = bg[c];
        const b = Math.max(
          24,
          ch[y0 * sw + x0] * (1 - wx) * (1 - wy) + ch[y0 * sw + x1] * wx * (1 - wy) + ch[y1 * sw + x0] * (1 - wx) * wy + ch[y1 * sw + x1] * wx * wy
        );
        const v = (data[di + c] / b) * 232;
        data[di + c] = v > 255 ? 255 : v;
      }
    }
  }
}

function shadowCanvas(canvas) {
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0);
  const k = Math.min(1, 320 / Math.max(out.width, out.height));
  const sw = Math.max(8, Math.round(out.width * k));
  const sh = Math.max(8, Math.round(out.height * k));
  const sm = document.createElement('canvas');
  sm.width = sw;
  sm.height = sh;
  const sctx = sm.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  shadowPixels(img.data, out.width, out.height, sctx.getImageData(0, 0, sw, sh).data, sw, sh);
  ctx.putImageData(img, 0, 0);
  return out;
}

/** « Magique » : ombres retirées, fond blanchi, encre renforcée, couleurs conservées. */
function magicCanvas(canvas) {
  const out = enhanceContrast(shadowCanvas(canvas));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      let v = d[i + c];
      if (v > 238) v = 255;
      else v = 255 * Math.pow(v / 255, 1.12);
      d[i + c] = v;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** « Vif » : couleurs plus saturées (idée de ScanPro AI). */
export function vividCanvas(canvas) {
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = clamp(l + (d[i] - l) * 1.35);
    d[i + 1] = clamp(l + (d[i + 1] - l) * 1.35);
    d[i + 2] = clamp(l + (d[i + 2] - l) * 1.35);
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** « Texte noir » : fond uniformisé (sans ombre), encre poussée vers le noir. */
export function inkCanvas(canvas) {
  const out = shadowCanvas(canvas);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    // En dessous de ~150 : noir franc ; au-dessus de ~225 : blanc ; progressif entre les deux.
    const v = l < 150 ? l * 0.3 : l > 225 ? 255 : 45 + ((l - 150) / 75) * 210;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** Applique un filtre : 'color' (rien), 'document' (contraste, gris) ou 'bw' (noir et blanc). */
export function applyFilter(canvas, filter = 'color') {
  if (filter === 'color') return canvas;
  if (filter === 'shadow') return shadowCanvas(canvas);
  if (filter === 'magic') return magicCanvas(canvas);
  if (filter === 'vivid') return vividCanvas(canvas);
  if (filter === 'ink') return inkCanvas(canvas);
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext('2d').drawImage(canvas, 0, 0);
  const out = enhanceContrast(copy);
  if (filter === 'bw') {
    const ctx = out.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, out.width, out.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i] > 150 ? 255 : d[i] < 90 ? 0 : Math.round(((d[i] - 90) / 60) * 255);
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
  }
  return out;
}

export function canvasToJpeg(canvas, quality = 0.85) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      async (blob) => (blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error('encodage'))),
      'image/jpeg',
      quality
    )
  );
}

/**
 * @param {Array<{jpeg: Uint8Array, width: number, height: number}>} pages
 * @returns {Promise<Uint8Array>} octets du PDF
 */
export async function buildPdfFromJpegs(pages, { size = 'a4', margin = 18 } = {}) {
  const doc = await PDFDocument.create();
  doc.setProducer('PDF Studio');
  doc.setCreationDate(new Date());
  for (const p of pages) {
    const img = await doc.embedJpg(p.jpeg);
    const l = layoutPage(p.width, p.height, { size, margin });
    const page = doc.addPage([l.pageW, l.pageH]);
    page.drawImage(img, { x: l.x, y: l.y, width: l.w, height: l.h });
  }
  return doc.save();
}
