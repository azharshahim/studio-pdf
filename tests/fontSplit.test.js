import { describe, it, expect } from 'vitest';
import { buildLines } from '../src/pdfEngine.js';

const item = (str, x, fontName, w) => ({ str, transform: [10, 0, 0, 10, x, 700], width: w, height: 10, fontName });
const traits = {
  f1: { family: 'Helvetica', bold: false, italic: false },
  f2: { family: 'Courier', bold: false, italic: false },
};

describe('une ligne qui change de police donne un bloc par police', () => {
  it('sépare le texte normal et le numéro en chasse fixe, même sans gras', () => {
    const lines = buildLines([item('Mat.', 10, 'f1', 20), item('S301', 32, 'f2', 24)], {}, 1, traits);
    expect(lines.map((l) => l.text)).toEqual(['Mat.', 'S301']);
  });
  it('garde une seule ligne pour une même police', () => {
    const lines = buildLines([item('Mat.', 10, 'f1', 20), item('S301', 32, 'f1', 24)], {}, 1, traits);
    expect(lines).toHaveLength(1);
  });
});
