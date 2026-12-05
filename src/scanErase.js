/**
 * Effacement réel d'une zone dans l'image d'un scan.
 *
 * Les pixels de l'ancien texte sont remplacés par un fond reconstruit à partir
 * du pourtour de la zone (teinte, dégradé d'éclairage et grain), en ignorant
 * les caractères voisins et les traits de bordure. Rien du texte d'origine ne
 * subsiste dans l'image : ni sous un masque, ni par extraction d'image.
 *
 * Fonctions pures : elles travaillent sur un objet { data, width, height } de
 * type ImageData (RGBA, origine en haut à gauche).
 */

function lum(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function median(values) {
  if (!values.length) return 0;
  const a = Float64Array.from(values).sort();
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** Générateur pseudo-aléatoire déterministe (résultats reproductibles). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand) {
  // Box-Muller
  const u = Math.max(1e-9, rand());
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Réunit les pixels « de fond » d'une bande : on écarte l'encre (nettement plus
 * sombre que la médiane de la bande), ce qui retire caractères voisins et
 * traits de bordure.
 * @returns {{ px: number[][], bgLum: number, ink: number }}
 */
function backgroundSamples(img, rect) {
  const { data, width } = img;
  const all = [];
  for (let y = rect.y0; y < rect.y1; y++) {
    for (let x = rect.x0; x < rect.x1; x++) {
      const i = (y * width + x) * 4;
      all.push([data[i], data[i + 1], data[i + 2], lum(data[i], data[i + 1], data[i + 2])]);
    }
  }
  if (!all.length) return { px: [], bgLum: 255, ink: 0 };
  const lums = all.map((p) => p[3]);
  const med = median(lums);
  const dev = median(lums.map((l) => Math.abs(l - med)));
  // Seuil d'encre : bien en dessous du fond, avec une marge tenant compte du grain.
  const cut = med - Math.max(22, dev * 4);
  const px = all.filter((p) => p[3] >= cut);
  return { px, bgLum: med, ink: 1 - px.length / all.length };
}

function medianColor(px) {
  return [median(px.map((p) => p[0])), median(px.map((p) => p[1])), median(px.map((p) => p[2]))];
}

/**
 * Efface le rectangle `box` (pixels) en reconstruisant le fond.
 * @param {{data:Uint8ClampedArray,width:number,height:number}} img
 * @param {{x:number,y:number,w:number,h:number}} box
 * @param {{pad?:number, seed?:number}} [opts]
 * @returns {{x0:number,y0:number,x1:number,y1:number}|null} zone réellement remplie
 */
export function eraseBox(img, box, { pad, seed } = {}) {
  const { data, width, height } = img;
  const p = pad ?? Math.max(2, Math.round(box.h * 0.14));
  const x0 = Math.max(0, Math.floor(box.x - p));
  const y0 = Math.max(0, Math.floor(box.y - p));
  const x1 = Math.min(width, Math.ceil(box.x + box.w + p));
  const y1 = Math.min(height, Math.ceil(box.y + box.h + p));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;

  const rw = Math.max(4, Math.round(box.h * 0.45));
  const side = (a, b, c, d) => ({
    x0: Math.max(0, Math.min(width, a)),
    y0: Math.max(0, Math.min(height, b)),
    x1: Math.max(0, Math.min(width, c)),
    y1: Math.max(0, Math.min(height, d)),
  });
  const bands = {
    left: side(x0 - rw, y0, x0, y1),
    right: side(x1, y0, x1 + rw, y1),
    top: side(x0, y0 - rw, x1, y0),
    bottom: side(x0, y1, x1, y1 + rw),
  };

  // Teinte globale de repli : médiane de tout le pourtour (hors encre).
  const ringPx = [];
  for (const b of Object.values(bands)) ringPx.push(...backgroundSamples(img, b).px);
  const globalColor = ringPx.length ? medianColor(ringPx) : [255, 255, 255];

  // Grain : mesuré sur la différence de pixels voisins du fond (insensible aux
  // dégradés, plis et restes d'encre). Le bruit généré est lissé comme celui d'un
  // scan (corrélation voisine ≈ 0,67), d'où la correction du facteur.
  let sigma = 0;
  if (ringPx.length > 8) {
    const gmed = median(ringPx.map((q) => q[3]));
    const diffs = [];
    for (const bd of Object.values(bands)) {
      for (let yy = bd.y0; yy < bd.y1; yy++) {
        for (let xx = bd.x0; xx + 1 < bd.x1; xx++) {
          const i = (yy * width + xx) * 4;
          const j = i + 4;
          const l1 = lum(data[i], data[i + 1], data[i + 2]);
          const l2 = lum(data[j], data[j + 1], data[j + 2]);
          if (l1 > gmed - 22 && l2 > gmed - 22) diffs.push(Math.abs(l1 - l2));
        }
      }
    }
    if (diffs.length > 8) {
      const d = (1.4826 * median(diffs)) / Math.SQRT2;
      sigma = Math.min(12, 1.3 * (d * Math.SQRT2) / Math.sqrt(2 * (1 - 0.667)));
    }
  }

  /**
   * Profil d'une bande le long de son axe : couleur médiane (hors encre) dans
   * une petite fenêtre glissante ; une fenêtre sans fond valide reprend la
   * couleur globale (bordure épaisse, trait voisin).
   */
  const profile = (band, vertical, count, start) => {
    const out = new Array(count);
    const win = 3;
    for (let k = 0; k < count; k++) {
      const px = [];
      for (let d = -win; d <= win; d++) {
        const pos = start + k + d;
        const r = vertical
          ? { x0: band.x0, x1: band.x1, y0: pos, y1: pos + 1 }
          : { x0: pos, x1: pos + 1, y0: band.y0, y1: band.y1 };
        if (r.x1 <= r.x0 || r.y1 <= r.y0) continue;
        if (r.x0 < 0 || r.y0 < 0 || r.x1 > width || r.y1 > height) continue;
        px.push(...backgroundSamples(img, r).px);
      }
      if (px.length >= 3) {
        // Papier = pixels clairs : on garde les 75 % les plus lumineux (les demi-teintes
        // d'un trait voisin ne tirent pas la couleur vers le bas).
        px.sort((a, b) => b[3] - a[3]);
        out[k] = medianColor(px.slice(0, Math.max(3, Math.ceil(px.length * 0.75))));
      } else out[k] = globalColor;
    }
    // Lissage du profil : supprime les traînées verticales/horizontales laissées par un voisin.
    const rad = Math.max(4, Math.round(box.h * 0.3));
    const sm = new Array(count);
    for (let k = 0; k < count; k++) {
      const lo = Math.max(0, k - rad);
      const hi = Math.min(count - 1, k + rad);
      const acc = [0, 0, 0];
      for (let q = lo; q <= hi; q++) for (let c = 0; c < 3; c++) acc[c] += out[q][c];
      const n = hi - lo + 1;
      sm[k] = [acc[0] / n, acc[1] / n, acc[2] / n];
    }
    return sm;
  };

  const w = x1 - x0;
  const h = y1 - y0;
  const left = bands.left.x1 > bands.left.x0 ? profile(bands.left, true, h, y0) : null;
  const right = bands.right.x1 > bands.right.x0 ? profile(bands.right, true, h, y0) : null;
  const top = bands.top.y1 > bands.top.y0 ? profile(bands.top, false, w, x0) : null;
  const bottom = bands.bottom.y1 > bands.bottom.y0 ? profile(bands.bottom, false, w, x0) : null;

  // Champ de bruit légèrement lissé (le grain d'un scan est flouté par la
  // capture puis la compression) et ramené à un écart-type de 1.
  const rand = mulberry32(seed ?? ((x0 * 73856093) ^ (y0 * 19349663) ^ (w * 83492791)));
  let field = null;
  if (sigma > 0.6) {
    const raw = new Float32Array(w * h);
    for (let k = 0; k < raw.length; k++) raw[k] = gaussian(rand);
    field = new Float32Array(w * h);
    const k1 = [1, 2, 1];
    let sum2 = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            acc += raw[yy * w + xx] * k1[dy + 1] * k1[dx + 1];
          }
        }
        field[y * w + x] = acc / 16;
        sum2 += (acc / 16) * (acc / 16);
      }
    }
    const sd = Math.sqrt(sum2 / field.length) || 1;
    for (let k = 0; k < field.length; k++) field[k] /= sd;
  }
  for (let y = y0; y < y1; y++) {
    const v = h > 1 ? (y - y0) / (h - 1) : 0;
    for (let x = x0; x < x1; x++) {
      const u = w > 1 ? (x - x0) / (w - 1) : 0;
      const L = left ? left[y - y0] : globalColor;
      const R = right ? right[y - y0] : globalColor;
      const T = top ? top[x - x0] : globalColor;
      const B = bottom ? bottom[x - x0] : globalColor;
      const noise = field ? field[(y - y0) * w + (x - x0)] * sigma : 0;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const horiz = L[c] * (1 - u) + R[c] * u;
        const vert = T[c] * (1 - v) + B[c] * v;
        const val = (horiz + vert) / 2 + noise;
        data[i + c] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
      }
      data[i + 3] = 255;
    }
  }
  return { x0, y0, x1, y1 };
}

/** Efface plusieurs rectangles ; renvoie le nombre de zones traitées. */
export function eraseBoxes(img, boxes, opts) {
  let n = 0;
  for (const b of boxes) if (eraseBox(img, b, opts)) n++;
  return n;
}

/**
 * Applique l'effacement sur un canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {Array<{x:number,y:number,w:number,h:number}>} boxesPx pixels du canvas, origine en haut à gauche
 */
export function eraseBoxesOnCanvas(canvas, boxesPx) {
  if (!boxesPx.length) return 0;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const n = eraseBoxes(img, boxesPx);
  ctx.putImageData(img, 0, 0);
  return n;
}

/** Zone PDF (origine en bas à gauche, points) → pixels du canvas (origine en haut à gauche). */
export function pdfBoxToPixels(box, pageH, scale) {
  return { x: box.x * scale, y: (pageH - (box.y + box.h)) * scale, w: box.w * scale, h: box.h * scale };
}
