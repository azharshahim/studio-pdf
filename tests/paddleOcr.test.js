import { describe, expect, it } from 'vitest';
import { buildCharset, ctcDecode, detPostprocess, recPreprocess, sortBoxes, wordsFromCtc } from '../src/paddleOcr.js';

describe('PaddleOCR : calculs purs', () => {
  it('construit la table des caractères avec blanc en tête et espace à la fin', () => {
    const cs = buildCharset('a\nb\nc\n');
    expect(cs).toEqual(['', 'a', 'b', 'c', ' ']);
  });

  it('décode le CTC (répétitions fusionnées, blancs ignorés) et situe chaque caractère', () => {
    const cs = ['', 'a', 'b', ' '];
    // pas de temps : a a _ b _ espace b
    const seq = [1, 1, 0, 2, 0, 3, 2];
    const C = 4;
    const probs = new Float32Array(seq.length * C);
    seq.forEach((c, t) => (probs[t * C + c] = 0.9));
    const d = ctcDecode(probs, seq.length, C, cs);
    expect(d.text).toBe('ab b');
    expect(d.chars.map((c) => c.t)).toEqual([0, 3, 5, 6]);
    expect(d.conf).toBeCloseTo(90, 5);
  });

  it('calcule la boîte de chaque mot depuis les pas de temps', () => {
    const chars = [
      { ch: 'a', t: 0, p: 1 },
      { ch: 'b', t: 1, p: 1 },
      { ch: ' ', t: 2, p: 1 },
      { ch: 'c', t: 6, p: 0.5 },
    ];
    const words = wordsFromCtc(chars, 10, { x0: 100, y0: 5, x1: 200, y1: 25 });
    expect(words.map((w) => w.text)).toEqual(['ab', 'c']);
    expect(words[0].bbox.x0).toBeCloseTo(100);
    expect(words[0].bbox.x1).toBeCloseTo(120);
    expect(words[1].bbox.x0).toBeCloseTo(160);
    expect(words[1].confidence).toBeCloseTo(50);
  });

  it('détecte des lignes dans une carte de probabilité et les ordonne', () => {
    const w = 80;
    const h = 60;
    const prob = new Float32Array(w * h);
    const fill = (x0, y0, x1, y1) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) prob[y * w + x] = 0.9;
    };
    fill(30, 30, 70, 38); // ligne du bas, à droite
    fill(5, 8, 45, 16); // ligne du haut
    const boxes = sortBoxes(detPostprocess(prob, w, h));
    expect(boxes).toHaveLength(2);
    expect(boxes[0].y0).toBeLessThan(boxes[1].y0);
    expect(boxes[0].x0).toBeLessThanOrEqual(5);
    expect(boxes[0].x1).toBeGreaterThanOrEqual(45);
  });

  it('ignore le bruit trop petit ou peu sûr', () => {
    const prob = new Float32Array(40 * 40);
    prob[5 * 40 + 5] = 0.9;
    for (let x = 10; x < 30; x++) for (let y = 20; y < 26; y++) prob[y * 40 + x] = 0.35;
    expect(detPostprocess(prob, 40, 40)).toHaveLength(0);
  });

  it('prépare une ligne à la hauteur 48 avec largeur proportionnelle', () => {
    const w = 200;
    const h = 100;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    const r = recPreprocess(rgba, w, h, { x0: 10, y0: 10, x1: 110, y1: 34 });
    expect(r.dw).toBe(200);
    expect(r.data.length).toBe(3 * 48 * 200);
    expect(r.data[0]).toBeCloseTo(1, 5);
  });
});
