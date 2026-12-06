import { assetUrl } from './utils.js';

export const SUPPORTED_LANGS = ['fra', 'eng', 'spa', 'deu', 'ara'];

const VERSION = '1';

let worker = null;
let workerLangs = null;
let initPromise = null;
let activeLogger = null;
let paddleBroken = false;
let engineOverride = null;

/** Exécute `fn` avec un moteur imposé (sans toucher au réglage de l'utilisateur). */
export async function withOcrEngine(engine, fn) {
  const prev = engineOverride;
  engineOverride = engine === 'paddle' ? 'paddle' : null;
  try {
    return await fn();
  } finally {
    engineOverride = prev;
  }
}

/** Moteur OCR choisi : 'tesseract' (par défaut, plus rapide) ou 'paddle' (PaddleOCR, plus précis sur photos). */
export function getOcrEngine() {
  if (engineOverride) return engineOverride;
  try {
    return localStorage.getItem('pdfstudio.ocr.engine') === 'paddle' ? 'paddle' : 'tesseract';
  } catch {
    return 'tesseract';
  }
}

export function setOcrEngine(value) {
  try {
    localStorage.setItem('pdfstudio.ocr.engine', value === 'tesseract' ? 'tesseract' : 'paddle');
  } catch {
    /* stockage indisponible */
  }
  paddleBroken = false;
}
let lastUsed = 0;

/**
 * Crée (ou réutilise) le worker Tesseract. Les ressources sont servies
 * localement depuis `public/tesseract`, `public/tesseract-core` et
 * `public/tessdata`, avec des URL construites à partir de BASE_URL.
 */
function normalizeLangs(langs) {
  const list = Array.isArray(langs) ? langs : String(langs).split('+');
  const clean = [...new Set(list.map((l) => String(l).trim()).filter((l) => SUPPORTED_LANGS.includes(l)))];
  return clean.length ? clean : ['fra'];
}

async function ensureWorker(langsInput) {
  const langList = normalizeLangs(langsInput);
  const langsKey = langList.join('+');
  workerLangs = workerLangs || langsKey;
  if (worker && workerLangs === langsKey) return worker;

  if (worker && workerLangs !== langsKey) {
    try {
      await worker.terminate();
    } catch {
      /* ignore */
    }
    worker = null;
    initPromise = null;
  }
  if (initPromise) return initPromise;

  workerLangs = langsKey;
  // Import paresseux : Tesseract n'est chargé qu'au premier lancement d'un OCR.
  const { createWorker, OEM } = await import('tesseract.js');
  initPromise = createWorker(langList, OEM.LSTM_ONLY, {
    workerPath: `${assetUrl('tesseract/worker.min.js')}?v=${VERSION}`,
    corePath: assetUrl('tesseract-core'),
    langPath: assetUrl('tessdata'),
    cacheMethod: 'none', // évite IndexedDB (bloqué dans certains contextes sandboxés)
    workerBlobURL: true,
    legacyCore: false,
    legacyLang: false,
    logger: (m) => {
      if (activeLogger) activeLogger(m);
    },
    errorHandler: (e) => console.error('[tesseract]', e),
  })
    .then((w) => {
      worker = w;
      lastUsed = Date.now();
      return w;
    })
    .catch((err) => {
      initPromise = null;
      workerLangs = null;
      worker = null;
      throw err;
    });

  return initPromise;
}

function parseBlocks(data) {
  const lines = [];
  const words = [];
  for (const block of data.blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        const ws = (line.words || [])
          .filter((w) => w.text && w.text.trim())
          .map((w) => ({
            text: w.text.trim(),
            bbox: w.bbox,
            confidence: w.confidence,
          }));
        if (!ws.length) continue;
        lines.push({
          text: (line.text || ws.map((w) => w.text).join(' ')).replace(/\s+/g, ' ').trim(),
          bbox: line.bbox,
          confidence: line.confidence,
          words: ws,
        });
        words.push(...ws);
      }
    }
  }
  return { lines, words };
}

/**
 * Lance l'OCR sur un canvas déjà rendu.
 * @param {HTMLCanvasElement} canvas
 * @param {string[]|string} langsKey langues Tesseract (ex. ['fra','eng'])
 * @param {(m: {status: string, progress: number}) => void} onProgress
 */
export async function recognizeCanvas(canvas, langsKey, onProgress) {
  if (getOcrEngine() === 'paddle' && !paddleBroken) {
    try {
      const paddle = await import('./paddleOcr.js');
      if (paddle.paddleSupports(langsKey)) return await paddle.recognizePaddle(canvas, langsKey, onProgress);
    } catch (err) {
      // Modèles introuvables, mémoire insuffisante… : on bascule sur Tesseract pour la session.
      paddleBroken = true;
      console.warn('[paddle] indisponible, repli sur Tesseract', err);
    }
  }
  activeLogger = onProgress || null;
  const w = await ensureWorker(langsKey);
  activeLogger = onProgress || null;
  const result = await w.recognize(canvas, {}, { blocks: true, text: true });
  const data = result.data || {};
  const { lines, words } = parseBlocks(data);
  return {
    text: (data.text || '').replace(/\r\n/g, '\n').trim(),
    confidence: data.confidence || 0,
    lines,
    words,
    langs: normalizeLangs(langsKey),
    at: Date.now(),
  };
}

/**
 * Relit une seule ligne (découpe d'un bloc) : mode « ligne unique » de
 * Tesseract, beaucoup plus fiable pour les petits chiffres, virgules et
 * accents. Pour les blocs numériques, seuls chiffres et signes courants sont
 * autorisés.
 */
export async function recognizeLine(canvas, langsKey, { digits = false } = {}) {
  const w = await ensureWorker(langsKey);
  await w.setParameters({
    tessedit_pageseg_mode: '7',
    tessedit_char_whitelist: digits ? '0123456789,.-+/:€%$ ' : '',
    preserve_interword_spaces: '1',
  });
  try {
    const r = await w.recognize(canvas);
    const data = r.data || {};
    return { text: (data.text || '').replace(/\s+/g, ' ').trim(), confidence: data.confidence || 0 };
  } finally {
    await w.setParameters({ tessedit_pageseg_mode: '3', tessedit_char_whitelist: '' }).catch(() => {});
  }
}

export async function terminateOcr() {
  if (!worker) return;
  try {
    await worker.terminate();
  } catch {
    /* ignore */
  }
  worker = null;
  workerLangs = null;
  initPromise = null;
  activeLogger = null;
}

