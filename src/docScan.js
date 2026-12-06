/**
 * Détection du cadre d'un document dans une photo (quatre coins) et redressement
 * (correction de perspective), en JavaScript pur : aucune bibliothèque, hors ligne.
 *
 * Les fonctions « Pixels » travaillent sur des tableaux RGBA : testables sans navigateur.
 * Les quadrilatères sont en fractions de l'image (0 à 1), ordre : haut-gauche, haut-droite,
 * bas-droite, bas-gauche.
 */

export const FULL_QUAD = Object.freeze([
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]);

export function fullQuad() {
  return FULL_QUAD.map((p) => ({ ...p }));
}

/** Vrai si le cadre couvre (presque) toute l'image : redresser ne change rien. */
export function isFullQuad(quad, tol = 0.012) {
  if (!quad || quad.length !== 4) return true;
  return quad.every((p, i) => Math.abs(p.x - FULL_QUAD[i].x) <= tol && Math.abs(p.y - FULL_QUAD[i].y) <= tol);
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

function convexHull(points) {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Rectangle d'aire minimale (éventuellement tourné) autour d'une enveloppe convexe. */
function minAreaRect(hull) {
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i];
    const q = hull[(i + 1) % hull.length];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len = Math.hypot(dx, dy);
    if (!len) continue;
    const ux = dx / len;
    const uy = dy / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const h of hull) {
      const u = h.x * ux + h.y * uy;
      const v = -h.x * uy + h.y * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, ux, uy, minU, maxU, minV, maxV };
  }
  if (!best) return null;
  const { ux, uy, minU, maxU, minV, maxV } = best;
  const at = (u, v) => ({ x: u * ux - v * uy, y: u * uy + v * ux });
  return [at(minU, minV), at(maxU, minV), at(maxU, maxV), at(minU, maxV)];
}

/** Remet quatre points dans l'ordre haut-gauche, haut-droite, bas-droite, bas-gauche. */
export function orderQuad(pts) {
  const sum = (p) => p.x + p.y;
  const diff = (p) => p.x - p.y;
  const tl = pts.reduce((a, b) => (sum(b) < sum(a) ? b : a));
  const br = pts.reduce((a, b) => (sum(b) > sum(a) ? b : a));
  const tr = pts.reduce((a, b) => (diff(b) > diff(a) ? b : a));
  const bl = pts.reduce((a, b) => (diff(b) < diff(a) ? b : a));
  return [tl, tr, br, bl];
}

function otsu(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

function boxBlur(gray, w, h) {
  const out = new Uint8Array(gray.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += gray[yy * w + xx];
          n++;
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

/** Plus grande composante connectée du masque (4-voisins). Renvoie ses pixels. */
function largestComponent(mask, w, h) {
  const seen = new Uint8Array(mask.length);
  let best = null;
  const stack = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const pixels = [];
    stack.length = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop();
      pixels.push(p);
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) (seen[p - 1] = 1), stack.push(p - 1);
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) (seen[p + 1] = 1), stack.push(p + 1);
      if (y > 0 && mask[p - w] && !seen[p - w]) (seen[p - w] = 1), stack.push(p - w);
      if (y < h - 1 && mask[p + w] && !seen[p + w]) (seen[p + w] = 1), stack.push(p + w);
    }
    if (!best || pixels.length > best.length) best = pixels;
  }
  return best;
}

/**
 * Cherche le document (zone claire d'un seul tenant) et renvoie ses quatre coins.
 * Renvoie null quand rien de sûr n'est trouvé (fond clair, document qui remplit l'image…) :
 * l'appelant garde alors l'image entière, ajustable à la main.
 * @param {Uint8ClampedArray|Uint8Array} data RGBA
 * @returns {Array<{x:number,y:number}>|null}
 */
