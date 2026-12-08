import { describe, expect, it } from 'vitest';
import { buildUnitFromGroup, paragraphMetrics } from '../src/paragraphs.js';

/** 20 lignes de corps 10,3 pt au pas de 12,4 pt (cas mesuré dans la revue). */
function makeGroup(n = 20, size = 10.3, pitch = 12.4) {
  return Array.from({ length: n }, (_, i) => {
    const baseline = 760 - i * pitch;
    return {
      id: `p1-l${i + 1}`,
      text: `ligne ${i + 1} du paragraphe de test avec du texte`,
      bbox: { x: 50, y: baseline - size * 0.2, w: 400, h: size },
      baseline,
      font: 'Helvetica',
      fontSize: size,
      bold: false,
      italic: false,
      source: 'pdf',
    };
  });
}

describe('interligne des paragraphes : pas en points conservé', () => {
  it("l'unité garde le pas mesuré en points, sans arrondi du rapport", () => {
    const unit = buildUnitFromGroup(makeGroup());
    expect(unit.isParagraph).toBe(true);
    expect(unit.linePitch).toBeCloseTo(12.4, 3);
  });

  it("texte natif : taille d'origine sans arrondi à 0,5 et pas exporté = pas d'origine (dérive < 0,05 pt sur 20 lignes)", () => {
    const unit = buildUnitFromGroup(makeGroup());
    const { size, lineHeight } = paragraphMetrics(unit);
    expect(size).toBeCloseTo(10.3, 2);
    const exportedPitch = size * lineHeight; // exporter.js : size * lineHeight
    expect(Math.abs(exportedPitch - 12.4) * 19).toBeLessThan(0.05);
  });

  it("scan : taille arrondie à 0,5 mais le pas reste celui du scan (lineHeight = pas / taille finale)", () => {
    const unit = buildUnitFromGroup(makeGroup());
    const { size, lineHeight } = paragraphMetrics(unit, { size: 10.3, scan: true });
    expect(size).toBe(10.5);
    expect(Math.abs(size * lineHeight - 12.4) * 19).toBeLessThan(0.05);
  });

  it("sans pas mesurable (ligne seule) : interligne par défaut inchangé", () => {
    const unit = buildUnitFromGroup(makeGroup(1));
    const { lineHeight } = paragraphMetrics(unit);
    expect(lineHeight).toBe(1.16);
  });
});
