/**
 * Pages enregistrées avec /Rotate 180 (scans tête-bêche) : les boîtes des lignes sont dans le
 * repère du fichier, où « en dessous » veut dire « au-dessus » et « à droite » « à gauche ».
 * Le regroupement en paragraphes raisonne à l'endroit : on retourne les lignes de 180° autour
 * du centre de la page, on regroupe, puis on remet les blocs obtenus dans le repère du fichier.
 *
 * Module pur : aucune dépendance au DOM.
 */

/** Centre de rotation : `view` = [x0, y0, x1, y1] de la page (MediaBox/CropBox vue par pdf.js). */
function sums(view) {
  const [x0, y0, x1, y1] = Array.isArray(view) && view.length === 4 ? view : [0, 0, 0, 0];
  return { sx: x0 + x1, sy: y0 + y1 };
}

export function mirrorBox(b, view) {
  if (!b) return b;
  const { sx, sy } = sums(view);
  return { ...b, x: sx - b.x - b.w, y: sy - b.y - b.h };
}

/** Ligne « à l'endroit » : boîte retournée, ligne de base = pied de la boîte + 26 % du corps. */
export function mirrorLine(line, view) {
  const bbox = mirrorBox(line.bbox, view);
  const fs = Math.max(4, line.fontSize || bbox.h / 1.14);
  return { ...line, bbox, baseline: bbox.y + fs * 0.26, _orig: line };
}

/**
 * Remet dans le repère du fichier une unité (ligne ou paragraphe) construite à l'endroit.
 * `baseline` reste celle d'un texte à l'endroit dans la boîte : l'export retourne la boîte de 180°.
 */
export function unmirrorUnit(unit, view) {
  const bboxU = mirrorBox(unit.bbox, view);
  const topOffset = unit.bbox.y + unit.bbox.h - unit.baseline;
  return {
    ...unit,
    bbox: bboxU,
    baseline: bboxU.y + bboxU.h - topOffset,
    origBboxes: (unit.origBboxes || []).map((b) => mirrorBox(b, view)),
    lines: unit.lines.map((l) => l._orig || l),
    rot180: true,
  };
}
