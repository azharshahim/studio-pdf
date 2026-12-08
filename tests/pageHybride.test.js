import { describe, expect, it } from 'vitest';
import { mergeNativeAndOcrLines } from '../src/pageLines.js';

const native = (id, x, y, w = 200, h = 12) => ({ id, text: `natif ${id}`, source: 'pdf', bbox: { x, y, w, h } });
const ocr = (id, x, y, w = 200, h = 12) => ({ id, text: `ocr ${id}`, source: 'ocr', bbox: { x, y, w, h } });

describe('page hybride : texte natif + zones OCR (risque 9)', () => {
  it('garde les lignes OCR qui ne recouvrent aucune ligne native', () => {
    const merged = mergeNativeAndOcrLines([native('n1', 50, 700)], [ocr('o1', 50, 400)]);
    expect(merged.map((l) => l.id)).toEqual(['n1', 'o1']);
  });

  it('écarte une ligne OCR qui double une ligne native (même zone)', () => {
    const merged = mergeNativeAndOcrLines([native('n1', 50, 700)], [ocr('o1', 52, 701, 190, 11), ocr('o2', 50, 400)]);
    expect(merged.map((l) => l.id)).toEqual(['n1', 'o2']);
  });

  it('sans texte natif : uniquement l’OCR ; sans OCR : uniquement le natif', () => {
    expect(mergeNativeAndOcrLines([], [ocr('o1', 50, 400)]).map((l) => l.id)).toEqual(['o1']);
    expect(mergeNativeAndOcrLines([native('n1', 50, 700)], []).map((l) => l.id)).toEqual(['n1']);
    expect(mergeNativeAndOcrLines(null, null)).toEqual([]);
  });

  it('renvoie les lignes de haut en bas dans l’ordre de lecture', () => {
    const merged = mergeNativeAndOcrLines([native('n1', 50, 700), native('n2', 50, 300)], [ocr('o1', 50, 500)]);
    expect(merged.map((l) => l.id)).toEqual(['n1', 'o1', 'n2']);
  });
});
