import { describe, it, expect } from 'vitest';
import { eraseBox, eraseBoxes, pdfBoxToPixels } from '../src/scanErase.js';

function rng(seed) {
  let a = seed;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** Papier gris bruité avec léger dégradé horizontal, comme un scan. */
function paper(w, h, base = 205, grad = 18, noise = 5, seed = 7) {
  const r = rng(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = base + (grad * x) / w + (r() - 0.5) * 2 * noise;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v - 3;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

function ink(img, x0, y0, x1, y1, v = 20) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    }
  }
}

function stats(img, x0, y0, x1, y1) {
  let n = 0;
  let sum = 0;
  let min = 255;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = img.data[(y * img.width + x) * 4];
      sum += v;
      n++;
      if (v < min) min = v;
    }
  }
  return { mean: sum / n, min };
}

describe('effacement réel dans l’image (scanErase)', () => {
  it('ne laisse aucune encre dans la zone et raccorde la teinte du papier', () => {
    const img = paper(400, 120);
    // « texte » : plusieurs traits sombres dans la boîte 100..300 × 40..70
    for (let k = 0; k < 12; k++) ink(img, 105 + k * 16, 45, 111 + k * 16, 66);
    const before = stats(img, 100, 40, 300, 70);
    expect(before.min).toBeLessThan(40);

    eraseBox(img, { x: 100, y: 40, w: 200, h: 30 });
    const inside = stats(img, 100, 40, 300, 70);
    expect(inside.min).toBeGreaterThan(170); // plus aucune trace d'encre
    const around = stats(img, 100, 10, 300, 30);
    expect(Math.abs(inside.mean - around.mean)).toBeLessThan(10); // teinte voisine
  });

  it('préserve les caractères voisins et les ignore pour estimer le fond', () => {
    const img = paper(400, 120);
    ink(img, 60, 40, 70, 70); // caractère juste à gauche
    ink(img, 330, 40, 340, 70); // caractère juste à droite
    ink(img, 150, 50, 260, 62); // texte à effacer
    const leftBefore = stats(img, 60, 40, 70, 70).mean;
    eraseBox(img, { x: 100, y: 40, w: 200, h: 30 });
    expect(stats(img, 60, 40, 70, 70).mean).toBe(leftBefore); // voisin intact
    expect(stats(img, 100, 40, 300, 70).min).toBeGreaterThan(170); // pas de bande sombre recopiée
  });

  it('ne recopie pas un trait de bordure situé sous la zone', () => {
    const img = paper(400, 120);
    ink(img, 20, 84, 380, 88, 30); // bordure de tableau juste sous la boîte
    ink(img, 150, 50, 260, 62);
    eraseBox(img, { x: 100, y: 40, w: 200, h: 30 });
    expect(stats(img, 100, 40, 300, 70).min).toBeGreaterThan(170);
  });

  it('suit le dégradé d’éclairage (fond plus sombre à droite)', () => {
    const img = paper(400, 120, 230, -60, 3);
    ink(img, 120, 45, 280, 66);
    eraseBox(img, { x: 100, y: 40, w: 200, h: 30 });
    const l = stats(img, 102, 42, 120, 68).mean;
    const r = stats(img, 280, 42, 298, 68).mean;
    expect(l).toBeGreaterThan(r + 8);
  });

  it('reproduit un grain proche de celui du papier (pas d’aplat artificiel)', () => {
    const img = paper(400, 120, 200, 0, 8);
    ink(img, 120, 45, 280, 66);
    eraseBox(img, { x: 100, y: 40, w: 200, h: 30 });
    const vals = [];
    for (let y = 44; y < 66; y++) for (let x = 110; x < 290; x++) vals.push(img.data[(y * 400 + x) * 4]);
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);
    expect(sd).toBeGreaterThan(2);
  });

  it('reste borné près du bord de l’image et renvoie null si la zone est vide', () => {
    const img = paper(60, 40);
    expect(eraseBox(img, { x: -5, y: -5, w: 20, h: 12 })).not.toBeNull();
    expect(eraseBox(img, { x: 500, y: 500, w: 10, h: 10 })).toBeNull();
    expect(eraseBoxes(img, [{ x: 5, y: 5, w: 10, h: 10 }, { x: 900, y: 9, w: 3, h: 3 }])).toBe(1);
  });

  it('convertit une zone PDF en pixels (origine en haut)', () => {
    expect(pdfBoxToPixels({ x: 10, y: 700, w: 100, h: 12 }, 800, 2)).toEqual({ x: 20, y: 176, w: 200, h: 24 });
  });
});
