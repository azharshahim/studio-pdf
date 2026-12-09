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

describe('texte à l’envers (page /Rotate 180, scans)', () => {
  const flipped = (str, x, w) => ({ str, transform: [-10, 0, 0, -10, x, 100], width: w, height: 10, fontName: 'f1' });
  const tr = { f1: { family: 'Helvetica', bold: false, italic: false, name: 'Arial' } };
  it('lit les mots dans le bon ordre et place la boîte dans le repère du fichier', () => {
    // Écrit tête-bêche : « Bonjour » commence à x = 200 et court vers la gauche, « monde » suit à 148.
    const lines = buildLines([flipped('Bonjour', 200, 40), flipped('monde', 154, 30)], {}, 1, tr);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe('Bonjour monde');
    expect(lines[0].rot180).toBe(true);
    // La boîte couvre [124, 200] dans le repère du fichier (le texte court vers la gauche).
    expect(lines[0].bbox.x).toBeCloseTo(124, 0);
    expect(lines[0].bbox.x + lines[0].bbox.w).toBeCloseTo(200, 0);
    // Ligne de base « à l'endroit » : pied de la boîte + 26 % du corps.
    expect(lines[0].baseline).toBeCloseTo(lines[0].bbox.y + 2.6, 1);
  });
  it('un texte à l’endroit n’est pas marqué', () => {
    const lines = buildLines([{ str: 'Bonjour', transform: [10, 0, 0, 10, 20, 100], width: 40, height: 10, fontName: 'f1' }], {}, 1, tr);
    expect(lines[0].rot180).toBeUndefined();
  });
});
