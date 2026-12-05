import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

/** Assistant IA : l'API est simulée, on vérifie la confirmation, la validation et l'application. */

const FAKE_KEY = 'sk-ant-FAKEKEYFAKEKEYFAKEKEYFAKEKEY';

async function formPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 500]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Formulaire de test', { x: 30, y: 460, size: 16, font });
  const form = doc.getForm();
  form.createTextField('nom').addToPage(page, { x: 30, y: 400, width: 220, height: 22 });
  form.createTextField('ville').addToPage(page, { x: 30, y: 360, width: 220, height: 22 });
  const pays = form.createDropdown('pays');
  pays.addOptions(['France', 'Belgique']);
  pays.addToPage(page, { x: 30, y: 320, width: 160, height: 22 });
  return Buffer.from(await doc.save());
}

async function openForm(page, { enabled }) {
  await page.addInitScript(
    ({ enabled: on, key }) => {
      try {
        localStorage.setItem('pdf-studio-onboarded', '1');
        localStorage.setItem('pdf-studio-lang', 'fr');
        if (on) {
          localStorage.setItem('pdfstudio.ai.enabled', '1');
          localStorage.setItem('pdfstudio.ai.key', key);
          localStorage.setItem('pdfstudio.ai.profile', 'Nom : Dupont\nVille : Pontoise');
        }
      } catch {
        /* stockage indisponible */
      }
    },
    { enabled, key: FAKE_KEY }
  );
  await page.goto('/?open=home', { waitUntil: 'domcontentloaded' });
  await page.locator('#fileInput').setInputFiles({ name: 'form.pdf', mimeType: 'application/pdf', buffer: await formPdf() });
  await expect(page.locator('#tabForm')).toBeAttached({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => !document.getElementById('tabForm').hidden), { timeout: 30_000 }).toBe(true);
}

test('désactivé par défaut : aucun bouton assistant, aucun appel réseau', async ({ page }) => {
  let calls = 0;
  await page.route('https://api.anthropic.com/**', (r) => {
    calls++;
    r.abort();
  });
  await openForm(page, { enabled: false });
  await expect(page.locator('#btnAi')).toBeHidden();
  expect(calls).toBe(0);
});

test('confirmation avant envoi, validation des valeurs, application', async ({ page }) => {
  const requests = [];
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    const req = route.request();
    requests.push({ headers: req.headers(), body: JSON.parse(req.postData() || '{}') });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({
        content: [
          {
            type: 'tool_use',
            name: 'fill_form',
            input: {
              values: [
                { name: 'nom', value: 'Dupont' },
                { name: 'ville', value: 'Pontoise' },
                { name: 'pays', value: 'Mars' }, // option invalide → ignorée
                { name: 'inconnu', value: 'x' }, // champ inexistant → ignoré
              ],
              questions: ['Quelle est ta date de naissance ?'],
            },
          },
        ],
      }),
    });
  });

  await openForm(page, { enabled: true });
  await expect.poll(() => page.evaluate(() => document.getElementById('btnAi').hidden)).toBe(false);
  await page.evaluate(() => document.getElementById('btnAi').click());

  // Étape 1 : demande, profil coché par défaut.
  await page.locator('#aiAsk').fill('Remplis avec mes coordonnées');
  await expect(page.locator('#aiUseProfile')).toBeChecked();
  await page.locator('#aiNext').click();

  // Étape 2 : aperçu exact, aucun envoi encore.
  const preview = page.locator('#aiPreview');
  await expect(preview).toContainText('Remplis avec mes coordonnées');
  await expect(preview).toContainText('Dupont');
  await expect(preview).toContainText('"nom"');
  expect(requests.length).toBe(0);
  const shown = await preview.textContent();

  await page.locator('#aiSend').click();
  await expect(page.locator('#aiApply')).toBeVisible({ timeout: 15_000 });

  // Le texte envoyé est celui affiché ; la clé est dans l'en-tête, jamais dans le corps.
  expect(requests.length).toBe(1);
  expect(requests[0].body.messages[0].content).toBe(shown);
  expect(requests[0].headers['x-api-key']).toBe(FAKE_KEY);
  expect(JSON.stringify(requests[0].body)).not.toContain(FAKE_KEY);

  // Propositions valides uniquement + question posée + 2 ignorées.
  await expect(page.locator('[data-ai-use]')).toHaveCount(2);
  await expect(page.locator('.ai-questions')).toContainText('date de naissance');
  await expect(page.locator('#sheetBody')).toContainText('2 proposition(s) invalide(s)');

  // L'utilisateur corrige une valeur puis applique.
  await page.locator('[data-ai-value="1"]').fill('Cergy');
  await page.locator('#aiApply').click();
  const values = await page.evaluate(() => ({
    nom: document.querySelector('[data-field="nom"]').value,
    ville: document.querySelector('[data-field="ville"]').value,
  }));
  expect(values).toEqual({ nom: 'Dupont', ville: 'Cergy' });
});

