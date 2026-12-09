import { describe, it, expect } from 'vitest';
import { buildLines, textFillColors } from '../src/pdfEngine.js';
import { buildEditFromLine, buildEditFromParagraph } from '../src/editModel.js';

const OPS = { save: 10, restore: 11, setFillRGBColor: 59, showText: 44, showSpacedText: 45, nextLineShowText: 46, nextLineSetSpacingShowText: 47 };
const glyphs = (s) => [[...s].map((c) => ({ unicode: c }))];

describe('couleur de remplissage lue dans le flux de contenu', () => {
  it('suit la couleur courante, save / restore et ignore les espaces seuls', () => {
    const fn = [OPS.setFillRGBColor, OPS.showText, OPS.save, OPS.setFillRGBColor, OPS.showText, OPS.showText, OPS.restore, OPS.showText];
    const args = [['#2e3342'], glyphs('A'), null, ['#ffffff'], glyphs('B'), glyphs(' '), null, glyphs('C')];
    expect(textFillColors(fn, args, OPS)).toEqual(['#2e3342', '#ffffff', '#2e3342']);
  });
});

const it1 = (str, x, color, base = 700) => ({ str, transform: [10, 0, 0, 10, x, base], width: str.length * 5, height: 10, fontName: 'f1', color });
const traits = { f1: { family: 'Helvetica', bold: false, italic: false, name: 'Arial' } };
const env = (sampled) => ({ uid: () => 'e1', ready: true, sampleColors: () => ({ bg: '#ffffff', fg: sampled, found: true }) });

describe('la sélection garde la couleur d’origine', () => {
  it('la ligne porte la couleur du PDF', () => {
    const [line] = buildLines([it1('Bonjour', 10, '#2e3342')], {}, 1, traits);
    expect(line.color).toBe('#2e3342');
  });
  it('une ligne à plusieurs couleurs n’en annonce pas une seule', () => {
    // Teintes proches (< 40) : même bloc, mais pas de couleur unique annoncée.
    const [line] = buildLines([it1('Bon', 10, '#2e3342'), it1('jour', 26, '#3a3f4e')], {}, 1, traits);
    expect(line.color).toBeUndefined();
  });
  it('le bloc d’édition prend la couleur du PDF et non le pixel échantillonné (plus clair)', () => {
    const [line] = buildLines([it1('Bonjour', 10, '#2e3342')], {}, 1, traits);
    const edit = buildEditFromLine(line, 1, env('#3b3f4d'));
    expect(edit.color).toBe('#2e3342');
  });
  it('sans couleur connue, retombe sur l’échantillonnage', () => {
    const [line] = buildLines([it1('Bonjour', 10, null)], {}, 1, traits);
    expect(buildEditFromLine(line, 1, env('#3b3f4d')).color).toBe('#3b3f4d');
  });
  it('un scan (couche cachée) ignore la couleur du texte invisible', () => {
    const [line] = buildLines([it1('Bonjour', 10, '#000000')], {}, 1, traits);
    const edit = buildEditFromLine({ ...line, hiddenLayer: true }, 1, { ...env('#222222'), scanStyle: { font: 'Helvetica', size: 10, bold: false, scale: 1 } });
    expect(edit.color).toBe('#222222');
  });
  it('un paragraphe garde la couleur commune de ses lignes', () => {
    const lines = buildLines([it1('Une ligne', 10, '#2e3342', 700), it1('et la suite', 10, '#2e3342', 686)], {}, 1, traits);
    const unit = {
      id: lines[0].id, lineIds: lines.map((l) => l.id), lines, isParagraph: true, source: 'pdf', text: 'Une ligne et la suite',
      font: 'Helvetica', fontSize: 10, bbox: { x: 10, y: 680, w: 60, h: 30 }, origBboxes: lines.map((l) => l.bbox), baseline: 700, align: 'left', lineHeight: 1.4, firstIndent: 0,
    };
    expect(buildEditFromParagraph(unit, 1, env('#3b3f4d')).color).toBe('#2e3342');
  });
});
