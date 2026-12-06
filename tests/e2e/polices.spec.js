import { expect, test } from '@playwright/test';

test('les équivalents libres de Calibri et Cambria se chargent à la demande', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('pdf-studio-onboarded', '1'));
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  const res = await page.evaluate(async () => {
    const f = await import('/src/fonts.js');
    const m = await import('/src/fontMatch.js');
    const out = {};
    for (const [name, id] of [['ABCDEF+Calibri-Bold', 'Carlito'], ['Cambria', 'Caladea'], ['ComicSansMS', 'Comic Neue']]) {
      const r = m.resolveFontFamily(name, f.matchCatalogByName, 'Helvetica');
      out[name] = { got: r.family, ok: r.family === id, loaded: await f.ensureCatalogFont(r.family) };
    }
    out.count = f.CATALOG.length;
    return out;
  });
  for (const k of ['ABCDEF+Calibri-Bold', 'Cambria', 'ComicSansMS']) {
    expect(res[k].ok, k).toBe(true);
    expect(res[k].loaded, `${k} chargée`).toBe(true);
  }
  expect(res.count).toBeGreaterThan(120);
});
