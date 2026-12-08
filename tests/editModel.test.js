import { describe, expect, it } from 'vitest';
import { applyOriginalStyles, buildEditFromLine, buildEditFromParagraph, colorDistance, editFirstIndent, lineWordTokens } from '../src/editModel.js';
import { buildUnitFromGroup } from '../src/paragraphs.js';

let seq = 0;
const baseEnv = (over = {}) => ({
  uid: (p) => `${p}-${++seq}`,
  ready: true,
  sampleColors: () => ({ bg: '#ffffff', fg: '#111111', found: true }),
  // 6 px par caractère à 20 px : largeur proportionnelle au texte.
  measureText: (_font, _italic, bold, px, text) => text.length * (px * 0.3) * (bold ? 1.1 : 1),
  pageWidth: 595,
  ...over,
});

const line = (over = {}) => ({
  id: 'p1-s1',
  text: 'Montant dû : 2147,48 €',
  source: 'pdf',
  font: 'Helvetica',
  fontSize: 12,
  bold: false,
  italic: false,
  baseline: 700,
  bbox: { x: 60, y: 697, w: 140, h: 13.7 },
  ...over,
});

describe('editModel : buildEditFromLine', () => {
  it('reprend la ligne d’origine telle quelle (texte natif)', () => {
    const e = buildEditFromLine(line(), 1, baseEnv());
    expect(e).toMatchObject({
      page: 1,
      kind: 'edit',
      lineId: 'p1-s1',
      source: 'pdf',
      hiddenLayer: false,
      text: 'Montant dû : 2147,48 €',
      originalText: 'Montant dû : 2147,48 €',
      font: 'Helvetica',
      size: 12,
      bold: false,
      lineHeight: 1.16,
      color: '#111111',
      bg: '#ffffff',
      fit: false,
    });
    expect(e.bbox).toEqual({ x: 60, y: 697, w: 140, h: 13.7 });
  });

  it('scan : police et graisse estimées, taille bornée par la hauteur d’encre', () => {
    const scanStyle = { font: 'Arimo', size: 40, scale: 1, bold: true, charSpacing: 0.4 };
    const e = buildEditFromLine(line({ source: 'ocr', hiddenLayer: true, bold: undefined }), 1, baseEnv({ scanStyle }));
    expect(e.font).toBe('Arimo');
    expect(e.bold).toBe(true);
    expect(e.fit).toBe(true);
    expect(e.charSpacing).toBe(0.4);
    expect(e.size).toBe(20.5); // min(40, 13.7 × 1.5) arrondi à 0,5
  });

  it('chaque mot garde sa couleur d’origine (styles par segment)', () => {
    const sampleColors = (b) => ({ bg: '#ffffff', fg: b.x > 140 ? '#cc0000' : '#000000', found: true });
    const e = buildEditFromLine(line(), 1, baseEnv({ sampleColors }));
    expect(e.runs).toBeTruthy();
    const red = e.runs.find((r) => r.text.includes('2147'));
    const black = e.runs.find((r) => r.text.includes('Montant'));
    expect(red.color).toBe('#cc0000');
    expect(black.color).toBe('#000000');
  });

  it('vue non prête : pas d’échantillonnage par mot, un seul style', () => {
    const e = buildEditFromLine(line(), 1, baseEnv({ ready: false }));
    expect(e.runs).toBeUndefined();
  });
});

describe('editModel : buildEditFromParagraph', () => {
  const group = (n = 5, size = 10.3, pitch = 12.4) =>
    Array.from({ length: n }, (_, i) => {
      const baseline = 760 - i * pitch;
      return {
        id: `p1-s${i}`,
        text: `ligne ${i + 1} du paragraphe`,
        bbox: { x: 50, y: baseline - size * 0.2, w: 300, h: size },
        baseline,
        font: 'Helvetica',
        fontSize: size,
        bold: false,
        italic: false,
        source: 'pdf',
      };
    });

  it('garde la taille native et le pas d’interligne d’origine', () => {
    const unit = buildUnitFromGroup(group());
    const e = buildEditFromParagraph(unit, 1, baseEnv());
    expect(e).toMatchObject({ paragraph: true, wrap: true, kind: 'edit', lineId: 'p1-s0', size: 10.3 });
    expect(e.lineIds).toHaveLength(5);
    expect(Math.abs(e.size * e.lineHeight - 12.4)).toBeLessThan(0.01);
    expect(e.origBboxes).toHaveLength(5);
    expect(e.text.startsWith('ligne 1 du paragraphe ligne 2')).toBe(true);
  });

  it('élargit le cadre si une ligne d’origine est plus large, sans sortir de la page', () => {
    const unit = buildUnitFromGroup(group());
    const wide = baseEnv({ measureText: () => 400, pageWidth: 595 });
    const e = buildEditFromParagraph(unit, 1, wide);
    expect(e.bbox.w).toBe(401);
    const narrowPage = baseEnv({ measureText: () => 400, pageWidth: 300 });
    const e2 = buildEditFromParagraph(unit, 1, narrowPage);
    expect(e2.bbox.x + e2.bbox.w).toBeLessThanOrEqual(300 - 6);
  });

  it('un paragraphe de scan prend la taille estimée, arrondie à 0,5', () => {
    const unit = buildUnitFromGroup(group().map((l) => ({ ...l, source: 'ocr' })));
    const scanStyle = { font: 'Arimo', size: 10.3, scale: 1, bold: false };
    const e = buildEditFromParagraph(unit, 1, baseEnv({ scanStyle }));
    expect(e.size).toBe(10.5);
    expect(Math.abs(e.size * e.lineHeight - 12.4)).toBeLessThan(0.01);
  });
});

describe('editModel : utilitaires purs', () => {
  it('colorDistance', () => {
    expect(colorDistance('#000000', '#000000')).toBe(0);
    expect(Math.round(colorDistance('#000000', '#ffffff'))).toBe(442);
  });
  it('editFirstIndent : seulement pour un bloc à reflux aligné à gauche ou justifié', () => {
    expect(editFirstIndent({ wrap: true, indent: 20, bbox: { w: 200 } })).toBe(20);
    expect(editFirstIndent({ wrap: true, indent: 500, bbox: { w: 200 } })).toBe(120);
    expect(editFirstIndent({ wrap: true, indent: 20, align: 'center', bbox: { w: 200 } })).toBe(0);
    expect(editFirstIndent({ wrap: false, indent: 20, bbox: { w: 200 } })).toBe(0);
  });
  it('lineWordTokens : mots OCR retrouvés dans l’ordre, sinon position estimée', () => {
    const l = line({ text: 'un deux', words: [{ text: 'un', bbox: { x: 1, y: 2, w: 3, h: 4 } }, { text: 'deux', bbox: { x: 9, y: 2, w: 3, h: 4 } }] });
    expect(lineWordTokens(l, 5).map((t) => [t.start, t.end])).toEqual([[5, 7], [8, 12]]);
    const est = lineWordTokens(line({ text: 'ab cd' }), 0, baseEnv());
    expect(est).toHaveLength(2);
    expect(est[1].bbox.x).toBeGreaterThan(est[0].bbox.x);
  });
  it('applyOriginalStyles sans vue prête ne change rien', () => {
    const e = { text: 'a b', bold: false, italic: false };
    expect(applyOriginalStyles(e, [], { ready: false })).toBe(e);
    expect(e.runs).toBeUndefined();
  });
});
