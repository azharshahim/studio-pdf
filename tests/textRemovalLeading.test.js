import { describe, expect, it } from 'vitest';
import { removeTextFromContent } from '../src/textRemoval.js';

describe('suppression du texte : interligne serré', () => {
  // Texte 11 pt, interligne 14 pt (reportlab, Word…) : seule la ligne éditée doit disparaître.
  const stream =
    'BT 1 0 0 1 72 700 Tm /F2 11 Tf 14 TL (Ligne un) Tj T* (Ligne deux) Tj T* (Ligne trois) Tj T* ET';

  it('ne retire pas la ligne située juste au-dessus', () => {
    const box = { x: 72, y: 683.14, w: 60, h: 12.54 }; // ligne deux, base à 686
    const res = removeTextFromContent(stream, [box]);
    expect(res.removed).toBe(1);
    expect(res.content).toContain('(Ligne un)');
    expect(res.content).not.toContain('(Ligne deux)');
    expect(res.content).toContain('(Ligne trois)');
  });
});
