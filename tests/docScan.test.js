import { describe, expect, it } from 'vitest';
import {
  fullQuad,
  isFullQuad,
  orderQuad,
  quadFromPixels,
  quadIsUsable,
  quadOutputSize,
  solveHomography,
  warpPixels,
} from '../src/docScan.js';

function pointInQuad(p, q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const cr = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const s = Math.sign(cr);
    if (s && sign && s !== sign) return false;
    if (s) sign = s;
  }
  return true;
}

/** Fond sombre, document clair (quadrilatère en pixels) avec quelques « lignes de texte » sombres. */
function makeImage(w, h, quadPx, { bg = 30, fg = 235 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = pointInQuad({ x: x + 0.5, y: y + 0.5 }, quadPx);
      let v = inside ? fg : bg;
      if (inside && y % 12 < 3 && x % 7 < 5) v = 40; // texte
      const o = (y * w + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v;
      data[o + 3] = 255;
    }
  }
  return data;
}

const near = (a, b, tol) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;

describe('détection du cadre du document', () => {
  const W = 300;
  const H = 400;

  it('retrouve un document droit sur fond sombre', () => {
    const truth = [
      { x: 60, y: 50 },
      { x: 240, y: 50 },
      { x: 240, y: 340 },
      { x: 60, y: 340 },
    ];
    const q = quadFromPixels(makeImage(W, H, truth), W, H);
    expect(q).not.toBeNull();
    q.forEach((p, i) => expect(near({ x: p.x * W, y: p.y * H }, truth[i], 8)).toBe(true));
  });

  it('retrouve un document de travers (perspective)', () => {
    const truth = [
      { x: 80, y: 40 },
      { x: 250, y: 70 },
      { x: 225, y: 350 },
      { x: 45, y: 320 },
    ];
    const q = quadFromPixels(makeImage(W, H, truth), W, H);
    expect(q).not.toBeNull();
    q.forEach((p, i) => expect(near({ x: p.x * W, y: p.y * H }, truth[i], 12)).toBe(true));
  });

  it('retrouve un document tourné', () => {
    const c = { x: 150, y: 200 };
    const a = (25 * Math.PI) / 180;
    const rot = (p) => ({
      x: c.x + (p.x - c.x) * Math.cos(a) - (p.y - c.y) * Math.sin(a),
      y: c.y + (p.x - c.x) * Math.sin(a) + (p.y - c.y) * Math.cos(a),
    });
    const truth = [
      { x: 90, y: 90 },
      { x: 210, y: 90 },
      { x: 210, y: 310 },
      { x: 90, y: 310 },
    ].map(rot);
    const q = quadFromPixels(makeImage(W, H, truth), W, H);
    expect(q).not.toBeNull();
    const got = orderQuad(q.map((p) => ({ x: p.x * W, y: p.y * H })));
    const want = orderQuad(truth);
    got.forEach((p, i) => expect(near(p, want[i], 14)).toBe(true));
  });

  it('renvoie null quand il n’y a rien à cadrer', () => {
    const flat = makeImage(W, H, [{ x: -10, y: -10 }, { x: W + 10, y: -10 }, { x: W + 10, y: H + 10 }, { x: -10, y: H + 10 }]);
    expect(quadFromPixels(flat, W, H)).toBeNull();
    const dark = makeImage(W, H, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    expect(quadFromPixels(dark, W, H)).toBeNull();
  });
});

describe('redressement (perspective)', () => {
  it('l’homographie envoie bien les coins', () => {
    const src = [
      { x: 10, y: 5 },
      { x: 90, y: 15 },
      { x: 85, y: 95 },
      { x: 5, y: 80 },
    ];
    const dst = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const H = solveHomography(src, dst);
    src.forEach((p, i) => {
      const w = H[6] * p.x + H[7] * p.y + 1;
      const x = (H[0] * p.x + H[1] * p.y + H[2]) / w;
      const y = (H[3] * p.x + H[4] * p.y + H[5]) / w;
      expect(Math.abs(x - dst[i].x)).toBeLessThan(1e-6);
      expect(Math.abs(y - dst[i].y)).toBeLessThan(1e-6);
    });
  });

  it('remet un quadrilatère de travers à plat', () => {
    const W = 240;
    const H = 320;
    const quadPx = [
      { x: 50, y: 30 },
      { x: 200, y: 50 },
      { x: 185, y: 290 },
      { x: 35, y: 260 },
    ];
    // Source : dégradé (u,v) dans le quadrilatère.
    const toUnit = solveHomography(quadPx, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    const src = new Uint8ClampedArray(W * H * 4).fill(255);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!pointInQuad({ x: x + 0.5, y: y + 0.5 }, quadPx)) continue;
        const px = x + 0.5;
        const py = y + 0.5;
        const w = toUnit[6] * px + toUnit[7] * py + 1;
        const u = (toUnit[0] * px + toUnit[1] * py + toUnit[2]) / w;
        const v = (toUnit[3] * px + toUnit[4] * py + toUnit[5]) / w;
        const o = (y * W + x) * 4;
        src[o] = u * 255;
        src[o + 1] = v * 255;
        src[o + 2] = 0;
      }
    }
    const quad = quadPx.map((p) => ({ x: p.x / W, y: p.y / H }));
    const { width, height } = quadOutputSize(quad, W, H);
    const out = warpPixels(src, W, H, quad, width, height);
    for (const [fx, fy] of [[0.25, 0.25], [0.5, 0.5], [0.75, 0.3], [0.3, 0.8]]) {
      const x = Math.round(fx * width);
      const y = Math.round(fy * height);
      const o = (y * width + x) * 4;
      expect(Math.abs(out[o] - fx * 255)).toBeLessThan(10);
      expect(Math.abs(out[o + 1] - fy * 255)).toBeLessThan(10);
    }
  });

  it('calcule une taille de sortie proportionnée et bornée', () => {
    const { width, height } = quadOutputSize(fullQuad(), 1000, 2000, 2200);
    expect([width, height]).toEqual([1000, 2000]);
    const big = quadOutputSize(fullQuad(), 4000, 6000, 2200);
    expect(Math.max(big.width, big.height)).toBe(2200);
  });
});

describe('cadre : validations', () => {
  it('reconnaît le cadre plein', () => {
    expect(isFullQuad(fullQuad())).toBe(true);
    expect(isFullQuad(null)).toBe(true);
    const q = fullQuad();
    q[0].x = 0.2;
    expect(isFullQuad(q)).toBe(false);
  });

  it('refuse un cadre croisé ou écrasé', () => {
    expect(quadIsUsable(fullQuad())).toBe(true);
    const crossed = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    expect(quadIsUsable(crossed)).toBe(false);
    const flat = [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }, { x: 0.9, y: 0.52 }, { x: 0.1, y: 0.52 }];
    expect(quadIsUsable(flat)).toBe(false);
  });
});
