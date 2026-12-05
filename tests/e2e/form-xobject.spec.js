import { test, expect } from '@playwright/test';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';

/** Texte d'origine dans un Form XObject : effacé dans l'image, plus d'objet de formulaire dans le fichier. */
test('texte dans un Form XObject : plus présent après export', async ({ page }) => {
  const inner = await PDFDocument.create();
  const ip = inner.addPage([300, 200]);
  ip.drawText('CONFIDENTIEL', { x: 40, y: 100, size: 20, font: await inner.embedFont(StandardFonts.Helvetica) });
  const outer = await PDFDocument.create();
  const [embedded] = await outer.embedPages(inner.getPages());
  const op = outer.addPage([300, 200]);
  op.drawPage(embedded);
  const src = Buffer.from(await outer.save()).toString('base64');

  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  const res = await page.evaluate(async (src) => {
    const { exportPdf } = await import('/src/exporter.js');
    const bytes = Uint8Array.from(atob(src), (c) => c.charCodeAt(0));
    const out = await exportPdf({
      sourceBytes: bytes,
      edits: [{ id: 'e1', page: 1, kind: 'edit', text: 'ok', bbox: { x: 38, y: 96, w: 140, h: 24 }, origBbox: { x: 38, y: 96, w: 140, h: 24 }, size: 20, bg: '#ffffff' }],
      ocrPages: [],
      redactMode: 'stream',
      renderPage: async () => {
        const c = document.createElement('canvas');
        c.width = 600;
        c.height = 400;
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, 600, 400);
        x.fillStyle = '#000';
        x.font = '40px Arial';
        x.fillText('CONFIDENTIEL', 80, 200);
        return c;
      },
    });
    let bin = '';
    for (let i = 0; i < out.bytes.length; i += 8192) bin += String.fromCharCode(...out.bytes.subarray(i, i + 8192));
    return { b64: btoa(bin), erased: out.stats.erasedPages };
  }, src);
  expect(res.erased).toEqual([1]);
  const doc = await PDFDocument.load(Buffer.from(res.b64, 'base64'));
  let forms = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj?.dict?.get?.(PDFName.of('Subtype')) === PDFName.of('Form')) forms++;
  }
  expect(forms).toBe(0);
});
