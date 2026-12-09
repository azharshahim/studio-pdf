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

describe('même famille et même graisse, mais polices différentes', () => {
  const same = {
    f1: { family: 'Helvetica', bold: false, italic: false, name: 'ABCDEF+Arial' },
    f2: { family: 'Helvetica', bold: false, italic: false, name: 'GHIJKL+Verdana' },
    f3: { family: 'Helvetica', bold: false, italic: false, name: 'MNOPQR+Arial' },
  };
  it('ouvre un cadre séparé pour chaque police détectée', () => {
    const lines = buildLines(
      [item('Bonjour', 10, 'f1', 40), item('Monde', 54, 'f2', 30), item('fin', 88, 'f1', 15)],
      {},
      1,
      Object.fromEntries(Object.entries(same).map(([k, v]) => [k, { ...v, name: v.name }]))
    );
    expect(lines.map((l) => l.text)).toEqual(['Bonjour', 'Monde', 'fin']);
  });
  it('ne coupe pas deux sous-ensembles de la même police', () => {
    const lines = buildLines([item('Bonjour', 10, 'f1', 40), item('Monde', 54, 'f3', 30)], {}, 1, same);
    expect(lines).toHaveLength(1);
  });
});
