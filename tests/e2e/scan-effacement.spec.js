import { test, expect } from '@playwright/test';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

/**
 * Scan : après modification, les pixels de l'ancien texte sont effacés dans
 * l'image même (pas seulement masqués) et l'ancienne image n'est plus dans le fichier.
 */

const init = (page) =>
  page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdf-studio-lang', 'fr');
    } catch {
      /* ignore */
    }
  });

test('scan : l’ancien texte disparaît de l’image du fichier exporté', async ({ page }) => {
  test.setTimeout(180_000);
  await init(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.querySelector('#homeDemoScan').click());
  await page.locator('#pdfCanvas').first().waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(700);
  await page.locator('#docDock [data-dock="edit"]').click();
  await page.evaluate(() => document.querySelector('#btnOcrPage')?.click());
  const block = page.locator('.line-block.ocr').first();
  await expect(block).toBeVisible({ timeout: 150_000 });
  await page.waitForTimeout(1200);

  // Plus grande ligne OCR : c'est elle que l'on modifie.
  const target = await page.evaluate(() => {
    const lines = window.__pdfStudio.state.pages.get(1).ocr.lines.filter((l) => l.text.trim().length > 6);
    lines.sort((a, b) => b.bbox.w * b.bbox.h - a.bbox.w * a.bbox.h);
    return lines[0];
  });
  await page.locator(`.line-block[data-line-id="${target.id}"]`).click();
  const editor = page.locator('.inline-shell .inline-text');
  await expect(editor).toBeVisible();
  await page.evaluate(() => {
    const el = document.querySelector('.inline-text');
    el.focus();
    el.textContent = 'ZZZ';
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await page.evaluate(() => document.querySelector('#editDone')?.click());
  await page.waitForTimeout(500);

  const run = async (rotate) => {
  let srcB64 = null;
  if (rotate) {
    const raw = await page.evaluate(() => {
      const b = window.__pdfStudio.state.bytes;
      let bin = '';
      for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192));
      return btoa(bin);
    });
    const d = await PDFDocument.load(Buffer.from(raw, 'base64'));
    d.getPages()[0].setRotation({ type: 'degrees', angle: rotate });
    srcB64 = Buffer.from(await d.save()).toString('base64');
  }
  const exported = await page.evaluate(async ({ srcB64, rotate }) => {
    const { exportPdf } = await import('/src/exporter.js');
    const src = srcB64 ? Uint8Array.from(atob(srcB64), (ch) => ch.charCodeAt(0)) : window.__pdfStudio.state.bytes;
    const out = await exportPdf({
      sourceBytes: src,
      edits: window.__pdfStudio.state.edits,
      ocrPages: [],
      redactMode: 'stream',
      renderPage: async (pageNo, scale) => {
        const c = document.createElement('canvas');
        await window.__pdfStudio.state.engine.renderToCanvas(pageNo, c, scale);
        if (!rotate) return c;
        const r = document.createElement('canvas');
        r.width = c.height;
        r.height = c.width;
        const x = r.getContext('2d');
        x.translate(r.width / 2, r.height / 2);
        x.rotate((rotate * Math.PI) / 180);
        x.drawImage(c, -c.width / 2, -c.height / 2);
        return r;
      },
    });
    let bin = '';
    for (let i = 0; i < out.bytes.length; i += 8192) bin += String.fromCharCode(...out.bytes.subarray(i, i + 8192));
    return { b64: btoa(bin), erased: out.stats.erasedPages };
  }, { srcB64, rotate });

  const doc = await PDFDocument.load(Buffer.from(exported.b64, 'base64'));
  const images = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) images.push(obj);
  }
  const best = [...images].sort((a, b) => b.contents.length - a.contents.length)[0];
  const { width: pw, height: ph } = doc.getPages()[0].getSize();

  const min = await page.evaluate(
    async ({ jpeg, t, pw, ph }) => {
      const bytes = Uint8Array.from(atob(jpeg), (ch) => ch.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const s = bmp.width / pw;
      const d = ctx.getImageData(
        Math.round(t.bbox.x * s),
        Math.round((ph - (t.bbox.y + t.bbox.h)) * s),
        Math.round(t.bbox.w * s),
        Math.round(t.bbox.h * s),
      ).data;
      let m = 255;
      for (let i = 0; i < d.length; i += 4) m = Math.min(m, d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
      return m;
    },
    { jpeg: Buffer.from(best.contents).toString('base64'), t: target, pw, ph },
  );

  expect(exported.erased).toEqual([1]);
  expect(images.length).toBe(1); // l'ancienne image n'est plus dans le fichier
  expect(min).toBeGreaterThan(150); // plus aucune encre dans la zone
  };
  await run(0);
  await run(90); // page pivotée : même effacement réel
});
