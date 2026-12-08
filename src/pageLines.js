/**
 * Lignes modifiables d'une page : texte natif et lignes OCR réunis.
 *
 * Une page hybride (texte natif + zones scannées reconnues par OCR) doit offrir les
 * deux. Une ligne OCR qui recouvre une ligne native (couche cachée d'un scan déjà
 * reconnu, texte doublé) est écartée : le natif prévaut.
 */

const center = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const inside = (p, b, pad = 1) => p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;

/**
 * @param {Array<{id:string, bbox:{x:number,y:number,w:number,h:number}}>|null} nativeLines
 * @param {Array<{id:string, bbox:{x:number,y:number,w:number,h:number}}>|null} ocrLines
 * @returns lignes de haut en bas (y PDF décroissant)
 */
export function mergeNativeAndOcrLines(nativeLines, ocrLines) {
  const nat = (nativeLines || []).filter(Boolean);
  const ocr = (ocrLines || []).filter(Boolean);
  if (!nat.length) return ocr;
  if (!ocr.length) return nat;
  const natBoxes = nat.filter((l) => l.bbox).map((l) => l.bbox);
  const extra = ocr.filter((l) => l.bbox && !natBoxes.some((b) => inside(center(l.bbox), b)));
  if (!extra.length) return nat;
  const top = (l) => (l.bbox ? l.bbox.y + l.bbox.h : 0);
  return [...nat, ...extra].sort((a, b) => top(b) - top(a));
}