export function quadFromPixels(data, w, h, { minArea = 0.1, maxArea = 0.97 } = {}) {
  if (w < 8 || h < 8) return null;
  let gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) gray[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  gray = boxBlur(gray, w, h);
  const threshold = otsu(gray);
  const mask = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) mask[i] = gray[i] > threshold ? 1 : 0;

  // Le document est la zone claire entourée de fond plus sombre : si le pourtour est surtout « clair »,
  // c'est le fond qui est clair, on inverse.
  let ring = 0;
  let ringTotal = 0;
  for (let x = 0; x < w; x++) {
    ring += mask[x] + mask[(h - 1) * w + x];
    ringTotal += 2;
  }
  for (let y = 0; y < h; y++) {
    ring += mask[y * w] + mask[y * w + w - 1];
    ringTotal += 2;
  }
  if (ring / ringTotal > 0.6) for (let i = 0; i < mask.length; i++) mask[i] = mask[i] ? 0 : 1;

  const comp = largestComponent(mask, w, h);
  if (!comp) return null;
  const frac = comp.length / (w * h);
  if (frac < minArea || frac > maxArea) return null;

  // Points du bord de la composante (suffit pour l'enveloppe convexe).
  const inComp = new Uint8Array(mask.length);
  for (const p of comp) inComp[p] = 1;
  const edge = [];
  for (const p of comp) {
    const x = p % w;
    const y = (p - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !inComp[p - 1] || !inComp[p + 1] || !inComp[p - w] || !inComp[p + w]) {
      edge.push({ x, y });
    }
  }
  const hull = convexHull(edge);
  if (hull.length < 3) return null;
  const hullArea = polygonArea(hull);
  if (hullArea < w * h * minArea) return null;

  const extreme = orderQuad(hull);
  const rect = minAreaRect(hull);
  const candidates = [extreme, rect ? orderQuad(rect) : null].filter(Boolean);
  let best = null;
  for (const q of candidates) {
    const a = polygonArea(q);
    if (a < hullArea * 0.9) continue; // rogne trop de l'enveloppe
    const score = hullArea / a; // proche de 1 = cadre serré
    if (!best || score > best.score) best = { q, score };
  }
  if (!best || best.score < 0.7) return null;

  // Léger élargissement : le seuil grignote toujours un peu les bords.
  const cx = best.q.reduce((s, p) => s + p.x, 0) / 4;
  const cy = best.q.reduce((s, p) => s + p.y, 0) / 4;
  const grow = 1.012;
  return best.q.map((p) => ({
    x: Math.min(1, Math.max(0, (cx + (p.x - cx) * grow + 0.5) / w)),
    y: Math.min(1, Math.max(0, (cy + (p.y - cy) * grow + 0.5) / h)),
  }));
}

/** Résout H (3×3, h33 = 1) pour envoyer 4 points src vers 4 points dst. */
export function solveHomography(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  // Élimination de Gauss avec pivot.
  const n = 8;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-12) return null;
    [A[c], A[piv]] = [A[piv], A[c]];
    [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return [...x, 1];
}

/** Taille de la page redressée (px) d'après les côtés du quadrilatère, bornée à `maxSide`. */
export function quadOutputSize(quad, srcW, srcH, maxSide = 2200) {
  const px = quad.map((p) => ({ x: p.x * srcW, y: p.y * srcH }));
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let w = Math.max(d(px[0], px[1]), d(px[3], px[2]));
  let h = Math.max(d(px[0], px[3]), d(px[1], px[2]));
  const k = Math.min(1, maxSide / Math.max(w, h));
  w = Math.max(8, Math.round(w * k));
  h = Math.max(8, Math.round(h * k));
  return { width: w, height: h };
}

/**
 * Redresse le quadrilatère `quad` (fractions) d'une image RGBA vers un rectangle outW × outH.
 * Échantillonnage bilinéaire.
 */
export function warpPixels(src, srcW, srcH, quad, outW, outH) {
  const dstRect = [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ];
  const srcPx = quad.map((p) => ({ x: p.x * srcW, y: p.y * srcH }));
  // Transformation inverse : du rectangle de sortie vers l'image source.
  const H = solveHomography(dstRect, srcPx);
  const out = new Uint8ClampedArray(outW * outH * 4);
  if (!H) return out;
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dw = H[6] * px + H[7] * py + 1;
      const sx = (H[0] * px + H[1] * py + H[2]) / dw - 0.5;
      const sy = (H[3] * px + H[4] * py + H[5]) / dw - 0.5;
      const o = (y * outW + x) * 4;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < -1 || y0 < -1 || x0 >= srcW || y0 >= srcH) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255;
        continue;
      }
      const fx = sx - x0;
      const fy = sy - y0;
      const cx0 = Math.min(srcW - 1, Math.max(0, x0));
      const cx1 = Math.min(srcW - 1, Math.max(0, x0 + 1));
      const cy0 = Math.min(srcH - 1, Math.max(0, y0));
      const cy1 = Math.min(srcH - 1, Math.max(0, y0 + 1));
      const i00 = (cy0 * srcW + cx0) * 4;
      const i10 = (cy0 * srcW + cx1) * 4;
      const i01 = (cy1 * srcW + cx0) * 4;
      const i11 = (cy1 * srcW + cx1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        out[o + c] = top * (1 - fy) + bot * fy;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

/* ───────────── Enveloppes pour canevas (navigateur) ───────────── */

/** Détecte le cadre d'un canevas ; null si rien de sûr. */
export function detectQuad(canvas, maxSide = 320) {
  if (!canvas?.width || !canvas?.height) return null;
  const k = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const w = Math.max(8, Math.round(canvas.width * k));
  const h = Math.max(8, Math.round(canvas.height * k));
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
  return quadFromPixels(data, w, h);
}

/** Redresse un canevas selon `quad` ; renvoie le même canevas si le cadre est l'image entière. */
export function warpCanvas(canvas, quad, maxSide = 2200) {
  if (!quad || isFullQuad(quad)) return canvas;
  const { width, height } = quadOutputSize(quad, canvas.width, canvas.height, maxSide);
  const src = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  const out = warpPixels(src.data, canvas.width, canvas.height, quad, width, height);
  const dst = document.createElement('canvas');
  dst.width = width;
  dst.height = height;
  dst.getContext('2d').putImageData(new ImageData(out, width, height), 0, 0);
  return dst;
}

/** Cadre minimal acceptable (évite un quadrilatère dégénéré après un glissement de poignée). */
export function quadIsUsable(quad, minSide = 0.06) {
  if (!quad || quad.length !== 4) return false;
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const sides = [d(quad[0], quad[1]), d(quad[1], quad[2]), d(quad[2], quad[3]), d(quad[3], quad[0])];
  if (sides.some((s) => s < minSide)) return false;
  // Convexité : les produits vectoriels consécutifs ont le même signe.
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) < 1e-6) return false;
    const s = Math.sign(cr);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return polygonArea(quad) > 0.02;
}

