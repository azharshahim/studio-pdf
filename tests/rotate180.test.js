import { describe, it, expect } from 'vitest';
import { mirrorBox, mirrorLine, unmirrorUnit } from '../src/rotate180.js';
import { groupLinesIntoParagraphs } from '../src/paragraphs.js';

const VIEW = [0, 0, 600, 800];
const line = (id, text, x, y, w = 200) => ({ id, text, source: 'pdf', font: 'Helvetica', fontSize: 10, bbox: { x, y, w, h: 11.4 }, baseline: y + 2.6 });

describe('pages /Rotate 180', () => {
  it('retourner deux fois redonne la boîte d’origine', () => {
    const b = { x: 40, y: 700, w: 120, h: 12 };
    expect(mirrorBox(mirrorBox(b, VIEW), VIEW)).toEqual(b);
  });
  it('un paragraphe tête-bêche se regroupe dans le bon ordre et revient dans le repère du fichier', () => {
    // Dans le repère du fichier, la ligne affichée en haut est la plus basse (y petit).
    const first = line('a', 'Première ligne du paragraphe qui', 360, 77);
    const second = line('b', 'continue sur la seconde ligne.', 360, 90);
    const flipped = [first, second].map((l) => mirrorLine(l, VIEW));
    const [unit] = groupLinesIntoParagraphs(flipped);
    expect(unit.text).toBe('Première ligne du paragraphe qui continue sur la seconde ligne.');
    const back = unmirrorUnit(unit, VIEW);
    expect(back.lines.map((l) => l.id)).toEqual(['a', 'b']);
    // La boîte couvre les deux lignes d'origine, dans le repère du fichier.
    expect(back.bbox.x).toBeCloseTo(360, 3);
    expect(back.bbox.y).toBeCloseTo(77, 3);
    expect(back.bbox.y + back.bbox.h).toBeCloseTo(90 + 11.4, 3);
    // Ligne de base « à l'endroit » : sous la première ligne affichée, c'est-à-dire à y + h - décalage du haut.
    expect(back.baseline).toBeGreaterThan(back.bbox.y);
    expect(back.baseline).toBeLessThan(back.bbox.y + back.bbox.h);
    expect(back.rot180).toBe(true);
  });
});
