import { expect, test } from '@playwright/test';
import path from 'node:path';

/**
 * Mode « Modifier » : les champs modifiables sont encadrés d'office, et la sélection d'une
 * ligne ne change pas la couleur d'origine du texte.
 */

const FICHE = path.resolve('tests/fixtures/scan-fiche.pdf');

async function prepare(page, route) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdfstudio.editUnit', 'line');
    } catch {
      /* stockage indisponible */
    }
  });
  await page.goto(`/?open=${route}`, { waitUntil: 'domcontentloaded' });
}

const visibleFrames = (page) =>
  page.evaluate(
    () => [...document.querySelectorAll('#overlay .line-block')].filter((el) => getComputedStyle(el).display !== 'none').length
  );

test('« Modifier le PDF » sans document : le fichier choisi s’ouvre avec tous les cadres', async ({ page }) => {
  await prepare(page, 'tools');
  await page.evaluate(() => document.querySelector('[data-tool="edit"]').click());
  // Firefox n'ouvre pas toujours le sélecteur sur un clic programmatique : on dépose le fichier
  // directement dans le champ, ce qui déclenche le même chemin d'ouverture.
  await page.setInputFiles('#fileInput', FICHE);
  await expect.poll(() => visibleFrames(page), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.body.classList.contains('reading'))).toBe(false);
});

test('« Modifier le PDF » avec un document en lecture : les cadres apparaissent sans autre action', async ({ page }) => {
  await prepare(page, 'home');
  await page.waitForSelector('#homeDemoText');
  await page.evaluate(() => document.querySelector('#homeDemoText').click());
  await expect.poll(() => page.evaluate(() => window.__pdfStudio.state.numPages), { timeout: 60_000 }).toBeGreaterThan(0);
  // Retour en lecture seule, puis l'outil « Modifier » de l'écran des outils.
  await page.evaluate(() => {
    document.body.classList.add('reading');
  });
  await page.evaluate(() => document.querySelector('[data-tool="edit"]')?.click());
  await expect.poll(() => visibleFrames(page), { timeout: 30_000 }).toBeGreaterThan(5);
  expect(await page.evaluate(() => window.__pdfStudio.state.addMode)).toBe(false);
});

test('sélectionner une ligne garde la couleur d’origine du texte', async ({ page }) => {
  await prepare(page, 'home');
  await page.waitForSelector('#homeDemoText');
  await page.evaluate(() => document.querySelector('#homeDemoText').click());
  await page.locator('#overlay .line-block').first().waitFor({ state: 'visible', timeout: 60_000 });
  // Corps de texte du rapport : rgb(0.18, 0.2, 0.26) dans le PDF = #2e3342.
  const colors = [];
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll('#overlay .line-block')].filter((e) => /^(L.ann|Nos clients)/.test(e.title)).map((e) => e.dataset.lineId)
  );
  expect(ids.length).toBeGreaterThan(0);
  for (const id of ids) {
    await page.locator(`#overlay .line-block[data-line-id="${id}"]`).click({ force: true });
    await page.waitForTimeout(400);
    colors.push(await page.evaluate(() => window.__pdfStudio.state.active?.edit?.color));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  expect(colors).toEqual(colors.map(() => '#2e3342'));
});

test('thème sombre : les cadres restent visibles sur la page blanche', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await prepare(page, 'home');
  await page.waitForSelector('#homeDemoText');
  await page.evaluate(() => document.querySelector('#homeDemoText').click());
  await page.locator('#overlay .line-block').first().waitFor({ state: 'visible', timeout: 60_000 });
  const lum = await page.evaluate(() => {
    const el = document.querySelector('#overlay .line-block');
    const cs = getComputedStyle(el);
    const m = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(cs.outlineColor);
    const rgb = m ? [m[1], m[2], m[3]].map((v) => Number(v) * 255) : cs.outlineColor.match(/[\d.]+/g).slice(0, 3).map(Number);
    return { style: cs.outlineStyle, y: 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] };
  });
  expect(lum.style).not.toBe('none');
  // Sur une page blanche, un cadre clair (> 180/255) est invisible.
  expect(lum.y).toBeLessThan(150);
});
