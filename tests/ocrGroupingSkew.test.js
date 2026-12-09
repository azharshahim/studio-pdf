import { describe, it, expect } from 'vitest';
import { groupOcrWords, estimateSkew } from '../src/ocrGrouping.js';

/** Une ligne de `n` mots, inclinée de `slope` (dy/dx), mots de 40×12 espacés de 8. */
function skewedLine(n, y, slope, text = 'mot', extra = {}) {
  return Array.from({ length: n }, (_, k) => {
    const x0 = 20 + k * 48;
    const yy = y + slope * x0;
    return { text: `${text}${k}`, bbox: { x0, y0: yy, x1: x0 + 40, y1: yy + 12 }, confidence: 90, ...extra };
  });
}

describe('regroupement des mots OCR en vraies lignes', () => {
  it('estime l’inclinaison du scan', () => {
    const words = [...skewedLine(24, 40, 0.02), ...skewedLine(24, 80, 0.02)];
    const items = words.map((w) => ({ x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, h: 12 }));
    expect(estimateSkew(items)).toBeGreaterThan(0.015);
    expect(estimateSkew(items)).toBeLessThan(0.025);
  });

  it('garde une longue ligne inclinée en un seul bloc (au lieu d’un bloc par mot)', () => {
    const words = skewedLine(24, 40, 0.025);
    const segs = groupOcrWords(words);
    expect(segs).toHaveLength(1);
    expect(segs[0].words).toHaveLength(24);
  });

  it('sépare toujours deux lignes consécutives inclinées', () => {
    const words = [...skewedLine(24, 40, 0.02, 'a'), ...skewedLine(24, 62, 0.02, 'b')];
    const segs = groupOcrWords(words);
    expect(segs).toHaveLength(2);
    expect(segs[0].text.startsWith('a0')).toBe(true);
    expect(segs[1].text.startsWith('b0')).toBe(true);
  });

  it('sépare les colonnes d’un tableau (grand vide) mais pas les mots voisins', () => {
    const left = skewedLine(3, 40, 0, 'g');
    const right = skewedLine(3, 40, 0, 'd').map((w) => ({ ...w, bbox: { ...w.bbox, x0: w.bbox.x0 + 400, x1: w.bbox.x1 + 400 } }));
    const segs = groupOcrWords([...left, ...right]);
    expect(segs).toHaveLength(2);
  });
});

describe('gras prudent', () => {
  const page = (ratios) =>
    ratios.flatMap((row, r) =>
      row.map((ratio, k) => ({
        text: `mot${r}${k}`,
        bbox: { x0: 20 + k * 48, y0: 40 + r * 24, x1: 60 + k * 48, y1: 52 + r * 24 },
        confidence: 90,
        ratio,
      })),
    );

  it('ne met pas en gras une ligne normale à cause d’un mot un peu épais', () => {
    const segs = groupOcrWords(page([[0.14, 0.15, 0.14, 0.18, 0.14], [0.14, 0.13, 0.15, 0.14, 0.14], [0.14, 0.14, 0.14, 0.14]]));
    expect(segs).toHaveLength(3);
    expect(segs.every((s) => s.bold === false)).toBe(true);
    expect(segs.flatMap((s) => s.words).every((w) => w.bold === false)).toBe(true);
  });

  it('met en gras un titre franchement gras, sans toucher au reste', () => {
    const segs = groupOcrWords(page([[0.27, 0.28, 0.26], [0.14, 0.14, 0.13, 0.15], [0.14, 0.14, 0.14, 0.15], [0.14, 0.13, 0.14], [0.14, 0.15, 0.14], [0.14, 0.14]]));
    expect(segs[0].bold).toBe(true);
    expect(segs.slice(1).every((s) => s.bold === false)).toBe(true);
  });

  it('une ligne mixte (libellé gras + valeur normale) donne un bloc par style', () => {
    const segs = groupOcrWords(page([[0.14, 0.14, 0.14], [0.14, 0.15, 0.14], [0.14, 0.14, 0.14], [0.26, 0.27, 0.14, 0.14, 0.14]]));
    expect(segs).toHaveLength(5);
    const [label, value] = segs.slice(3);
    expect(label.bold).toBe(true);
    expect(label.words.map((w) => w.bold)).toEqual([true, true]);
    expect(value.bold).toBe(false);
    expect(value.words.map((w) => w.bold)).toEqual([false, false, false]);
  });

  it('un seul mot légèrement épais dans une ligne normale reste normal', () => {
    const segs = groupOcrWords(page([[0.14, 0.14, 0.14], [0.14, 0.14, 0.14], [0.14, 0.14, 0.14], [0.14, 0.22, 0.14, 0.14]]));
    expect(segs[3].words.every((w) => w.bold === false)).toBe(true);
  });
});

import { decideWeights } from '../src/ocrGrouping.js';

describe('gros titre dégradé', () => {
  const mk = (text, h, ratio) => ({ text, h, ratio });
  it('un grand titre à trait un peu épais est gras, un grand titre fin reste normal', () => {
    const body = Array.from({ length: 8 }, () => ({ items: [mk('Texte courant', 20, 0.13)] }));
    const bigBold = { items: [mk('Acompte', 44, 0.16), mk('versé', 44, 0.165)] };
    const bigThin = { items: [mk('Facture', 44, 0.12)] };
    const pageRatios = [...body.flatMap((r) => r.items.map((i) => i.ratio)), 0.16, 0.165, 0.12];
    decideWeights([...body, bigBold, bigThin], pageRatios);
    expect(bigBold.items.every((i) => i.bold)).toBe(true);
    expect(bigThin.items.every((i) => !i.bold)).toBe(true);
    expect(body.every((r) => !r.items[0].bold)).toBe(true);
  });
});
