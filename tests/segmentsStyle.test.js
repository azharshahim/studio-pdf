import { describe, it, expect } from 'vitest';
import { groupOcrWords, styleDiffers } from '../src/ocrGrouping.js';
import { buildLines } from '../src/pdfEngine.js';

const w = (text, x0, extra = {}) => ({ text, bbox: { x0, y0: 100, x1: x0 + text.length * 8, y1: 114 }, confidence: 90, ...extra });

describe('OCR : un bloc par style', () => {
  it('sépare le libellé normal et le montant en gras, même à un espace d’écart', () => {
    const segs = groupOcrWords([
      w('NET', 10, { bold: false }),
      w('SOCIAL', 40, { bold: false }),
      w('2102,08', 96, { bold: true }),
      w('€', 156, { bold: false }),
    ]);
    expect(segs.map((s) => s.text)).toEqual(['NET SOCIAL', '2102,08 €']);
  });
  it('garde un seul bloc quand le style est le même', () => {
    const segs = groupOcrWords([w('Salaire', 10, { bold: false }), w('de', 70, { bold: false }), w('base', 90, { bold: false })]);
    expect(segs).toHaveLength(1);
  });
  it('un mot court (ponctuation, devise) ne coupe jamais', () => {
    expect(styleDiffers({ text: 'Total', bold: true }, { text: '€', bold: false })).toBe(false);
  });
});

const it1 = (str, x, color) => ({ str, transform: [10, 0, 0, 10, x, 700], width: str.length * 5, height: 10, fontName: 'f1', color });
const traits = { f1: { family: 'Helvetica', bold: false, italic: false, name: 'Arial' } };

describe('PDF natif : un bloc par couleur', () => {
  it('libellé gris + montant bleu sur la même ligne = deux blocs', () => {
    const lines = buildLines([it1('NET SOCIAL', 10, '#6a708c'), it1('2102,08', 62, '#1f3fc4')], {}, 1, traits);
    expect(lines.map((l) => l.text)).toEqual(['NET SOCIAL', '2102,08']);
    expect(lines.map((l) => l.color)).toEqual(['#6a708c', '#1f3fc4']);
  });
  it('des encres presque identiques restent ensemble', () => {
    const lines = buildLines([it1('NET', 10, '#151a2e'), it1('SOCIAL', 30, '#1a1f33')], {}, 1, traits);
    expect(lines).toHaveLength(1);
  });
});

describe('OCR : libellé et montant final = deux blocs', () => {
  const nums = (words) => groupOcrWords(words).map((s) => s.text);
  it('NET SOCIAL 2102,08 €', () => {
    expect(nums([w('NET', 10), w('SOCIAL', 40), w('2102,08', 96), w('€', 156)])).toEqual(['NET SOCIAL', '2102,08 €']);
  });
  it('un montant à milliers « 1 477,95 € » reste entier', () => {
    expect(nums([w('SOCIAL', 10), w('1', 66), w('477,95', 80), w('€', 130)])).toEqual(['SOCIAL', '1 477,95 €']);
  });
  it('un montant seul ou une phrase sans montant ne bougent pas', () => {
    expect(nums([w('2102,08', 10), w('€', 70)])).toEqual(['2102,08 €']);
    expect(nums([w('Anc.', 10), w('0', 50), w('ans', 62)])).toEqual(['Anc. 0 ans']);
  });
  it('une date ou un entier simple ne sont pas des montants', () => {
    expect(nums([w('Entrée', 10), w('01/03/2026', 70)])).toEqual(['Entrée 01/03/2026']);
    expect(nums([w('Salaire', 10), w('base', 60), w('151', 100)])).toEqual(['Salaire base 151']);
  });
});
