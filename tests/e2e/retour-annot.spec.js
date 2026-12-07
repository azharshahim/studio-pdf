import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function pdf() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([595, 842]).drawText('Formulaire a remplir', { x: 50, y: 780, size: 18, font: f });
  return Buffer.from(await d.save());
}
async function open(page) {
  await page.addInitScript(() => {
    localStorage.setItem('pdf-studio-onboarded', '1');
    localStorage.setItem('pdf-studio-lang', 'fr');
  });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.locator('#fileInput').setInputFiles({ name: 'form.pdf', mimeType: 'application/pdf', buffer: await pdf() });
  await expect(page.locator('#docDock [data-dock=fillsign]')).toBeVisible({ timeout: 60_000 });
}
const route = (page) => page.evaluate(() => document.body.dataset.route);

test.describe('Retour du téléphone, texte collant, annotation', () => {
  test('retour ferme la feuille, puis Remplir et signer, puis revient à l’accueil sans quitter', async ({ page }) => {
    await open(page);
    await page.locator('#btnDocMenu').tap();
    await expect(page.locator('#sheet')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#sheet')).toBeHidden();
    expect(await route(page)).toBe('doc');

    await page.locator('#docDock [data-dock=fillsign]').tap();
    await expect(page.locator('#fsBar')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#fsBar')).toBeHidden();
    expect(await page.evaluate(() => document.body.classList.contains('fillsign'))).toBe(false);
    expect(await route(page)).toBe('doc');

    await page.goBack();
    expect(await route(page)).toBe('home');
    expect(page.url()).toContain('127.0.0.1');
  });

  test('texte : un seul appui sur A, plusieurs endroits', async ({ page }) => {
    await open(page);
    await page.locator('#docDock [data-dock=fillsign]').tap();
    await page.locator('#fsBar [data-fs=text]').tap();
    const box = await page.locator('#stage, .read-page').first().boundingBox();
    for (const y of [180, 260]) {
      await page.touchscreen.tap(box.x + 120, box.y + y);
      const editor = page.locator('.inline-shell .inline-text');
      await expect(editor).toBeVisible({ timeout: 10_000 });
      await editor.fill('Test');
      await page.evaluate(() => document.getElementById('editDone')?.click());
      await expect.poll(() => page.evaluate(() => window.__pdfStudio.state.addMode)).toBe(true);
    }
    await expect.poll(() => page.evaluate(() => window.__pdfStudio.state.edits.length)).toBe(2);
    await page.locator('#fsBar [data-fs=text]').tap();
    await expect.poll(() => page.evaluate(() => window.__pdfStudio.state.addMode)).toBe(false);
  });

  test('annoter : Terminé et Annuler visibles, retour du téléphone, outil désactivable', async ({ page }) => {
    await open(page);
    await page.locator('#docDock [data-dock=highlight]').tap();
    await expect(page.locator('#fsTop .fs-done')).toBeVisible();
    await expect(page.locator('#fsTop .fs-undo')).toBeVisible();
    const hl = page.locator('#annoTools [data-anno-tool=highlight]');
    await expect(hl).toHaveClass(/active/);
    await hl.tap();
    await expect(hl).not.toHaveClass(/active/);
    await page.locator('#fsTop .fs-done').tap();
    await expect(page.locator('#fsTop .fs-done')).toBeHidden();

    await page.locator('#docDock [data-dock=draw]').tap();
    await expect(page.locator('#fsTop .fs-done')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#fsTop .fs-done')).toBeHidden();
  });
});
