import { expect, test } from '@playwright/test';

/**
 * wrappedLines est calculé à la dernière frappe, au zoom courant, parfois avant
 * l'arrivée de la police chargée à la demande. L'export doit les recalculer
 * (après chargement des polices) au lieu de réutiliser des coupures périmées.
 */

const TEXT = 'Ceci est un long texte qui doit être coupé en plusieurs lignes dans un cadre étroit pour le test';

async function openDemoWithStaleEdit(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
    } catch {
      /* stockage indisponible */
    }
  });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.querySelector('#homeDemoText').click());
  await page.locator('.line-block').first().waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(600);
  await page.evaluate((text) => {
    window.__pdfStudio.state.edits.push({
      id: 'stale1',
      page: 1,
      kind: 'add',
      source: 'add',
      wrap: true,
      bbox: { x: 60, y: 300, w: 120, h: 40 },
      baseline: 330,
      originalText: '',
      text,
      font: 'Helvetica',
      size: 12,
      lineHeight: 1.2,
      color: '#111827',
      bg: 'none',
      wrappedLines: ['PÉRIMÉ'],
      wrappedLineEnds: [true],
    });
  }, TEXT);
}

const readLines = (page) =>
  page.evaluate(() => window.__pdfStudio.state.edits.find((e) => e.id === 'stale1').wrappedLines);

test.describe('lignes coupées recalculées à l’export', () => {
  test('buildCurrentPdf (partage, impression, compression) recalcule les coupures', async ({ page }) => {
    await openDemoWithStaleEdit(page);
    await page.evaluate(() => window.__pdfStudio.buildCurrentPdf());
    const lines = await readLines(page);
    expect(lines).not.toEqual(['PÉRIMÉ']);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ').replace(/\s+/g, ' ')).toBe(TEXT);
  });

  test('handleExportPdf (bouton Exporter) recalcule les coupures', async ({ page }) => {
    await openDemoWithStaleEdit(page);
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.evaluate(() => document.getElementById('btnExportPdf').click());
    await download;
    const lines = await readLines(page);
    expect(lines).not.toEqual(['PÉRIMÉ']);
    expect(lines.join(' ').replace(/\s+/g, ' ')).toBe(TEXT);
  });
});
