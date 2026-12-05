import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import fs from 'node:fs';

const init = (page) =>
  page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdf-studio-lang', 'fr');
    } catch {
      /* ignore */
    }
  });

async function samplePdf(lines) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  lines.forEach((l, i) => {
    const p = d.addPage([400, 500]);
    p.drawText(l, { x: 40, y: 400, size: 16, font: f });
  });
  return Buffer.from(await d.save());
}

async function openDoc(page, buffer, name) {
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.locator('#fileInput').setInputFiles({ name, mimeType: 'application/pdf', buffer });
  await page.locator('#pdfCanvas').first().waitFor({ state: 'visible', timeout: 30_000 });
}

async function menu(page, id) {
  await page.evaluate(() => document.querySelector('#btnDocMenu').click());
  await page.locator(`[data-doc-menu="${id}"]`).click();
}

test.beforeEach(async ({ page }) => {
  await init(page);
});

test('mot de passe : le PDF est chiffré en AES-256 et ne s’ouvre qu’avec le mot de passe', async ({ page }) => {
  test.setTimeout(120_000);
  await openDoc(page, await samplePdf(['Confidentiel un', 'deux']), 'secret.pdf');
  await menu(page, 'password');
  await page.locator('#pwOpen').fill('abcd1234');
  await page.locator('#pwConfirm').fill('abcd1234');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.locator('#pwApply').click()]);
  const out = fs.readFileSync(await dl.path());
  expect(out.toString('latin1')).toContain('/Encrypt');
  expect(out.toString('latin1')).not.toContain('Confidentiel'); // texte non lisible en clair
  // Sans mot de passe : refusé. Avec : le texte est lisible.
  await expect(pdfjs.getDocument({ data: new Uint8Array(out), isEvalSupported: false }).promise).rejects.toThrow(/password/i);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(out), password: 'abcd1234', isEvalSupported: false }).promise;
  const tc = await (await doc.getPage(1)).getTextContent();
  expect(tc.items.map((i) => i.str).join(' ')).toContain('Confidentiel un');
});

test('numéros de page : pied de page « n / total » dans le fichier téléchargé', async ({ page }) => {
  await openDoc(page, await samplePdf(['A', 'B', 'C']), 'trois.pdf');
  await menu(page, 'headerfooter');
  await page.locator('#hfFooter').fill('Doc test');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#hfApply').click()]);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(await dl.path())), isEvalSupported: false }).promise;
  const txt = (await (await doc.getPage(3)).getTextContent()).items.map((i) => i.str).join(' ');
  expect(txt).toContain('3 / 3');
  expect(txt).toContain('Doc test');
});

test('signets : ajout d’un signet puis lecture dans le fichier', async ({ page }) => {
  await openDoc(page, await samplePdf(['A', 'B']), 'deux.pdf');
  await menu(page, 'bookmarks');
  await page.locator('#bmTitle').fill('Chapitre un');
  await page.locator('#bmAdd').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#bmSave').click()]);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(await dl.path())), isEvalSupported: false }).promise;
  const outline = await doc.getOutline();
  expect(outline.map((o) => o.title)).toEqual(['Chapitre un']);
});

test('comparer : liste les lignes qui diffèrent', async ({ page }) => {
  await openDoc(page, await samplePdf(['Premier texte', 'Deuxième texte']), 'a.pdf');
  await menu(page, 'compare');
  const other = await samplePdf(['Premier texte', 'Texte modifié']);
  await page.locator('#cmpFile').setInputFiles({ name: 'b.pdf', mimeType: 'application/pdf', buffer: other });
  await expect(page.locator('.cmp-list')).toContainText('Deuxième texte');
  await expect(page.locator('.cmp-list')).toContainText('Texte modifié');
});
