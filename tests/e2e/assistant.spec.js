import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function pdf() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  const lines = [
    'FACTURE N° FA-2026-0142',
    'Date : 12/03/2026',
    'Client : Société Dupont, contact@dupont.fr',
    'Prestation de maintenance informatique',
    'Total TTC : 1 250,00 EUR',
    'IBAN FR76 3000 6000 0112 3456 7890 189',
  ];
  lines.forEach((l, i) => p.drawText(l, { x: 50, y: 780 - i * 28, size: 14, font: f }));
  return Buffer.from(await d.save());
}
const init = (page) =>
  page.addInitScript(() => {
    localStorage.setItem('pdf-studio-onboarded', '1');
    localStorage.setItem('pdf-studio-lang', 'fr');
  });

test.describe('Assistant IA (sans clé)', () => {
  test('depuis le menu ⋮ : infos clés, résumé par extraits, recherche', async ({ page }) => {
    await init(page);
    await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
    await page.locator('#fileInput').setInputFiles({ name: 'facture.pdf', mimeType: 'application/pdf', buffer: await pdf() });
    await expect(page.locator('#docDock [data-dock=edit]')).toBeVisible({ timeout: 60_000 });
    await page.locator('#btnDocMenu').click();
    await page.locator('[data-doc-menu=assistant]').click();
    await expect(page.locator('.as-hello')).toHaveText('Que voulez-vous faire ?');
    await expect(page.locator('#asInput')).toHaveAttribute('placeholder', /Chercher/);

    await page.locator('[data-as=keys]').click();
    const log = page.locator('#asLog');
    await expect(log).toContainText('Facture', { timeout: 30_000 });
    await expect(log).toContainText('contact@dupont.fr');
    await expect(log).toContainText('vérifie');

    await page.locator('[data-as=summary]').click();
    await expect(log).toContainText('Résumé par extraits', { timeout: 30_000 });

    await page.locator('#asInput').fill('maintenance');
    await page.locator('#asForm button[type=submit]').click();
    await expect(page.locator('.as-hit').first()).toContainText('maintenance', { timeout: 30_000 });
  });

  test('depuis l’accueil : choix du document puis assistant', async ({ page }) => {
    await init(page);
    await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
    await page.locator('#fileInput').setInputFiles({ name: 'facture.pdf', mimeType: 'application/pdf', buffer: await pdf() });
    await expect(page.locator('#docDock [data-dock=edit]')).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(2000); // laisse la sauvegarde locale se terminer
    await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
    await page.locator('#homeAssistant').click();
    await page.locator('[data-as-doc]').first().click();
    await expect(page.locator('.as-hello')).toBeVisible({ timeout: 30_000 });
  });
});
