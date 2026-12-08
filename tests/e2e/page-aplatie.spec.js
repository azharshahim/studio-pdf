import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

/**
 * Une page dont le texte d'origine est dans un Form XObject est entièrement
 * convertie en image à l'export (le flux ne contient rien à retirer). Cette
 * conversion doit être signalée dans stats.flattenedPages pour que
 * handleExportPdf prévienne l'utilisateur (le texte n'est plus sélectionnable).
 */

async function formXObjectPdf() {
  const inner = await PDFDocument.create();
  const ip = inner.addPage([300, 200]);
  ip.drawText('CONFIDENTIEL', { x: 40, y: 100, size: 20, font: await inner.embedFont(StandardFonts.Helvetica) });
  const outer = await PDFDocument.create();
  const [embedded] = await outer.embedPages(inner.getPages());
  outer.addPage([300, 200]).drawPage(embedded);
  return Buffer.from(await outer.save()).toString('base64');
}

async function nativePdf() {
  const doc = await PDFDocument.create();
  doc.addPage([300, 200]).drawText('Texte natif', { x: 40, y: 100, size: 20, font: await doc.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await doc.save()).toString('base64');
}

async function runExport(page, src) {
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  return page.evaluate(async (src) => {
    const { exportPdf } = await import('/src/exporter.js');
    const bytes = Uint8Array.from(atob(src), (c) => c.charCodeAt(0));
    const calls = [];
    const out = await exportPdf({
      sourceBytes: bytes,
      edits: [{ id: 'e1', page: 1, kind: 'edit', text: 'ok', bbox: { x: 38, y: 96, w: 140, h: 24 }, origBbox: { x: 38, y: 96, w: 140, h: 24 }, size: 20, bg: '#ffffff' }],
      ocrPages: [],
      redactMode: 'stream',
      renderPage: async (n) => {
        calls.push(n);
        const c = document.createElement('canvas');
        c.width = 600;
        c.height = 400;
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, 600, 400);
        return c;
      },
    });
    return { stats: out.stats, rendered: calls };
  }, src);
}

test.describe('page aplatie en image à l’export', () => {
  test('texte dans un Form XObject : la page convertie en image est signalée', async ({ page }) => {
    const { stats, rendered } = await runExport(page, await formXObjectPdf());
    expect(rendered).toEqual([1]);
    expect(stats.erasedPages).toEqual([1]);
    expect(stats.flattenedPages).toEqual([1]);
  });

  test('témoin : page native dont le texte est retiré du flux, rien d’aplati', async ({ page }) => {
    const { stats } = await runExport(page, await nativePdf());
    expect(stats.erasedPages).toEqual([]);
    expect(stats.flattenedPages).toEqual([]);
  });
});
