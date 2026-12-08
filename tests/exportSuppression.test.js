import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf } from '../src/exporter.js';

async function makeSource() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Texte à supprimer', { x: 40, y: 220, size: 16, font, color: rgb(0, 0, 0) });
  page.drawText('Ligne conservée', { x: 40, y: 180, size: 12, font, color: rgb(0, 0, 0) });
  return doc.save();
}

async function extractText(bytes) {
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: './node_modules/pdfjs-dist/standard_fonts/',
    isEvalSupported: false,
  }).promise;
  const page = await pdf.getPage(1);
  const content = await page.getTextContent();
  return content.items.map((i) => i.str).join(' ');
}

describe('suppression d’un texte d’origine (bloc edit vide)', () => {
  it('retire l’original du flux sans rien redessiner', async () => {
    const edits = [
      {
        id: 'e1', page: 1, kind: 'edit',
        bbox: { x: 36, y: 214, w: 210, h: 20 }, baseline: 220,
        text: '', originalText: 'Texte à supprimer',
        font: 'Helvetica', size: 16, color: '#111827', bg: '#ffffff', fit: false,
      },
    ];
    const { bytes, stats } = await exportPdf({ sourceBytes: await makeSource(), edits, ocrPages: [], redactMode: 'stream' });
    const text = await extractText(bytes);
    expect(text).not.toContain('Texte à supprimer');
    expect(text).toContain('Ligne conservée');
    expect(stats.removedPages).toContain(1);
  });
});
