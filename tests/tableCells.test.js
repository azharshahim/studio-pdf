import { describe, it, expect } from 'vitest';
import { buildLines } from '../src/pdfEngine.js';

const it_ = (str, x, w) => ({ str, transform: [9, 0, 0, 9, x, 300], width: w, height: 9, fontName: 'f' });

describe('cellules de tableau séparées par un grand « espace »', () => {
  it('ne fusionne pas « 2388239 », « 12/02 » et « 12/02 » (espaces de 16 pt)', () => {
    const items = [
      it_('2388239', 291, 35),
      it_(' ', 326, 16.3),
      it_('12/02', 342.3, 22.5),
      it_(' ', 364.8, 17.1),
      it_('12/02', 381.9, 22.5),
    ];
    expect(buildLines(items, {}, 1).map((l) => l.text)).toEqual(['2388239', '12/02', '12/02']);
  });
  it('garde les mots d\'une phrase (espace normal)', () => {
    const items = [it_('salaire', 100, 30), it_(' ', 130, 2.5), it_('janvier', 132.5, 28)];
    expect(buildLines(items, {}, 1).map((l) => l.text)).toEqual(['salaire janvier']);
  });
});

describe('montant coupé après la virgule', () => {
  it('garde « 2147, » + « 48€ » en un seul bloc malgré le grand vide', () => {
    const items = [
      { str: '2147,', transform: [11.8, 0, 0, 11.8, 413, 130.9], width: 29.4, height: 12, fontName: 'f' },
      { str: ' ', transform: [11.8, 0, 0, 11.8, 442.5, 130.9], width: 24.5, height: 12, fontName: 'f' },
      { str: '48€', transform: [12, 0, 0, 12, 467, 130.7], width: 20, height: 12, fontName: 'f' },
    ];
    expect(buildLines(items, {}, 1).map((l) => l.text)).toEqual(['2147,48€']);
  });
});
