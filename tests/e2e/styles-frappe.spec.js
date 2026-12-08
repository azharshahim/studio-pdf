import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Styles mixtes pendant la frappe : le navigateur insère le caractère dans le <span>
 * courant, le modèle (updateRunsForText) applique sa propre règle d'héritage. L'écran
 * doit montrer, dès la frappe, le style que l'export appliquera.
 */

async function colorLinePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const label = 'Montant dû : ';
  page.drawText(label, { x: 60, y: 720, size: 14, font, color: rgb(0, 0, 0) });
  page.drawText('2147,48 €', { x: 60 + font.widthOfTextAtSize(label, 14), y: 720, size: 14, font, color: rgb(0.8, 0, 0) });
  return Buffer.from(await doc.save());
}

test('caractère tapé au début d’un mot d’une autre couleur : écran = modèle = export', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdf-studio-lang', 'fr');
    } catch {
      /* ignore */
    }
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.locator('#fileInput').setInputFiles({ name: 'couleurs.pdf', mimeType: 'application/pdf', buffer: await colorLinePdf() });
  await expect(page.locator('#docDock [data-dock="edit"]')).toBeVisible({ timeout: 20_000 });
  await page.locator('#docDock [data-dock="edit"]').click();
  const block = page.locator('#overlay .line-block').first();
  await expect(block).toBeVisible({ timeout: 15_000 });
  await block.click();
  const editor = page.locator('.inline-shell .inline-text');
  await expect(editor).toBeVisible();
  await editor.click();

  // Curseur juste après « Montant dû : » (fin du libellé noir, avant le montant rouge).
  await page.keyboard.press('Home');
  for (let i = 0; i < 'Montant dû : '.length; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.type('X');

  const model = await page.evaluate(() => window.__pdfStudio.state.active.edit.runs);
  const modelRun = model.find((r) => r.text.includes('X'));
  expect(modelRun, 'le modèle donne un style au caractère tapé').toBeTruthy();
  const modelRed = parseInt(modelRun.color.slice(1, 3), 16) > 150;

  const shownRed = await editor.evaluate((el) => {
    const span = [...el.querySelectorAll('span.run')].find((s) => s.textContent.includes('X'));
    if (!span) return null;
    return Number(getComputedStyle(span).color.match(/\d+/)[0]) > 150;
  });

  expect(shownRed, 'l’écran montre le style que l’export appliquera').toBe(modelRed);
});
