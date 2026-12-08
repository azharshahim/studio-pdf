import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';

/**
 * Pages avec /Rotate ≠ 0 : la géométrie des lignes ne correspond plus à ce que
 * l'éditeur affiche (rectangle 132 × 13,7 devenu 13,7 × 132, texte posé à
 * l'horizontale). Tant que la rotation n'est pas gérée, la modification du
 * texte est désactivée sur ces pages, avec un message clair.
 */

async function makePdf(rotation) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([420, 300]);
  page.drawText('Texte de la page à modifier', { x: 40, y: 220, size: 16, font });
  if (rotation) page.setRotation(degrees(rotation));
  return Buffer.from(await doc.save()).toString('base64');
}

async function openInEditMode(page, b64) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdfstudio.editUnit', 'line');
    } catch {
      /* stockage indisponible */
    }
  });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async (src) => {
    const bytes = Uint8Array.from(atob(src), (c) => c.charCodeAt(0));
    await window.__pdfStudio.openPdfBytes(bytes, 'test.pdf', '', { readOnly: false, session: 'skip' });
    window.__pdfStudio.setReadMode(false);
  }, b64);
  await expect
    .poll(() => page.evaluate(() => window.__pdfStudio.state.numPages), { timeout: 60_000 })
    .toBeGreaterThan(0);
  await page.waitForTimeout(1200);
}

test.describe('pages pivotées (/Rotate)', () => {
  test('témoin : page non pivotée, le texte est modifiable', async ({ page }) => {
    await openInEditMode(page, await makePdf(0));
    await expect(page.locator('.line-block').first()).toBeVisible({ timeout: 30_000 });
  });

  test('page pivotée de 90° : aucun bloc modifiable et message clair', async ({ page }) => {
    await openInEditMode(page, await makePdf(90));
    expect(await page.locator('.line-block').count()).toBe(0);
    await expect(page.locator('#hintText')).toContainText(/pivot|rotated/i);
  });

  test('page pivotée : placer un texte est refusé, aucune modification créée', async ({ page }) => {
    await openInEditMode(page, await makePdf(90));
    await page.evaluate(() => document.querySelector('[data-dock="text"]').click());
    const box = await page.locator('#stage').boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => window.__pdfStudio.state.edits.length)).toBe(0);
    expect(await page.evaluate(() => window.__pdfStudio.state.addMode)).toBe(false);
  });
});
