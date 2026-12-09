import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';

/**
 * Pages avec /Rotate 90 ou 270 : la géométrie des lignes ne correspond plus à ce que
 * l'éditeur affiche (rectangle 132 × 13,7 devenu 13,7 × 132, texte posé à
 * l'horizontale). Tant que la rotation n'est pas gérée, la modification du
 * texte est désactivée sur ces pages, avec un message clair.
 */

async function makePdf(rotation) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([420, 300]);
  if (rotation === 180) {
    // Contenu écrit tête-bêche, redressé à l'affichage par /Rotate 180 (cas des scans).
    page.drawText('Texte de la page à modifier', { x: 380, y: 80, size: 16, font, rotate: degrees(180) });
  } else {
    page.drawText('Texte de la page à modifier', { x: 40, y: 220, size: 16, font });
  }
  if (rotation) page.setRotation(degrees(rotation));
  return Buffer.from(await doc.save()).toString('base64');
}

async function openInEditMode(page, b64) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdfstudio.editUnit', 'line');
      localStorage.setItem('pdfstudio.keyboardDefer', '0');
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

  test('page pivotée de 180° : cadres sur le texte, modification et export à l\u2019endroit', async ({ page }) => {
    await openInEditMode(page, await makePdf(180));
    const frame = page.locator('.line-block').first();
    await expect(frame).toBeVisible({ timeout: 30_000 });
    expect(await page.locator('.line-block').count()).toBe(1);
    // Le cadre recouvre le texte affiché (en haut à gauche de la page), pas son symétrique.
    const geo = await page.evaluate(() => {
      const f = document.querySelector('.line-block').getBoundingClientRect();
      const o = document.querySelector('#overlay').getBoundingClientRect();
      return { fx: (f.x - o.x) / o.width, fy: (f.y - o.y) / o.height };
    });
    expect(geo.fx).toBeLessThan(0.25);
    expect(geo.fy).toBeLessThan(0.45);
    await expect(page.locator('#hintText')).not.toContainText(/pivot|rotated/i);

    await frame.click({ force: true });
    await page.waitForTimeout(700);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Texte corrigé');
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => window.__pdfStudio.state.edits.map((e) => e.text))).toEqual(['Texte corrigé']);

    // Export : le nouveau texte est écrit dans le sens du fichier (tête-bêche) pour se lire à l'endroit.
    const out = await page.evaluate(async () => {
      const blob = await window.__pdfStudio.buildCurrentPdf();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await window.__pdfStudio.openPdfBytes(bytes, 'out.pdf', '', { readOnly: true, session: 'skip' });
      const lines = await window.__pdfStudio.state.engine.extractLines(1);
      return lines.map((l) => ({ text: l.text, rot180: !!l.rot180, x: l.bbox.x, y: l.bbox.y, w: l.bbox.w }));
    });
    expect(out.map((l) => l.text)).toEqual(['Texte corrigé']);
    expect(out[0].rot180).toBe(true);
    // Même zone que le texte d'origine (x ≈ 380 - largeur, y ≈ 80) : pas de décalage ni de symétrie.
    expect(out[0].x + out[0].w).toBeGreaterThan(300);
    expect(out[0].y).toBeLessThan(120);
  });
});
