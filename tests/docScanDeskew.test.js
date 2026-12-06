import { describe, expect, it } from 'vitest';
import { deskewFromGray } from '../src/docScan.js';

/** Page blanche avec des lignes de texte (barres sombres), inclinée de `deg`. */
function page(w, h, deg) {
  const g = new Float32Array(w * h).fill(255);
  const rad = (deg * Math.PI) / 180;
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      // coordonnées dans le repère de la page avant rotation
      const ry = -dx * Math.sin(rad) + dy * Math.cos(rad);
      const rx = dx * Math.cos(rad) + dy * Math.sin(rad);
      if (Math.abs(rx) < w * 0.4 && Math.abs(ry) < h * 0.4 && Math.round(ry) % 14 < 5) g[y * w + x] = 20;
    }
  }
  return g;
}

describe('redressement', () => {
  it('ne touche pas une page droite', () => {
    expect(deskewFromGray(page(320, 420, 0), 320, 420).angle).toBe(0);
  });
  it('détecte une inclinaison de 4° ', () => {
    const r = deskewFromGray(page(320, 420, 4), 320, 420);
    expect(Math.abs(r.angle)).toBeGreaterThan(3);
    expect(Math.abs(r.angle)).toBeLessThan(5);
  });
  it('détecte les deux sens', () => {
    const a = deskewFromGray(page(320, 420, 4), 320, 420).angle;
    const b = deskewFromGray(page(320, 420, -4), 320, 420).angle;
    expect(a * b).toBeLessThan(0);
  });
  it('page vide : 0', () => {
    expect(deskewFromGray(new Float32Array(100 * 100).fill(255), 100, 100).angle).toBe(0);
  });
});
