import { expect, test } from '@playwright/test';

test('PaddleOCR lit un texte rendu sur canevas, avec boîtes de mots, hors repli Tesseract', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('pdf-studio-onboarded', '1'));
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  const res = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 260;
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 900, 260);
    x.fillStyle = '#111';
    x.font = '44px Arial';
    x.fillText('Facture numéro 2024-0187', 40, 90);
    x.font = 'bold 44px Arial';
    x.fillText('Total à payer 1 250,00 €', 40, 190);
    const eng = await import('/src/ocrEngine.js');
    eng.setOcrEngine('paddle');
    const r = await eng.recognizeCanvas(c, ['fra', 'eng']);
    return { text: r.text, engine: r.engine, lines: r.lines.length, words: r.words.slice(0, 3).map((w) => ({ t: w.text, b: w.bbox })) };
  });
  expect(res.engine).toBe('paddle');
  expect(res.lines).toBe(2);
  expect(res.text).toMatch(/Facture/i);
  expect(res.text).toMatch(/1 ?250/);
  expect(res.words[0].b.x1).toBeGreaterThan(res.words[0].b.x0);
});
