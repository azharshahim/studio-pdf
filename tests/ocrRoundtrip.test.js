import { describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFArray, decodePDFRawStream } from 'pdf-lib';

vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href,
}));
const { exportPdf } = await import('../src/exporter.js');
const { PdfEngine } = await import('../src/pdfEngine.js');

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

/** Scan : une image pleine page, sans aucun texte. */
async function makeScan() {
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(Uint8Array.from(atob(PNG_1X1), (c) => c.charCodeAt(0)));
  const page = doc.addPage([420, 300]);
  page.drawImage(img, { x: 0, y: 0, width: 420, height: 300 });
  return doc.save();
}

const ocrPages = [
  {
    pageNo: 1,
    ocr: { lines: [{ text: 'Montant total 120', bbox: { x: 40, y: 200, w: 160, h: 14 } }], words: [] },
  },
];

describe('scan + couche OCR : aller-retour', () => {
  it("la couche OCR est écrite en mode de rendu 3 (Tr 3), pas avec une opacité nulle", async () => {
    const scan = await makeScan();
    const { bytes } = await exportPdf({ sourceBytes: scan, edits: [], ocrPages });
    const doc = await PDFDocument.load(bytes);
    const contents = doc.getPages()[0].node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    const stream = refs
      .map((r) => {
        const obj = doc.context.lookup(r);
        return new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode());
      })
      .join('\n');
    expect(stream).toMatch(/\b3 Tr\b/);
  });

  it('après réouverture, la ligne est reconnue comme couche cachée et le scan est recouvert à l’export', async () => {
    const scan = await makeScan();
    const first = await exportPdf({ sourceBytes: scan, edits: [], ocrPages });

    const engine = new PdfEngine(first.bytes.slice());
    await engine.load();
    const lines = await engine.extractLines(1);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.hiddenLayer)).toBe(true);

    const l = lines[0];
    const edits = [
      {
        id: 'e1',
        page: 1,
        kind: 'edit',
        source: l.source,
        hiddenLayer: l.hiddenLayer,
        bbox: l.bbox,
        origBbox: l.bbox,
        baseline: l.baseline ?? l.bbox.y,
        text: 'Montant total 150',
        font: 'Helvetica',
        size: 12,
        color: '#111827',
        bg: '#ffffff',
        fit: false,
      },
    ];
    const { stats } = await exportPdf({ sourceBytes: first.bytes, edits, ocrPages: [], redactMode: 'stream' });
    // Les pixels du scan ne doivent pas rester sous le nouveau texte.
    expect(stats.erasedPages.length + stats.maskedPages.length).toBeGreaterThan(0);
  });
});
