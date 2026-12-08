import { expect, test } from '@playwright/test';

/**
 * Supprimer un texte d'origine : vider le bloc (Ctrl+Entrée) ou le supprimer
 * (corbeille) doit garder une modification « texte vide » (kind 'edit', text '')
 * pour que l'export retire l'original. Avant le correctif, le bloc disparaissait
 * de state.edits et la ligne d'origine réapparaissait.
 */

async function openTextDemo(page) {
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
  await expect(page.locator('#homeDemoText')).toBeVisible();
  await page.evaluate(() => document.querySelector('#homeDemoText').click());
  await page.locator('.line-block').first().waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(600);
}

/** Touche la ligne d'origine la plus large ; renvoie son identifiant. */
async function tapWidestLine(page) {
  const info = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.line-block')];
    els.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
    const el = els[0];
    const r = el.getBoundingClientRect();
    return { id: el.dataset.lineId, x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.touchscreen.tap(info.x, info.y);
  await page.locator('.inline-text').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(400);
  return info.id;
}

const readEdits = (page) =>
  page.evaluate(() =>
    window.__pdfStudio.state.edits.map((e) => ({ kind: e.kind, text: e.text, lineId: e.lineId, lineIds: e.lineIds }))
  );

const originalBlockVisible = (page, id) =>
  page.evaluate((lineId) => !!document.querySelector(`.line-block[data-line-id="${CSS.escape(lineId)}"]`), id);

test.describe('suppression d’un texte d’origine', () => {
  test('texte vidé puis Ctrl+Entrée : la modification vide est conservée', async ({ page }) => {
    await openTextDemo(page);
    const id = await tapWidestLine(page);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(500);

    const edits = await readEdits(page);
    expect(edits).toHaveLength(1);
    expect(edits[0].kind).toBe('edit');
    expect(edits[0].text).toBe('');
    expect(await originalBlockVisible(page, id), 'la ligne d’origine ne doit pas réapparaître').toBe(false);
  });

  test('corbeille : la ligne d’origine est supprimée, pas restaurée', async ({ page }) => {
    await openTextDemo(page);
    const id = await tapWidestLine(page);
    await page.evaluate(() => document.getElementById('fmtDelete').click());
    await page.waitForTimeout(500);

    const edits = await readEdits(page);
    expect(edits).toHaveLength(1);
    expect(edits[0].kind).toBe('edit');
    expect(edits[0].text).toBe('');
    expect(await originalBlockVisible(page, id)).toBe(false);
  });

  test('témoin : Échap sans rien changer n’ajoute aucune modification', async ({ page }) => {
    await openTextDemo(page);
    const id = await tapWidestLine(page);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);

    expect(await readEdits(page)).toHaveLength(0);
    expect(await originalBlockVisible(page, id)).toBe(true);
  });
});
