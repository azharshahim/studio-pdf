import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildPdfFromJpegs, layoutPage } from '../src/photoPdf.js';

// Plus petit JPEG valide (1×1 px).
const JPEG_1PX = Uint8Array.from(
  atob(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
  ),
  (c) => c.charCodeAt(0)
);

describe('photos → PDF', () => {
  it('A4 portrait : la photo est centrée et proportionnelle', () => {
    const l = layoutPage(3000, 4000, { size: 'a4', margin: 20 });
    expect(l.pageW).toBeCloseTo(595.28, 1);
    expect(l.pageH).toBeCloseTo(841.89, 1);
    expect(l.w / l.h).toBeCloseTo(3000 / 4000, 4);
    expect(l.x).toBeGreaterThanOrEqual(20 - 1e-6);
    expect(l.x + l.w).toBeLessThanOrEqual(l.pageW - 20 + 1e-6);
    expect(l.y + l.h).toBeLessThanOrEqual(l.pageH - 20 + 1e-6);
  });

  it('une photo paysage donne une page paysage', () => {
    const l = layoutPage(4000, 3000, { size: 'a4' });
    expect(l.pageW).toBeGreaterThan(l.pageH);
  });

  it('« taille de la photo » : pas de marge', () => {
    const l = layoutPage(800, 600, { size: 'fit' });
    expect(l.x).toBe(0);
    expect(l.w).toBe(l.pageW);
    expect(l.h).toBe(l.pageH);
  });

  it('construit un PDF avec une page par photo, dans l’ordre', async () => {
    const bytes = await buildPdfFromJpegs([
      { jpeg: JPEG_1PX, width: 1, height: 2 },
      { jpeg: JPEG_1PX, width: 2, height: 1 },
      { jpeg: JPEG_1PX, width: 1, height: 1 },
    ]);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    const [a, b] = [doc.getPage(0).getSize(), doc.getPage(1).getSize()];
    expect(a.height).toBeGreaterThan(a.width);
    expect(b.width).toBeGreaterThan(b.height);
  });
});

import { boxFromPixels } from '../src/photoPdf.js';

describe('détection du cadre utile (rognage automatique)', () => {
  const make = (w, h, fn) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = fn(x, y);
        const i = (y * w + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
    return d;
  };

  it('retire les barres noires en haut et en bas', () => {
    const w = 100;
    const h = 200;
    // contenu clair avec du texte (bruit) entre les lignes 40 et 160
    const d = make(w, h, (x, y) => (y < 40 || y >= 160 ? 0 : (x * 7 + y * 13) % 5 === 0 ? 20 : 240));
    const box = boxFromPixels(d, w, h);
    expect(box).not.toBeNull();
    expect(box.t).toBeCloseTo(0.2, 1);
    expect(box.b).toBeCloseTo(0.8, 1);
    expect(box.l).toBeLessThan(0.02);
    expect(box.r).toBeGreaterThan(0.98);
  });

  it('ne touche pas une image sans bord uni', () => {
    const d = make(80, 80, (x, y) => ((x * 31 + y * 17) % 97) * 2);
    expect(boxFromPixels(d, 80, 80)).toBeNull();
  });

  it('n’efface pas une image presque entièrement unie', () => {
    const d = make(80, 80, () => 0);
    expect(boxFromPixels(d, 80, 80)).toBeNull();
  });
});

import { shadowPixels } from '../src/photoPdf.js';

describe('suppression des ombres', () => {
  it('rend le papier uniforme malgré un dégradé d’éclairage et garde l’encre sombre', () => {
    const w = 64;
    const h = 64;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const light = 120 + (x / w) * 120; // ombre à gauche, lumière à droite
        const ink = x === 32 && y > 20 && y < 44;
        const v = ink ? light * 0.2 : light;
        const i = (y * w + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    const small = new Uint8ClampedArray(data); // même taille : fond estimé = flou de l’image
    shadowPixels(data, w, h, small, w, h);
    const paperLeft = data[(10 * w + 4) * 4];
    const paperRight = data[(10 * w + 58) * 4];
    expect(Math.abs(paperLeft - paperRight)).toBeLessThan(40);
    expect(data[(32 * w + 32) * 4]).toBeLessThan(paperLeft * 0.8);
  });
});
