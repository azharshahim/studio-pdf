import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function pdf() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([595, 842]).drawText('Formulaire a remplir', { x: 50, y: 780, size: 18, font: f });
  return Buffer.from(await d.save());
}
async function openFill(page) {
  await page.addInitScript(() => {
    localStorage.setItem('pdf-studio-onboarded', '1');
    localStorage.setItem('pdf-studio-lang', 'fr');
  });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.locator('#fileInput').setInputFiles({ name: 'form.pdf', mimeType: 'application/pdf', buffer: await pdf() });
  await expect(page.locator('#docDock [data-dock=fillsign]')).toBeVisible({ timeout: 60_000 });
  await page.locator('#docDock [data-dock=fillsign]').tap();
  await expect(page.locator('#fsBar .fs-btn')).toHaveCount(7);
}

test.describe('Remplir et signer (téléphone)', () => {
  test('barre Adobe, page entière, pas de certificat, bulle IA masquée', async ({ page }) => {
    await openFill(page);
    await expect(page.locator('#docDock')).toBeHidden();
    await expect(page.locator('#aiFab')).toBeHidden();
    await expect(page.locator('[data-dock=certsign]')).toHaveCount(0);
    const w = await page.evaluate(() => {
      const c = document.querySelector('#canvasScroll canvas, #stage canvas');
      const r = c.getBoundingClientRect();
      return { left: r.left, right: r.right, vw: window.innerWidth };
    });
    expect(w.left).toBeGreaterThanOrEqual(-1);
    expect(w.right).toBeLessThanOrEqual(w.vw + 1);
    const box = await page.locator('#fsBar .fs-btn').first().boundingBox();
    expect(box.width).toBeGreaterThan(44);
  });

  test('coche, point, ligne puis corbeille', async ({ page }) => {
    await openFill(page);
    for (const id of ['check', 'dot', 'line']) {
      await page.locator(`#fsBar [data-fs=${id}]`).tap();
      await expect(page.locator('#fsObj')).toBeVisible();
    }
    await expect(page.locator('.mk-check')).toHaveCount(3);
    await page.locator('[data-fs-obj=copy]').tap();
    await expect(page.locator('.mk-check')).toHaveCount(4);
    await page.locator('[data-fs-obj=trash]').tap();
    await expect(page.locator('.mk-check')).toHaveCount(3);
  });

  test('texte : touche A puis la page ouvre la saisie', async ({ page }) => {
    await openFill(page);
    await page.locator('#fsBar [data-fs=text]').tap();
    await expect(page.locator('#fsBar [data-fs=text]')).toHaveClass(/active/);
    const stage = await page.locator('#stage, .read-page').first().boundingBox();
    await page.touchscreen.tap(stage.x + 120, stage.y + 200);
    await expect(page.locator('select', { hasText: 'Helvetica' }).first()).toBeVisible({ timeout: 10_000 });
  });

  test('signature : grandes touches et corbeille', async ({ page }) => {
    await openFill(page);
    await page.locator('#fsBar [data-fs=sign]').tap();
    const clear = page.locator('#sigClear');
    await expect(clear).toBeVisible();
    const b = await clear.boundingBox();
    expect(b.width).toBeGreaterThanOrEqual(48);
    const done = await page.locator('#sigSaveDraw').boundingBox();
    expect(done.height).toBeGreaterThanOrEqual(48);
  });
});
