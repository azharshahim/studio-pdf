import { expect, test } from '@playwright/test';

async function gotoApp(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('pdf-studio-onboarded', '1');
      localStorage.setItem('pdf-studio-lang', 'fr');
    } catch {
      /* stockage indisponible */
    }
  });
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#homePhotos')).toBeVisible();
}

/** Image de test (fond coloré + disque) en PNG. */
const makePng = (page, w, h, color) =>
  page.evaluate(
    ([w, h, color]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = color;
      x.fillRect(0, 0, w, h);
      x.fillStyle = '#111';
      x.beginPath();
      x.arc(w / 2, h / 2, Math.min(w, h) / 4, 0, Math.PI * 2);
      x.fill();
      return c.toDataURL('image/png').split(',')[1];
    },
    [w, h, color]
  );

test.describe('Photos en PDF', () => {
  test('import direct → éditeur à 4 coins → PDF modifiable de 2 pages', async ({ page }) => {
    await gotoApp(page);
    const a = await makePng(page, 600, 800, '#fde68a');
    const b = await makePng(page, 800, 600, '#bfdbfe');
    await page.locator('#homePhotos').tap();

    const chooser = page.waitForEvent('filechooser');
    await page.locator('#photoGallery').tap();
    await (await chooser).setFiles([
      { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(a, 'base64') },
      { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(b, 'base64') },
    ]);
    // On arrive directement dans l'éditeur, sur la première photo ajoutée.
    await expect(page.locator('#sheetTitle')).toContainText('1 / 2');
    await expect(page.locator('[data-pe-handle]')).toHaveCount(4);

    // Loupe pendant le glissement d'un coin.
    const h = page.locator('[data-pe-handle="0"]');
    const box = await h.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 20);
    await expect(page.locator('#peLoupe')).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('#peLoupe')).toBeHidden();

    await page.locator('#peTabLook').tap();
    await expect(page.locator('[data-pe-filter]')).toHaveCount(7);
    await page.locator('[data-pe-filter="shadow"]').tap();
    await expect(page.locator('[data-pe-filter="shadow"]')).toHaveClass(/on/);
    // Comparer : l'aperçu reste affiché tant que le bouton est maintenu.
    const cmpBox = await page.locator('#peCompare').boundingBox();
    await page.mouse.move(cmpBox.x + 10, cmpBox.y + 10);
    await page.mouse.down();
    await expect(page.locator('#peCanvas')).toBeVisible();
    await page.mouse.up();
    await page.locator('[data-pe-filter="bw"]').tap();
    await expect(page.locator('[data-pe-filter="bw"]')).toHaveClass(/on/);
    await page.locator('#peNext').tap();
    await expect(page.locator('#sheetTitle')).toContainText('2 / 2');
    await page.locator('#peRotate').tap();

    await page.locator('#peFinish').tap();
    await page.locator('#photoName').fill('Courrier mairie');
    const paddleHits = [];
    page.on('request', (r) => { if (/paddle\/(det|rec)\.onnx/.test(r.url())) paddleHits.push(r.url()); });
    await page.locator('#photoCreate').tap();

    await expect.poll(() => page.evaluate(() => window.__pdfStudio.state.numPages), { timeout: 30_000 }).toBe(2);
    expect(await page.evaluate(() => window.__pdfStudio.state.fileName)).toBe('Courrier mairie.pdf');
    // Ouvert en modification (pas en lecture seule).
    await expect.poll(() => page.evaluate(() => document.body.classList.contains('reading'))).toBe(false);
    // La lecture automatique des photos utilise PaddleOCR (réglage par défaut inchangé : Tesseract).
    await expect.poll(() => paddleHits.length, { timeout: 60_000 }).toBeGreaterThan(0);
    expect(await page.evaluate(() => localStorage.getItem('pdfstudio.ocr.engine'))).not.toBe('paddle');
  });

  test('redressement, filtres Vif / Texte noir, test de lecture', async ({ page }) => {
    await gotoApp(page);
    // Page de texte inclinée de 4° : le redressement doit ramener l'angle détecté à ~0.
    const res = await page.evaluate(async () => {
      const { deskewAngle, rotateSmall } = await import('/src/docScan.js');
      const { applyFilter } = await import('/src/photoPdf.js');
      const c = document.createElement('canvas');
      c.width = 600;
      c.height = 800;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 600, 800);
      x.translate(300, 400);
      x.rotate((4 * Math.PI) / 180);
      x.fillStyle = '#111';
      for (let y = -300; y < 300; y += 28) x.fillRect(-240, y, 480, 9);
      const before = deskewAngle(c);
      const after = deskewAngle(rotateSmall(c, -before));
      const vivid = applyFilter(c, 'vivid');
      const ink = applyFilter(c, 'ink');
      return { before, after, vivid: [vivid.width, vivid.height], ink: [ink.width, ink.height] };
    });
    expect(Math.abs(res.before)).toBeGreaterThan(3);
    expect(Math.abs(res.after)).toBeLessThan(1);
    expect(res.vivid).toEqual([600, 800]);
    expect(res.ink).toEqual([600, 800]);
  });

  test('caméra intégrée : photo, rafale, torche absente sans erreur, retour à l éditeur', async ({ page, context }) => {
    await context.grantPermissions(['camera']);
    await gotoApp(page);
    await page.locator('#homePhotos').tap();
    await page.locator('#photoCamera').tap();
    await expect(page.locator('#pcVideo')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.querySelector('#pcVideo')?.videoWidth || 0), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.locator('#pcShoot').tap();
    await expect(page.locator('#pcCount')).toHaveText('1', { timeout: 15_000 });
    await page.locator('#pcBurst').tap();
    await expect(page.locator('#pcCount')).toHaveText('2', { timeout: 15_000 });
    await page.locator('#pcBurst').tap();
    await page.locator('#pcDone').tap();
    await expect(page.locator('#peStage')).toBeVisible();
    // Les flux vidéo sont bien coupés.
    const live = await page.evaluate(() => (window.__camLive = document.querySelectorAll('video').length));
    expect(live).toBe(0);
    // Onglet Aspect : chips Redresser / Tester la lecture et filtres ajoutés.
    await page.locator('#peTabLook').tap();
    await expect(page.locator('#peStraight')).toBeVisible();
    await expect(page.locator('[data-pe-filter="vivid"]')).toBeVisible();
    await expect(page.locator('[data-pe-filter="ink"]')).toBeVisible();
    await page.locator('#peTest').tap();
    await expect(page.locator('#peTestOut')).toContainText('%', { timeout: 60_000 });
  });

  test('caméra : le document est détecté en direct et entouré', async ({ page, context }) => {
    await context.grantPermissions(['camera']);
    // Caméra simulée : une feuille blanche inclinée sur fond sombre.
    await page.addInitScript(() => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 480;
      const x = c.getContext('2d');
      const draw = () => {
        x.fillStyle = '#2a2d33';
        x.fillRect(0, 0, 640, 480);
        x.fillStyle = '#f4f1ea';
        x.beginPath();
        x.moveTo(150, 60);
        x.lineTo(500, 85);
        x.lineTo(470, 420);
        x.lineTo(130, 395);
        x.closePath();
        x.fill();
        requestAnimationFrame(draw);
      };
      draw();
      navigator.mediaDevices.getUserMedia = async () => c.captureStream(15);
    });
    await gotoApp(page);
    await page.locator('#homePhotos').tap();
    await page.locator('#photoCamera').tap();
    await expect(page.locator('#pcLive.ok')).toBeVisible({ timeout: 20_000 });
    const pts = await page.locator('#pcPoly').getAttribute('points');
    expect(pts.trim().split(/\s+/)).toHaveLength(4);
    await expect(page.locator('#pcHint')).toContainText('photographier');
  });
});
