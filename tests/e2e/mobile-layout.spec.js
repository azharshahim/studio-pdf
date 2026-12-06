import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function pdf(txt, pages = 2) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < pages; k++) d.addPage([595, 842]).drawText(`${txt} page ${k + 1}`, { x: 50, y: 780, size: 16, font: f });
  return Buffer.from(await d.save());
}
const init = (page) =>
  page.addInitScript(() => {
    localStorage.setItem('pdf-studio-onboarded', '1');
    localStorage.setItem('pdf-studio-lang', 'fr');
  });

async function openTwo(page) {
  await init(page);
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.locator('#fileInput').setInputFiles([
    { name: 'contrat.pdf', mimeType: 'application/pdf', buffer: await pdf('Contrat') },
    { name: 'facture.pdf', mimeType: 'application/pdf', buffer: await pdf('Facture') },
  ]);
  await expect(page.locator('#docDock [data-dock=edit]')).toBeVisible({ timeout: 60_000 });
}

/** Glissement tactile réel (CDP) de (x, y0) à (x, y1). */
async function swipe(page, x, y0, y1) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / steps }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.describe('Téléphone : écran dégagé et menus', () => {
  test('onglets et badge masqués, page / total flottant, nom du fichier = liste des documents', async ({ page }) => {
    await openTwo(page);
    await expect(page.locator('#docTabs')).toBeHidden();
    await expect(page.locator('#versionChip')).toBeHidden();
    await expect(page.locator('.viewer-top')).toBeHidden();
    await expect(page.locator('#pagePill')).toBeVisible();
    await expect(page.locator('#pagePill')).toHaveText('1 / 2');
    await page.locator('#fileChip').tap();
    await expect(page.locator('[data-switch]')).toHaveCount(2);
    await page.locator('[data-switch]').first().tap();
    await expect(page.locator('#sheet')).toBeHidden({ timeout: 5000 });
  });

  test('menu ⋮ : en-tête, 4 groupes, et glisser vers le bas ferme la feuille', async ({ page }) => {
    await openTwo(page);
    await page.locator('#btnDocMenu').tap();
    await expect(page.locator('.menu-head')).toContainText('PDF · 2 p.');
    await expect(page.locator('.menu-group')).toHaveCount(4);
    await expect(page.locator('[data-doc-menu=print]')).toBeVisible();
    await page.waitForTimeout(500); // fin de l'animation d'ouverture
    const box = await page.locator('#sheet').boundingBox();
    await swipe(page, 195, box.y + 20, box.y + 260);
    await expect(page.locator('#sheet')).toBeHidden({ timeout: 5000 });
  });

  test('une feuille ne se ferme pas sur un petit glissement', async ({ page }) => {
    await openTwo(page);
    await page.locator('#btnDocMenu').tap();
    await page.waitForTimeout(500); // fin de l'animation d'ouverture
    const box = await page.locator('#sheet').boundingBox();
    await swipe(page, 195, box.y + 20, box.y + 50);
    await page.waitForTimeout(500);
    await expect(page.locator('#sheet')).toBeVisible();
  });

  test('Combiner sur téléphone : on coche ses fichiers dans une liste, sans onglets', async ({ page }) => {
    await openTwo(page);
    await page.locator('#btnDocMenu').tap();
    await page.locator('[data-doc-menu=combine]').tap();
    await page.locator('#combineFromTabs').tap();
    const rows = page.locator('.combine-tab-row');
    await expect(rows.first()).toBeVisible();
    await expect(page.locator('#combineTabsOk')).toBeDisabled();
    await rows.first().locator('input').check();
    await expect(page.locator('#combineTabsOk')).toContainText('1');
    await page.locator('#combineTabsOk').tap();
    await expect(page.locator('.combine-card')).toHaveCount(2, { timeout: 15_000 });
    await page.locator('#combineGo').tap();
    await expect.poll(() => page.evaluate(() => window.__pdfStudio.state.numPages), { timeout: 30_000 }).toBe(4);
  });
});