test('profil décoché : non envoyé', async ({ page }) => {
  await page.route('https://api.anthropic.com/v1/messages', (r) => r.abort());
  await openForm(page, { enabled: true });
  await page.evaluate(() => document.getElementById('btnAi').click());
  await page.locator('#aiUseProfile').uncheck();
  await page.locator('#aiNext').click();
  await expect(page.locator('#aiPreview')).not.toContainText('Dupont');
  await expect(page.locator('#sheetBody')).toContainText("n'est pas inclus");
});

test('clé refusée : message clair, rien n’est appliqué', async ({ page }) => {
  await page.route('https://api.anthropic.com/v1/messages', (r) =>
    r.fulfill({ status: 401, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"message":"invalid x-api-key"}}' })
  );
  await openForm(page, { enabled: true });
  await page.evaluate(() => document.getElementById('btnAi').click());
  await page.locator('#aiNext').click();
  await page.locator('#aiSend').click();
  await expect(page.locator('#sheetBody')).toContainText('Clé refusée', { timeout: 15_000 });
  const nom = await page.evaluate(() => document.querySelector('[data-field="nom"]').value);
  expect(nom).toBe('');
});

test('réglages : effacer la clé désactive l’assistant', async ({ page }) => {
  await openForm(page, { enabled: true });
  await page.evaluate(() => document.getElementById('aiSettingsBtn').click());
  await expect(page.locator('#aiForget')).toBeVisible();
  await page.locator('#aiForget').click();
  const state = await page.evaluate(() => ({
    key: localStorage.getItem('pdfstudio.ai.key'),
    enabled: localStorage.getItem('pdfstudio.ai.enabled'),
    hidden: document.getElementById('btnAi').hidden,
  }));
  expect(state).toEqual({ key: null, enabled: null, hidden: true });
});

test('photo jointe : miniature, envoi dans la requête, rien en stockage local', async ({ page }) => {
  const requests = [];
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    requests.push(JSON.parse(route.request().postData() || '{}'));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ content: [{ type: 'tool_use', name: 'fill_form', input: { values: [{ name: 'nom', value: 'Martin' }] } }] }),
    });
  });
  await openForm(page, { enabled: true });
  await page.evaluate(() => document.getElementById('btnAi').click());

  // PNG 8×8 minimal
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4YWSEFTEMLQkAc/tLAZi7j8gAAAAASUVORK5CYII=', 'base64');
  await page.locator('#aiPhotoInput').setInputFiles({ name: 'carte.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('#aiThumbs img')).toHaveCount(1);
  await page.locator('#aiNext').click();
  await expect(page.locator('.ai-thumb img')).toHaveCount(1);
  await expect(page.locator('#sheetBody')).toContainText('1 photo(s)');
  expect(requests.length).toBe(0);

  await page.locator('#aiSend').click();
  await expect(page.locator('#aiApply')).toBeVisible({ timeout: 15_000 });
  const content = requests[0].messages[0].content;
  expect(content[0].type).toBe('image');
  expect(content[0].source.media_type).toBe('image/jpeg');
  expect(content.at(-1).type).toBe('text');

  // Aucune donnée de photo dans le stockage de l'appareil.
  const leaked = await page.evaluate((b64) => {
    const all = Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('|');
    return all.includes(b64.slice(0, 40));
  }, content[0].source.data);
  expect(leaked).toBe(false);
});
