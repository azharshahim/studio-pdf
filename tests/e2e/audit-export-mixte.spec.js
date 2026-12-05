import { test, expect } from '@playwright/test';
import { PDFDocument, PDFName, StandardFonts, PDFString } from 'pdf-lib';

/** Audit : export d'un PDF multi-pages mêlant scans, texte natif, lien et gros volume. */
test('PDF mixte : pages scan effacées, page native et lien intacts, gros PDF raisonnable', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  // Fabrique un JPEG de « scan » (texte noir sur fond clair bruité) dans le navigateur.
  const jpegB64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 1240;
    c.height = 1754;
    const x = c.getContext('2d');
    x.fillStyle = '#f4f1ea';
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#111';
    x.font = '48px Arial';
    for (let i = 0; i < 20; i++) x.fillText('Ligne de facture numero ' + i + ' ZZSECRET', 100, 120 + i * 70);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    const b = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    return btoa(s);
  });
  const jpeg = Buffer.from(jpegB64, 'base64');

  const build = async (scanPages) => {
    const d = await PDFDocument.create();
    const img = await d.embedJpg(jpeg);
    const font = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= scanPages; i++) {
      const p = d.addPage([595, 842]);
      if (i === 2) {
        p.drawText('PAGE NATIVE INTACTE', { x: 60, y: 700, size: 24, font });
        continue;
      }
      p.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
      if (i === 3) {
        const link = d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 50, 200, 80], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of('https://example.org') } });
        p.node.set(PDFName.of('Annots'), d.context.obj([d.context.register(link)]));
      }
    }
    return Buffer.from(await d.save()).toString('base64');
  };

  const exportIt = (srcB64, pagesToEdit) =>
    page.evaluate(
      async ({ srcB64, pagesToEdit }) => {
        const { exportPdf } = await import('/src/exporter.js');
        const src = Uint8Array.from(atob(srcB64), (c) => c.charCodeAt(0));
        const edits = pagesToEdit.map((pg, k) => ({
          id: 'e' + k,
          page: pg,
          kind: 'edit',
          text: 'MODIF',
          source: 'ocr',
          hiddenLayer: true,
          bbox: { x: 100 / 2.083, y: 842 - (120 + 5 * 70) / 2.083 - 20, w: 700 / 2.083, h: 30 },
          origBbox: { x: 100 / 2.083, y: 842 - (120 + 5 * 70) / 2.083 - 20, w: 700 / 2.083, h: 30 },
          size: 14,
          bg: '#f4f1ea',
        }));
        let maxCanvas = 0;
        const t0 = performance.now();
        const out = await exportPdf({
          sourceBytes: src,
          edits,
          ocrPages: [],
          redactMode: 'stream',
          renderPage: async (pageNo, scale) => {
            const s = scale || 2;
            const c = document.createElement('canvas');
            c.width = Math.round(595 * s);
            c.height = Math.round(842 * s);
            maxCanvas = Math.max(maxCanvas, c.width * c.height);
            const x = c.getContext('2d');
            x.fillStyle = '#f4f1ea';
            x.fillRect(0, 0, c.width, c.height);
            x.fillStyle = '#111';
            x.font = `${48 * (s / 2.083)}px Arial`;
            for (let i = 0; i < 20; i++) x.fillText('Ligne de facture numero ' + i + ' ZZSECRET', 100 * (s / 2.083), (120 + i * 70) * (s / 2.083));
            return c;
          },
        });
        const ms = Math.round(performance.now() - t0);
        let bin = '';
        for (let i = 0; i < out.bytes.length; i += 8192) bin += String.fromCharCode(...out.bytes.subarray(i, i + 8192));
        return { b64: btoa(bin), erased: out.stats.erasedPages, ms, maxCanvas, size: out.bytes.length };
      },
      { srcB64, pagesToEdit }
    );

  // 1. Trois pages : scan, natif, scan + lien. Édition sur les pages 1 et 3.
  const res = await exportIt(await build(3), [1, 3]);
  expect(res.erased).toEqual([1, 3]);
  const doc = await PDFDocument.load(Buffer.from(res.b64, 'base64'));
  expect(doc.getPageCount()).toBe(3);
  const p2 = doc.getPages()[1];
  const c2 = p2.node.Contents();
  expect(c2).toBeTruthy(); // la page native garde son contenu
  const annots = doc.getPages()[2].node.lookupMaybe(PDFName.of('Annots'), (await import('pdf-lib')).PDFArray);
  expect(annots?.size() || 0, 'le lien de la page 3 est conservé').toBe(1);

  // 2. Gros volume : 40 pages, 3 éditées. Doit rester raisonnable en temps, taille et mémoire.
  const big = await exportIt(await build(40), [1, 20, 39]);
  console.log('AUDIT gros PDF 40 p :', JSON.stringify({ ms: big.ms, ko: Math.round(big.size / 1024), canvasMpx: Math.round(big.maxCanvas / 1e6) }));
  expect(big.erased).toEqual([1, 20, 39]);
  expect(big.ms).toBeLessThan(60_000);
  expect(big.maxCanvas).toBeLessThan(30e6); // pas de canvas démesuré
  const bigDoc = await PDFDocument.load(Buffer.from(big.b64, 'base64'));
  expect(bigDoc.getPageCount()).toBe(40);
});
