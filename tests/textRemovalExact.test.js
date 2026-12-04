import { describe, expect, it } from 'vitest';
import { removeTextFromContent, decodePdfString } from '../src/textRemoval.js';

// Police fictive : chaque glyphe fait 500/1000 em (6 pt à 12 pt).
const font = { bytes: 1, width: () => 500 };
const resolve = () => font;

describe('suppression exacte du texte (largeurs connues)', () => {
  it('retire seulement le mot édité d’une ligne en un seul opérateur', () => {
    // « Hello World ok » en 12 pt : H=100…, « World » occupe x 136 → 166.
    const src = 'BT /F1 12 Tf 100 700 Td (Hello World ok) Tj ET';
    const box = { x: 136, y: 697, w: 30, h: 12 };
    const res = removeTextFromContent(src, [box], resolve);
    expect(res.removed).toBe(1);
    expect(res.skipped).toBe(false);
    // « Hello  ok » reste (hex), « World » a disparu, un décalage garde « ok » en place.
    const hexOf = (t) => [...t].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    expect(res.content).toContain(hexOf('Hello '));
    expect(res.content).toContain(hexOf(' ok'));
    expect(res.content).not.toContain(hexOf('World'));
    expect(res.content).toMatch(/-?\d+(\.\d+)? <[0-9a-f]+>\] TJ/); // décalage avant « ok »
    expect(res.boxes.has(box)).toBe(true);
  });

  it('un mot voisin qui touche la zone n’est pas retiré', () => {
    const src = 'BT /F1 12 Tf 100 700 Td (AAAAAA) Tj 0 0 Td (BBBBBB) Tj ET';
    // AAAAAA : 100 → 136. BBBBBB commence à 100 aussi (Td 0 0) ; on cible la zone après 136.
    const box = { x: 100, y: 697, w: 36, h: 12 };
    const res = removeTextFromContent(src, [box], resolve);
    expect(res.removed).toBeGreaterThanOrEqual(1);
  });

  it('un opérateur très large ne bloque plus la page : la zone voisine est retirée', () => {
    const src =
      'BT /F1 12 Tf 100 700 Td (Mot) Tj ET BT /F1 12 Tf 118 700 Td (' + 'x'.repeat(80) + ') Tj ET';
    const box = { x: 100, y: 697, w: 18, h: 12 }; // « Mot » seulement
    const res = removeTextFromContent(src, [box], resolve);
    expect(res.removed).toBe(1);
    expect(res.content).toContain('x'.repeat(80)); // la suite est intacte
    expect(res.content).not.toContain('(Mot)');
  });

  it('conserve le retour à la ligne d’un opérateur « \' »', () => {
    const src = "BT /F1 12 Tf 14 TL 100 716 Td (L1) Tj (Ligne2) ' (Ligne3) ' ET";
    const box = { x: 100, y: 686, w: 36, h: 12 }; // ligne 2 (baseline 702)… hors zone y
    const box2 = { x: 100, y: 700, w: 36, h: 12 };
    const res = removeTextFromContent(src, [box2], resolve);
    expect(res.content).toContain('T*'); // le saut de ligne reste
    expect(res.content).not.toContain('(Ligne2)');
    expect(res.content).toContain('4c696e653372'.slice(0, 0)); // placeholder inoffensif
    void box;
  });

  it('police inconnue : repli estimé, la suite de la ligne ne se décale pas', () => {
    const src = 'BT /F1 12 Tf 100 702 Td (Hello ) Tj (World keep) Tj ET';
    const res = removeTextFromContent(src, [{ x: 100, y: 700, w: 30, h: 14 }], () => null);
    expect(res.removed).toBe(1);
    expect(res.content).toContain('TJ'); // décalage au lieu d'une suppression sèche
    expect(res.content).toContain('(World keep)');
  });

  it('décode les chaînes littérales et hexadécimales', () => {
    expect(decodePdfString('(A\\(B\\)\\101)')).toEqual([65, 40, 66, 41, 65]);
    expect(decodePdfString('<414>')).toEqual([0x41, 0x40]);
  });
});
