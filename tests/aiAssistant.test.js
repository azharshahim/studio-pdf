import { describe, expect, it } from 'vitest';
import {
  AiError,
  AI_DEFAULT_MODEL,
  MAX_DOC_CHARS,
  askClaude,
  buildAiRequest,
  clearAiKey,
  fitSize,
  MAX_IMAGES,
  getAiSettings,
  isAiReady,
  isPlausibleKey,
  maskKey,
  saveAiSettings,
  validateSuggestions,
} from '../src/aiAssistant.js';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

const FIELDS = [
  { name: 'nom', type: 'text', value: 'Ancien', options: [] },
  { name: 'ville', type: 'text', value: '', options: [] },
  { name: 'abonne', type: 'checkbox', value: '', options: [] },
  { name: 'pays', type: 'select', value: 'France', options: ['France', 'Belgique', 'Suisse'] },
  { name: 'ok', type: 'button', value: '', options: [] },
];

describe('réglages de l\'assistant', () => {
  it('est désactivé par défaut et sans clé', () => {
    const s = getAiSettings(memoryStorage());
    expect(s.enabled).toBe(false);
    expect(s.apiKey).toBe('');
    expect(s.model).toBe(AI_DEFAULT_MODEL);
    expect(isAiReady(s)).toBe(false);
  });

  it('enregistre, relit puis efface la clé', () => {
    const st = memoryStorage();
    saveAiSettings({ enabled: true, apiKey: '  sk-ant-abcdefghijklmnopqrstuvwxyz  ', profile: 'Nom : Dupont' }, st);
    const s = getAiSettings(st);
    expect(s.apiKey).toBe('sk-ant-abcdefghijklmnopqrstuvwxyz');
    expect(isAiReady(s)).toBe(true);
    clearAiKey(st);
    const after = getAiSettings(st);
    expect(after.apiKey).toBe('');
    expect(after.enabled).toBe(false);
    expect(after.profile).toBe('Nom : Dupont'); // le profil n'est pas touché
  });

  it('ignore un modèle inconnu', () => {
    const st = memoryStorage();
    saveAiSettings({ model: 'gpt-x' }, st);
    expect(getAiSettings(st).model).toBe(AI_DEFAULT_MODEL);
  });

  it('valide et masque la clé', () => {
    expect(isPlausibleKey('sk-ant-abcdefghijklmnopqrstuvwxyz')).toBe(true);
    expect(isPlausibleKey('abc')).toBe(false);
    expect(maskKey('sk-ant-abcdefghijklmnopqrstuvwxyz')).toBe('sk-ant-…wxyz');
    expect(maskKey('sk-ant-abcdefghijklmnopqrstuvwxyz')).not.toContain('abcdefghij');
  });
});

describe('construction de la requête', () => {
  it('n\'inclut le profil que sur demande', () => {
    const base = { fields: FIELDS, docText: 'Texte', profile: 'Nom : Dupont', instruction: '' };
    const sans = buildAiRequest({ ...base, includeProfile: false });
    const avec = buildAiRequest({ ...base, includeProfile: true });
    expect(sans.userText).not.toContain('Dupont');
    expect(sans.includesProfile).toBe(false);
    expect(avec.userText).toContain('Dupont');
    expect(avec.includesProfile).toBe(true);
  });

  it('exclut les boutons et tronque le document', () => {
    const r = buildAiRequest({ fields: FIELDS, docText: 'x'.repeat(MAX_DOC_CHARS + 500) });
    expect(r.fieldCount).toBe(4);
    expect(r.userText).not.toContain('"ok"');
    expect(r.userText).toContain('[…tronqué]');
  });

  it('le message envoyé est exactement celui affiché', () => {
    const r = buildAiRequest({ fields: FIELDS, docText: 'abc', instruction: 'Remplis' });
    expect(r.body.messages[0].content).toBe(r.userText);
    expect(r.body.tool_choice).toEqual({ type: 'tool', name: 'fill_form' });
  });

  it('ne contient aucune clé', () => {
    const r = buildAiRequest({ fields: FIELDS });
    expect(JSON.stringify(r.body)).not.toMatch(/sk-ant/);
  });
});

describe('validation des valeurs proposées', () => {
  it('accepte les valeurs valides et normalise', () => {
    const { accepted } = validateSuggestions(FIELDS, [
      { name: 'nom', value: ' Dupont ' },
      { name: 'ville', value: 'Pontoise' },
      { name: 'abonne', value: 'oui' },
      { name: 'pays', value: 'belgique' },
    ]);
    expect(Object.fromEntries(accepted.map((a) => [a.name, a.value]))).toEqual({
      nom: 'Dupont',
      ville: 'Pontoise',
      abonne: 'true',
      pays: 'Belgique',
    });
  });

  it('rejette champ inconnu, bouton, option invalide, valeur vide ou identique', () => {
    const { accepted, rejected } = validateSuggestions(FIELDS, [
      { name: 'inconnu', value: 'x' },
      { name: 'ok', value: 'x' },
      { name: 'pays', value: 'Mars' },
      { name: 'ville', value: '   ' },
      { name: 'nom', value: 'Ancien' },
      { name: 'abonne', value: 'peut-être' },
    ]);
    expect(accepted).toEqual([]);
    expect(Object.fromEntries(rejected.map((r) => [r.name, r.reason]))).toEqual({
      inconnu: 'unknown',
      ok: 'type',
      pays: 'option',
      ville: 'empty',
      nom: 'same',
      abonne: 'value',
    });
  });

  it('refuse une valeur démesurée et retire les caractères de contrôle', () => {
    const { accepted, rejected } = validateSuggestions(FIELDS, [
      { name: 'nom', value: 'a'.repeat(600) },
      { name: 'ville', value: 'Pon\u0000toi\nse' },
    ]);
    expect(rejected[0]).toEqual({ name: 'nom', reason: 'long' });
    expect(accepted[0].value).toBe('Pon toi se');
  });
});

