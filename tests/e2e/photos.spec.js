import { expect, test } from '@playwright/test';

async function gotoApp(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdf-studio-lang', 'fr');
    } catch {
      /* stockage indisponible */
    }
  });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#homePhotos')).toBeVisible();
}

/** Image de test (fond coloré + disque) en PNG. */
const makePng = (page, w, h, color) =>
  page.evaluate(
    ([w, h, color]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = color;
      x.fillRect(0, 0, w, h);
      x.fillStyle = '#111';
      x.beginPath();
      x.arc(w / 2, h / 2, Math.min(w, h) / 4, 0, Math.PI * 2);
      x.fill();
      return c.toDataURL('image/png').split(',')[1];
    },
    [w, h, color]
  );

test.describe('Photos en PDF', () => {
  test('import direct → éditeur à 4 coins → PDF modifiable de 2 pages', async ({ page }) => {
    await gotoApp(page);
    const a = await makePng(page, 600, 800, '#fde68a');
    const b = await makePng(page, 800, 600, '#bfdbfe');
    await page.locator('#homePhotos').tap();

    const chooser = page.waitForEvent('filechooser');
    await page.locator('#photoGallery').tap();
    await (await chooser).setFiles([
      { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(a, 'base64') },
      { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(b, 'base64') },
    ]);
    // On arrive directement dans l'éditeur, sur la première photo ajoutée.
    await expect(page.locator('#sheetTitle')).toContainText('1 / 2');
    await expect(page.locator('[data-pe-handle]')).toHaveCount(4);

    // Loupe pendant le glissement d'un coin.
    const h = page.locator('[data-pe-handle="0"]');
    const box = await h.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 20);
    await expect(page.locator('#peLoupe')).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('#peLoupe')).toBeHidden();

    await page.locator('#peTabLook').tap();
    await expect(page.locator('[data-pe-filter]')).toHaveCount(5);
    await page.locator('[data-pe-filter="shadow"]').tap();
    await expect(page.locator('[data-pe-filter="shadow"]')).toHaveClass(/on/);
    // Comparer : l'aperçu reste affiché tant que le bouton est maintenu.
    const cmpBox = await page.locator('#peCompare').boundingBox();
    await page.mouse.move(cmpBox.x + 10, cmpBox.y + 10);
    await page.mouse.down();
    await expect(page.locator('#peCanvas')).toBeVisible();
    await page.mouse.up();
    await page.locator('[data-pe-filter="bw"]').tap();
    await expect(page.locator('[data-pe-filter="bw"]')).toHaveClass(/on/);
    await page.locator('#peNext').tap();
    await expect(page.locator('#sheetTitle')).toContainText('2 / 2');
    await page.locator('#peRotate').tap();

    await page.locator('#peFinish').tap();
    await page.locator('#photoName').fill('Courrier mairie');
    const paddleHits = [];
    page.on('request', (r) => { if (/paddle\/(det|rec)\.onnx/.test(r.url())) paddleHits.push(r.url()); });
    await page.locator('#photoCreate').tap();

    await expect.poll(() => page.evaluate(() => window.__pdfStudio.state.numPages), { timeout: 30_000 }).toBe(2);
    expect(await page.evaluate(() => window.__pdfStudio.state.fileName)).toBe('Courrier mairie.pdf');
    // Ouvert en modification (pas en lecture seule).
    await expect.poll(() => page.evaluate(() => document.body.classList.contains('reading'))).toBe(false);
    // La lecture automatique des photos utilise PaddleOCR (réglage par défaut inchangé : Tesseract).
    await expect.poll(() => paddleHits.length, { timeout: 60_000 }).toBeGreaterThan(0);
    expect(await page.evaluate(() => localStorage.getItem('pdfstudio.ocr.engine'))).not.toBe('paddle');
  });
});