/* ───── Redressement de l'inclinaison du texte (idée reprise de ScanPro AI) ───── */

/**
 * Angle d'inclinaison (degrés, ±maxAngle) estimé par maximisation de la variance
 * des projections horizontales du texte. Renvoie { angle, improvement } ; l'angle
 * vaut 0 si le gain n'est pas net (évite de pivoter un document déjà droit).
 * @param {Uint8ClampedArray|Float32Array} gray niveaux de gris (w×h)
 */
export function deskewFromGray(gray, w, h, { maxAngle = 10, step = 0.5 } = {}) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[Math.min(255, gray[i] | 0)]++;
  // Seuil d'Otsu : le texte est la classe sombre.
  let total = w * h;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let thr = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thr = i;
    }
  }
  const bin = new Uint8Array(w * h);
  let ink = 0;
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] <= thr) {
      bin[i] = 1;
      ink++;
    }
  }
  if (ink < w * h * 0.002 || ink > w * h * 0.6) return { angle: 0, improvement: 0 };
  const cx = w / 2;
  const cy = h / 2;
  const scores = [];
  let bestAngle = 0;
  let bestScore = -1;
  for (let a = -maxAngle; a <= maxAngle + 1e-9; a += step) {
    const rad = (a * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rows = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      const dy = y - cy;
      let s = 0;
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const sx = Math.round(cx + dx * cos - dy * sin);
        const sy = Math.round(cy + dx * sin + dy * cos);
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
        s += bin[sy * w + sx];
      }
      rows[y] = s;
    }
    let mean = 0;
    for (let y = 0; y < h; y++) mean += rows[y];
    mean /= h;
    let v = 0;
    for (let y = 0; y < h; y++) v += (rows[y] - mean) * (rows[y] - mean);
    scores.push({ a, v });
    if (v > bestScore) {
      bestScore = v;
      bestAngle = a;
    }
  }
  const zero = scores.reduce((acc, x) => (Math.abs(x.a) < Math.abs(acc.a) ? x : acc), scores[0]);
  const improvement = zero.v > 0 ? (bestScore - zero.v) / zero.v : 0;
  const angle = Math.abs(bestAngle) < 0.6 || improvement < 0.08 ? 0 : Math.round(bestAngle * 10) / 10;
  return { angle, improvement };
}

/** Angle d'inclinaison d'un canevas (analyse sur ~480 px). */
export function deskewAngle(canvas, opts) {
  try {
    const k = Math.min(1, 480 / Math.max(canvas.width, canvas.height));
    const w = Math.max(2, Math.round(canvas.width * k));
    const h = Math.max(2, Math.round(canvas.height * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const g = new Float32Array(w * h);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return deskewFromGray(g, w, h, opts).angle;
  } catch {
    return 0;
  }
}

/** Petite rotation (degrés), recadrée au plus grand rectangle inscrit. */
export function rotateSmall(canvas, deg) {
  if (!deg) return canvas;
  const W = canvas.width;
  const H = canvas.height;
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = Math.min(W / (W * Math.abs(cos) + H * Math.abs(sin)), H / (H * Math.abs(cos) + W * Math.abs(sin)));
  const outW = Math.max(8, Math.round(W * s));
  const outH = Math.max(8, Math.round(H * s));
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(rad);
  ctx.drawImage(canvas, -W / 2, -H / 2);
  return c;
}

/**
 * Position à l'écran (px) d'un point normalisé (0..1) d'une vidéo affichée en
 * `object-fit: cover` dans une zone `boxW × boxH`.
 */
export function coverPoint(p, vw, vh, boxW, boxH) {
  const s = Math.max(boxW / vw, boxH / vh);
  return { x: p.x * vw * s + (boxW - vw * s) / 2, y: p.y * vh * s + (boxH - vh * s) / 2 };
}

/** Deux cadres sont « stables » si aucun coin ne bouge de plus de `tol` (fraction de l'image). */
export function quadsStable(a, b, tol = 0.02) {
  return !!a && !!b && a.every((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y) <= tol);
}
