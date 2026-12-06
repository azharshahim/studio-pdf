/**
 * PaddleOCR (PP-OCRv5 latin, ONNX) dans le navigateur via onnxruntime-web.
 * Détection de lignes (DB) + reconnaissance (CTC). Les boîtes de mots sont
 * déduites des positions temporelles du CTC. Les fonctions de calcul sont pures
 * (testables sans navigateur) ; seul `recognizePaddle` touche au canevas.
 */
import { assetUrl } from './utils.js';

export const PADDLE_LANGS = ['fra', 'eng', 'spa', 'deu'];
const DET_MAX_SIDE = 1280;
const REC_HEIGHT = 48;
const REC_MAX_WIDTH = 2400;

/* ───────────── calculs purs ───────────── */

/** Redimensionne un RGBA (bilinéaire, moyenne de zone en réduction forte). */
export function resizeRgba(src, sw, sh, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const rx = sw / dw;
  const ry = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.min(sh - 1, Math.floor(y * ry));
    const y1 = Math.max(y0 + 1, Math.min(sh, Math.ceil((y + 1) * ry)));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.min(sw - 1, Math.floor(x * rx));
      const x1 = Math.max(x0 + 1, Math.min(sw, Math.ceil((x + 1) * rx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * sw + xx) * 4;
          r += src[i];
          g += src[i + 1];
          b += src[i + 2];
          n++;
        }
      }
      const o = (y * dw + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Image → tenseur de détection (BGR, normalisation ImageNet, côtés multiples de 32). */
export function detPreprocess(rgba, w, h, maxSide = DET_MAX_SIDE) {
  const k = Math.min(1, maxSide / Math.max(w, h));
  const dw = Math.max(32, Math.round((w * k) / 32) * 32);
  const dh = Math.max(32, Math.round((h * k) / 32) * 32);
  const px = dw === w && dh === h ? rgba : resizeRgba(rgba, w, h, dw, dh);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const plane = dw * dh;
  const data = new Float32Array(3 * plane);
  for (let i = 0, j = 0; j < plane; i += 4, j++) {
    // L'ordre des canaux est BGR (comme OpenCV dans PaddleOCR).
    data[j] = (px[i + 2] / 255 - mean[0]) / std[0];
    data[plane + j] = (px[i + 1] / 255 - mean[1]) / std[1];
    data[2 * plane + j] = (px[i] / 255 - mean[2]) / std[2];
  }
  return { data, dw, dh, sx: w / dw, sy: h / dh };
}

/** Carte de probabilité → boîtes de lignes (composantes connexes, dilatation « unclip »). */
export function detPostprocess(prob, dw, dh, { thresh = 0.3, boxThresh = 0.55, unclip = 1.6, minSide = 3 } = {}) {
  const seen = new Uint8Array(dw * dh);
  const stack = new Int32Array(dw * dh);
  const boxes = [];
  for (let start = 0; start < dw * dh; start++) {
    if (seen[start] || prob[start] <= thresh) continue;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    let x0 = dw;
    let y0 = dh;
    let x1 = 0;
    let y1 = 0;
    let sum = 0;
    let n = 0;
    while (sp) {
      const p = stack[--sp];
      const x = p % dw;
      const y = (p - x) / dw;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sum += prob[p];
      n++;
      if (x > 0 && !seen[p - 1] && prob[p - 1] > thresh) (seen[p - 1] = 1), (stack[sp++] = p - 1);
      if (x < dw - 1 && !seen[p + 1] && prob[p + 1] > thresh) (seen[p + 1] = 1), (stack[sp++] = p + 1);
      if (y > 0 && !seen[p - dw] && prob[p - dw] > thresh) (seen[p - dw] = 1), (stack[sp++] = p - dw);
      if (y < dh - 1 && !seen[p + dw] && prob[p + dw] > thresh) (seen[p + dw] = 1), (stack[sp++] = p + dw);
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (Math.min(bw, bh) < minSide || sum / n < boxThresh) continue;
    // La carte est réduite par rapport au texte réel : on la redilate (unclip DB).
    const d = (bw * bh * unclip) / (2 * (bw + bh));
    boxes.push({
      x0: Math.max(0, x0 - d),
      y0: Math.max(0, y0 - d * 0.6),
      x1: Math.min(dw, x1 + 1 + d),
      y1: Math.min(dh, y1 + 1 + d * 0.6),
      score: sum / n,
    });
  }
  return boxes;
}

/** Ordre de lecture : lignes de haut en bas, puis de gauche à droite à hauteur égale. */
export function sortBoxes(boxes) {
  const s = [...boxes].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  for (let i = 0; i < s.length - 1; i++) {
    for (let j = i; j >= 0; j--) {
      const a = s[j];
      const b = s[j + 1];
      const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (Math.abs(b.y0 - a.y0) < Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.5 && overlap > 0 && b.x0 < a.x0) {
        s[j] = b;
        s[j + 1] = a;
      } else break;
    }
  }
  return s;
}

/** Découpe une boîte, la met à la hauteur 48 et produit le tenseur de reconnaissance. */
export function recPreprocess(rgba, w, h, box) {
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(w, Math.ceil(box.x1));
  const y1 = Math.min(h, Math.ceil(box.y1));
  const cw = Math.max(1, x1 - x0);
  const ch = Math.max(1, y1 - y0);
  const crop = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const so = ((y0 + y) * w + x0) * 4;
    crop.set(rgba.subarray(so, so + cw * 4), y * cw * 4);
  }
  const dw = Math.max(16, Math.min(REC_MAX_WIDTH, Math.round((REC_HEIGHT * cw) / ch)));
  const px = resizeRgba(crop, cw, ch, dw, REC_HEIGHT);
  const plane = dw * REC_HEIGHT;
  const data = new Float32Array(3 * plane);
  for (let i = 0, j = 0; j < plane; i += 4, j++) {
    data[j] = (px[i + 2] / 255 - 0.5) / 0.5;
    data[plane + j] = (px[i + 1] / 255 - 0.5) / 0.5;
    data[2 * plane + j] = (px[i] / 255 - 0.5) / 0.5;
  }
  return { data, dw, box: { x0, y0, x1, y1 } };
}

/** Table des caractères : [blanc] + dictionnaire + espace (convention PaddleOCR). */
export function buildCharset(dictText) {
  const chars = dictText.split('\n').map((l) => l.replace(/\r$/, ''));
  if (chars.length && chars[chars.length - 1] === '') chars.pop();
  return ['', ...chars, ' '];
}

/**
 * Décodage CTC glouton d'une sortie [T, C] (softmax déjà appliqué).
 * Renvoie le texte, la confiance moyenne et, pour chaque caractère, sa position
 * (pas de temps) afin de calculer des boîtes de mots.
 */
export function ctcDecode(probs, T, C, charset) {
  const chars = [];
  let last = 0;
  for (let t = 0; t < T; t++) {
    let best = 0;
    let bp = -1;
    for (let c = 0; c < C; c++) {
      const v = probs[t * C + c];
      if (v > bp) {
        bp = v;
        best = c;
      }
    }
    if (best !== 0 && best !== last && charset[best] !== undefined) chars.push({ ch: charset[best], t, p: bp });
    last = best;
  }
  const text = chars.map((c) => c.ch).join('');
  const conf = chars.length ? (chars.reduce((s, c) => s + c.p, 0) / chars.length) * 100 : 0;
  return { text, conf, chars };
}

/** Mots avec boîtes, à partir des caractères CTC répartis sur la largeur de la ligne. */
export function wordsFromCtc(chars, T, box) {
  const words = [];
  let cur = null;
  const bw = box.x1 - box.x0;
  const flush = () => {
    if (!cur) return;
    const x0 = box.x0 + (cur.t0 / T) * bw;
    const x1 = box.x0 + ((cur.t1 + 1) / T) * bw;
    words.push({
      text: cur.text,
      bbox: { x0, y0: box.y0, x1: Math.min(box.x1, x1), y1: box.y1 },
      confidence: (cur.p / cur.n) * 100,
    });
    cur = null;
  };
  for (const c of chars) {
    if (c.ch === ' ') {
      flush();
      continue;
    }
    if (!cur) cur = { text: '', t0: c.t, t1: c.t, p: 0, n: 0 };
    cur.text += c.ch;
    cur.t1 = c.t;
    cur.p += c.p;
    cur.n++;
  }
  flush();
  return words;
}

/* ───────────── exécution (onnxruntime-web) ───────────── */

let ortPromise = null;
let sessions = null;

async function loadSessions() {
  if (sessions) return sessions;
  if (!ortPromise) {
    ortPromise = (async () => {
      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.numThreads = 1; // pas de SharedArrayBuffer sur GitHub Pages
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmPaths = {
        mjs: assetUrl('ort/ort-wasm-simd-threaded.mjs'),
        wasm: assetUrl('ort/ort-wasm-simd-threaded.wasm'),
      };
      const get = async (name) => new Uint8Array(await (await fetch(assetUrl(`paddle/${name}`))).arrayBuffer());
      const [det, rec, dictBuf] = await Promise.all([get('det.onnx'), get('rec.onnx'), get('dict.txt')]);
      const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      const [detS, recS] = await Promise.all([ort.InferenceSession.create(det, opts), ort.InferenceSession.create(rec, opts)]);
      return { ort, det: detS, rec: recS, charset: buildCharset(new TextDecoder().decode(dictBuf)) };
    })().catch((e) => {
      ortPromise = null;
      throw e;
    });
  }
  sessions = await ortPromise;
  return sessions;
}

export function paddleSupports(langs) {
  const list = Array.isArray(langs) ? langs : String(langs).split('+');
  return list.length > 0 && list.every((l) => PADDLE_LANGS.includes(l)) && typeof WebAssembly === 'object';
}

/** Cœur : pixels RGBA → { lines, words, text, confidence } (même forme que Tesseract). */
export async function recognizeRgba(rgba, w, h, onProgress, injected = null) {
  const s = injected || (await loadSessions());
  const { ort } = s;
  const pre = detPreprocess(rgba, w, h);
  onProgress?.({ status: 'detecting', progress: 0.05 });
  const detOut = await s.det.run({ x: new ort.Tensor('float32', pre.data, [1, 3, pre.dh, pre.dw]) });
  const prob = detOut[Object.keys(detOut)[0]].data;
  const found = sortBoxes(detPostprocess(prob, pre.dw, pre.dh)).map((b) => ({
    x0: b.x0 * pre.sx,
    y0: b.y0 * pre.sy,
    x1: b.x1 * pre.sx,
    y1: b.y1 * pre.sy,
  }));
  const lines = [];
  const words = [];
  for (let i = 0; i < found.length; i++) {
    const r = recPreprocess(rgba, w, h, found[i]);
    const out = await s.rec.run({ x: new ort.Tensor('float32', r.data, [1, 3, 48, r.dw]) });
    const o = out[Object.keys(out)[0]];
    const [, T, C] = o.dims;
    const dec = ctcDecode(o.data, T, C, s.charset);
    if (dec.text.trim()) {
      const ws = wordsFromCtc(dec.chars, T, r.box);
      if (ws.length) {
        lines.push({ text: ws.map((x) => x.text).join(' '), bbox: { ...r.box }, confidence: dec.conf, words: ws });
        words.push(...ws);
      }
    }
    onProgress?.({ status: 'recognizing text', progress: 0.1 + (0.9 * (i + 1)) / found.length });
  }
  const confidence = words.length ? words.reduce((a, x) => a + x.confidence, 0) / words.length : 0;
  return { text: lines.map((l) => l.text).join('\n'), confidence, lines, words };
}

export async function recognizePaddle(canvas, langsKey, onProgress) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const r = await recognizeRgba(img.data, canvas.width, canvas.height, onProgress);
  const list = Array.isArray(langsKey) ? langsKey : String(langsKey).split('+');
  return { ...r, langs: list, at: Date.now(), engine: 'paddle' };
}
