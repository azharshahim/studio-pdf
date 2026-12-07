import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/** Bulletin type : libellé en Helvetica, numéro en Courier sur la même ligne, titre en Times gras. */
async function buildMixedFontPdf() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const cour = await doc.embedFont(StandardFonts.Courier);
  const timesB = await doc.embedFont(StandardFonts.TimesRomanBold);
  const page = doc.addPage([595, 842]);
  const ink = rgb(0.1, 0.1, 0.1);
  page.drawText('REGLEMENT INTERIEUR', { x: 56, y: 780, size: 20, font: timesB, color: ink });
  page.drawText('Matricule', { x: 56, y: 700, size: 12, font: helv, color: ink });
  page.drawText('S301-4455', { x: 56 + helv.widthOfTextAtSize('Matricule ', 12), y: 700, size: 12, font: cour, color: ink });
  return Buffer.from(await doc.save());
}

test('une ligne à deux polices donne deux blocs, chacun garde sa police', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdfstudio.keyboardDefer', '0');
      localStorage.setItem('pdfstudio.editUnit', 'line');
    } catch {
      /* stockage indisponible */
    }
  });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.locator('#fileInput').setInputFiles({ name: 'mixte.pdf', mimeType: 'application/pdf', buffer: await buildMixedFontPdf() });
  await expect(page.locator('#docDock [data-dock="edit"]')).toBeVisible({ timeout: 20_000 });
  await page.locator('#docDock [data-dock="edit"]').click();
  await expect(page.locator('#overlay .line-block')).toHaveCount(3, { timeout: 20_000 });

  const blocks = page.locator('#overlay .line-block');
  const grab = async (i) => {
    await blocks.nth(i).click({ force: true });
    await page.waitForTimeout(200);
    await page.waitForTimeout(300);
    await expect.poll(() => page.evaluate(() => !!window.__pdfStudio.state.active?.edit)).toBe(true);
    const e = await page.evaluate(() => {
      const x = window.__pdfStudio.state.active.edit;
      return { text: x.text, font: x.font, bold: !!x.bold };
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    return e;
  };
  const found = [];
  for (let i = 0; i < 3; i++) found.push(await grab(i));
  const by = (t) => found.find((f) => f.text.includes(t));
  expect(by('REGLEMENT')).toMatchObject({ font: 'Times', bold: true });
  expect(by('Matricule')).toMatchObject({ font: 'Helvetica' });
  expect(by('S301')).toMatchObject({ font: 'Courier' });
});
