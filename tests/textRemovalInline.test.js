import { describe, expect, it } from 'vitest';
import { removeTextFromContent, tokenizeContent } from '../src/textRemoval.js';

const font = { bytes: 1, width: () => 500 };
const resolve = () => font;

// Données binaires d'image en ligne qui, lues comme du contenu, ressemblent à du texte.
const IMG = '(Faux) Tj 1 2 Td ET';
const inline = `q 20 0 0 20 100 690 cm BI /W 2 /H 2 /CS /G /BPC 8 ID ${IMG} EI Q`;

describe('images en ligne (BI … ID … EI)', () => {
  it('le tokenizer saute les données binaires jusqu’à EI', () => {
    const src = inline + ' BT /F1 12 Tf 100 700 Td (Vrai) Tj ET';
    const tokens = tokenizeContent(src);
    const ops = tokens.filter((t) => t.type === 'operator').map((t) => src.slice(t.start, t.end));
    // Un seul Tj : celui du vrai texte, pas celui caché dans l'image.
    expect(ops.filter((o) => o === 'Tj')).toHaveLength(1);
    expect(ops).toContain('BI');
    expect(ops).toContain('EI');
  });

  it('retire le texte réel sans toucher aux octets de l’image en ligne', () => {
    const src = inline + ' BT /F1 12 Tf 100 700 Td (Vrai) Tj ET';
    const box = { x: 98, y: 697, w: 40, h: 14 };
    const res = removeTextFromContent(src, [box], resolve);
    expect(res.removed).toBe(1);
    expect(res.content).toContain(`ID ${IMG} EI`);
    expect(res.content).not.toContain('(Vrai)');
  });

  it('une image en ligne dans la zone n’est jamais prise pour du texte', () => {
    const src = `BT /F1 12 Tf 100 700 Td (Ok) Tj ET ${inline}`;
    const box = { x: 98, y: 688, w: 30, h: 30 };
    const res = removeTextFromContent(src, [box], resolve);
    expect(res.content).toContain(`ID ${IMG} EI`);
  });

  it('des octets d’image avec une parenthèse ouvrante n’avalent pas le texte qui suit', () => {
    const bin = 'ab(cd\x00\x01';
    const src = `q 20 0 0 20 100 690 cm BI /W 2 /H 2 /CS /G /BPC 8 ID ${bin} EI Q BT /F1 12 Tf 100 700 Td (Vrai) Tj ET`;
    const box = { x: 98, y: 697, w: 40, h: 14 };
    const res = removeTextFromContent(src, [box], resolve);
    expect(res.removed).toBe(1);
    expect(res.content).toContain(`ID ${bin} EI`);
    expect(res.content).not.toContain('(Vrai)');
  });
});