describe('appel à l\'API', () => {
  const request = buildAiRequest({ fields: FIELDS });
  const okResponse = (input) => ({
    ok: true,
    status: 200,
    json: async () => ({ content: [{ type: 'tool_use', name: 'fill_form', input }] }),
  });

  it('envoie la clé dans les en-têtes, pas dans le corps', async () => {
    let seen;
    const fetchImpl = async (url, init) => {
      seen = { url, init };
      return okResponse({ values: [{ name: 'nom', value: 'Dupont' }], questions: ['Date de naissance ?'] });
    };
    const out = await askClaude({ apiKey: 'sk-ant-secret', request, fetchImpl });
    expect(seen.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen.init.headers['x-api-key']).toBe('sk-ant-secret');
    expect(seen.init.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(seen.init.body).not.toContain('sk-ant-secret');
    expect(out.values).toEqual([{ name: 'nom', value: 'Dupont' }]);
    expect(out.questions).toEqual(['Date de naissance ?']);
  });

  it.each([
    [401, '', 'key'],
    [429, '', 'rate'],
    [400, 'Your credit balance is too low', 'credit'],
    [400, 'autre', 'bad'],
    [529, '', 'server'],
  ])('traduit le statut %i en code %s', async (status, message, code) => {
    const fetchImpl = async () => ({ ok: false, status, json: async () => ({ error: { message } }) });
    await expect(askClaude({ apiKey: 'k', request, fetchImpl })).rejects.toMatchObject({ code });
  });

  it('signale une erreur réseau et une réponse sans outil', async () => {
    await expect(
      askClaude({ apiKey: 'k', request, fetchImpl: async () => { throw new TypeError('offline'); } })
    ).rejects.toMatchObject({ code: 'network' });
    await expect(
      askClaude({ apiKey: 'k', request, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ content: [] }) }) })
    ).rejects.toBeInstanceOf(AiError);
  });

  it('refuse sans clé', async () => {
    await expect(askClaude({ apiKey: '', request, fetchImpl: async () => okResponse({}) })).rejects.toMatchObject({ code: 'key' });
  });
});

describe('photos jointes', () => {
  const img = { mediaType: 'image/jpeg', data: 'QUJD' };

  it('ajoute les images avant le texte dans le message', () => {
    const r = buildAiRequest({ fields: FIELDS, images: [img, img] });
    const content = r.body.messages[0].content;
    expect(r.imageCount).toBe(2);
    expect(content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } });
    expect(content.at(-1)).toEqual({ type: 'text', text: r.userText });
    expect(r.userText).toContain('PHOTOS JOINTES : 2');
  });

  it('sans photo, le message reste un simple texte', () => {
    const r = buildAiRequest({ fields: FIELDS });
    expect(typeof r.body.messages[0].content).toBe('string');
    expect(r.imageCount).toBe(0);
  });

  it('ignore les types non image et limite le nombre', () => {
    const many = Array.from({ length: MAX_IMAGES + 3 }, () => img);
    expect(buildAiRequest({ fields: FIELDS, images: many }).imageCount).toBe(MAX_IMAGES);
    expect(buildAiRequest({ fields: FIELDS, images: [{ mediaType: 'application/pdf', data: 'x' }] }).imageCount).toBe(0);
  });

  it('réduit sans jamais agrandir', () => {
    expect(fitSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
});

import { askClaudeText, buildChatRequest } from '../src/aiAssistant.js';
describe('assistant de document (texte libre)', () => {
  it('buildChatRequest : résumé, sans outil, texte exact', () => {
    const r = buildChatRequest({ task: 'summary', docText: 'Contrat de test.' });
    expect(r.userText).toContain('Résume ce document');
    expect(r.userText).toContain('Contrat de test.');
    expect(r.body.tools).toBeUndefined();
    expect(r.body.messages[0].content).toBe(r.userText);
  });
  it('askClaudeText : renvoie le texte et mappe les erreurs', async () => {
    const ok = async () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'Réponse' }] }) });
    expect(await askClaudeText({ apiKey: 'k', request: buildChatRequest({ docText: 'x' }), fetchImpl: ok })).toBe('Réponse');
    const bad = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'no' } }) });
    await expect(askClaudeText({ apiKey: 'k', request: buildChatRequest({ docText: 'x' }), fetchImpl: bad })).rejects.toMatchObject({ code: 'key' });
    await expect(askClaudeText({ request: buildChatRequest({ docText: 'x' }) })).rejects.toMatchObject({ code: 'key' });
  });
});
