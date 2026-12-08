import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFArray, decodePDFRawStream } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { diffWords, planDifferential, applyDifferential } from '../src/editDiff.js';
import { exportPdf } from '../src/exporter.js';

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

// Largeur fictive : 6 pt par caractère.
const measure = (text) => text.length * 6;

const lineBox = { x: 40, y: 200, w: 124, h: 14 };
const origWords = [
  { start: 0, end: 7, bbox: { x: 40, y: 200, w: 55, h: 14 } },
  { start: 8, end: 13, bbox: { x: 100, y: 200, w: 30, h: 14 } },
  { start: 14, end: 17, bbox: { x: 140, y: 200, w: 24, h: 14 } },
];
const makeEdit = (text, over = {}) => ({
  id: 'e1',
  page: 1,
  kind: 'edit',
  source: 'ocr',
  hiddenLayer: false,
  bbox: { ...lineBox },
  baseline: 203,
  originalText: 'Montant total 120',
  origLineBBox: { ...lineBox },
  origWords,
  text,
  font: 'Helvetica',
  size: 12,
  bold: false,
  italic: false,
  color: '#111827',
  bg: '#ffffff',
  fit: true,
  ...over,
});

describe('diffWords : un changement localisé en un ou deux mots', () => {
  it('un seul mot remplacé', () => {
    const d = diffWords('Montant total 120', 'Montant total 150');
    expect(d).toMatchObject({ oldFrom: 2, oldTo: 3, newText: '150', newStart: 14, newEnd: 17 });
  });
  it('deux mots remplacés au milieu', () => {
    const d = diffWords('un deux trois quatre', 'un DEUX TROIS quatre');
    expect(d).toMatchObject({ oldFrom: 1, oldTo: 3, newText: 'DEUX TROIS' });
  });
  it('mot supprimé : texte de remplacement vide', () => {
    const d = diffWords('un deux trois', 'un trois');
    expect(d).toMatchObject({ oldFrom: 1, oldTo: 2, newText: '' });
  });
  it('trois mots changés ou plus, ou aucun mot commun : pas de différentiel', () => {
    expect(diffWords('a b c d e', 'a X Y Z e')).toBeNull();
    expect(diffWords('un deux', 'trois quatre')).toBeNull();
  });
  it('texte identique ou pur ajout de mot : pas de différentiel', () => {
    expect(diffWords('un deux', 'un deux')).toBeNull();
    expect(diffWords('un deux', 'un nouveau deux')).toBeNull();
  });
});

describe('planDifferential : garde-fous', () => {
  it('prépare la zone du mot d’origine et le mot à dessiner', () => {
    const e = makeEdit('Montant total 150');
    const diff = planDifferential(e, measure);
    expect(diff).toBeTruthy();
    expect(diff.newText).toBe('150');
    expect(diff.removeBox.x).toBeLessThanOrEqual(140);
    expect(diff.removeBox.x + diff.removeBox.w).toBeGreaterThanOrEqual(164);
    expect(diff.removeBox.w).toBeLessThan(40); // pas toute la ligne
    expect(diff.forText).toBe('Montant total 150');
  });
  it('remplacement qui ne tient pas dans la place laissée avant le mot suivant : repli ligne entière', () => {
    const e = makeEdit('Montant total long-mot-tres-large 120');
    expect(planDifferential(e, measure)).toBeNull();
    const mid = makeEdit('Montant TOTAL-TRES-LARGE 120');
    expect(planDifferential(mid, measure)).toBeNull();
  });
  it('dernier mot : peut s’allonger vers la droite', () => {
    expect(planDifferential(makeEdit('Montant total 1500000'), measure)).toBeTruthy();
  });
  it('pas de différentiel sans boîtes de mots exactes, pour un bloc à reflux, ni sans changement', () => {
    expect(planDifferential(makeEdit('Montant total 150', { origWords: undefined }), measure)).toBeNull();
    expect(planDifferential(makeEdit('Montant total 150', { wrap: true }), measure)).toBeNull();
    expect(planDifferential(makeEdit('Montant total 120'), measure)).toBeNull();
    expect(planDifferential(makeEdit(''), measure)).toBeNull();
  });
});

describe('applyDifferential : réécriture avant export', () => {
  it('réduit le bloc au mot changé et garde la ligne entière pour la couche cachée', () => {
    const e = makeEdit('Montant total 150');
    e.diff = planDifferential(e, measure);
    const out = applyDifferential(e);
    expect(out.text).toBe('150');
    expect(out.origBboxes).toHaveLength(1);
    expect(out.origBboxes[0].w).toBeLessThan(40);
    expect(out.bbox.x).toBe(140);
    expect(out.hiddenFull).toEqual({ text: 'Montant total 150', bbox: lineBox });
    expect(out.fit).toBe(false);
  });
  it('diff périmé (texte modifié depuis) : bloc inchangé', () => {
    const e = makeEdit('Montant total 150');
    e.diff = planDifferential(e, measure);
    e.text = 'Montant total 999';
    expect(applyDifferential(e)).toBe(e);
  });
  it('sans diff : bloc inchangé', () => {
    const e = makeEdit('Montant total 150');
    expect(applyDifferential(e)).toBe(e);
  });
});

async function extractText(bytes) {
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: './node_modules/pdfjs-dist/standard_fonts/',
    isEvalSupported: false,
  }).promise;
  const page = await pdf.getPage(1);
  return (await page.getTextContent()).items.map((i) => i.str).join(' ');
}

describe('export différentiel d’une ligne de scan', () => {
  it('ne couvre que le mot corrigé et garde le texte recherchable corrigé', async () => {
    const doc = await PDFDocument.create();
    const img = await doc.embedPng(Uint8Array.from(atob(PNG_1X1), (c) => c.charCodeAt(0)));
    doc.addPage([420, 300]).drawImage(img, { x: 0, y: 0, width: 420, height: 300 });
    const source = await doc.save();

    const e = makeEdit('Montant total 150');
    e.diff = planDifferential(e, measure);
    const ocrPages = [
      { pageNo: 1, ocr: { lines: [{ text: 'Montant total 120', bbox: lineBox }], words: [] } },
    ];
    const { bytes, stats } = await exportPdf({ sourceBytes: source, edits: [e], ocrPages, redactMode: 'stream' });

    // Texte extractible : la ligne corrigée (couche cachée) et le mot dessiné ; plus l'ancienne valeur.
    const text = await extractText(bytes);
    expect(text).toContain('Montant total 150');
    expect(text).not.toContain('120');

    // Masque de secours (sans rendu de page) : seulement autour du mot, pas sur toute la ligne.
    const out = await PDFDocument.load(bytes);
    const contents = out.getPages()[0].node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    const stream = refs
      .map((r) => new TextDecoder('latin1').decode(decodePDFRawStream(out.context.lookup(r)).decode()))
      .join('\n');
    // pdf-lib dessine le masque comme un chemin « 0 0 m / 0 h l / w h l / w 0 l ».
    const rects = [...stream.matchAll(/0 0 m\s+0 [\d.]+ l\s+([\d.]+) [\d.]+ l/g)].map((m) => ({ w: Number(m[1]) }));
    expect(rects.length).toBeGreaterThan(0);
    expect(Math.max(...rects.map((r) => r.w))).toBeLessThan(60);
    expect(stats.maskedPages).toContain(1);
  });
});
