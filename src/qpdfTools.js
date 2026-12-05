/**
 * Chiffrement AES-256 d'un PDF avec qpdf compilé en WebAssembly (100 % local, hors ligne).
 * Le module est chargé à la demande ; une instance neuve sert chaque opération.
 */
import { assetUrl } from './utils.js';

let wasmBytes = null;
let factory = null;

/** qpdf.js est un script classique (Emscripten) qui définit `Module` : on le charge à la demande. */
function loadFactory() {
  if (factory) return Promise.resolve(factory);
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = assetUrl('qpdf/qpdf.js');
    el.onload = () => {
      factory = globalThis.Module;
      try {
        delete globalThis.Module;
      } catch {
        globalThis.Module = undefined;
      }
      typeof factory === 'function' ? resolve(factory) : reject(new Error('qpdf indisponible'));
    };
    el.onerror = () => reject(new Error('qpdf.js introuvable'));
    document.head.appendChild(el);
  });
}

async function loadModule() {
  const [create, bytes] = await Promise.all([
    loadFactory(),
    wasmBytes ? Promise.resolve(wasmBytes) : fetch(assetUrl('qpdf/qpdf.wasm')).then((r) => {
      if (!r.ok) throw new Error('qpdf.wasm introuvable');
      return r.arrayBuffer();
    }),
  ]);
  wasmBytes = bytes;
  const logs = [];
  const mod = await create({
    wasmBinary: new Uint8Array(bytes),
    print: (l) => logs.push(l),
    printErr: (l) => logs.push(l),
    noInitialRun: true,
  });
  return { mod, logs };
}

function run(mod, args) {
  try {
    return mod.callMain(args) ?? 0;
  } catch (e) {
    if (typeof e?.status === 'number') return e.status; // sortie Emscripten
    throw e;
  }
}

/**
 * @param {Uint8Array} bytes
 * @param {{userPassword:string, ownerPassword?:string, allowPrint?:boolean, allowCopy?:boolean, allowModify?:boolean}} o
 * @returns {Promise<Uint8Array>}
 */
export async function encryptPdf(bytes, o) {
  if (!o.userPassword) throw new Error('Mot de passe vide');
  // Mot de passe propriétaire : celui fourni, sinon aléatoire (les droits restent appliqués).
  const owner = o.ownerPassword || Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const { mod, logs } = await loadModule();
  mod.FS.writeFile('/in.pdf', bytes);
  const code = run(mod, [
    '--encrypt', o.userPassword, owner, '256',
    `--print=${o.allowPrint === false ? 'none' : 'full'}`,
    `--extract=${o.allowCopy === false ? 'n' : 'y'}`,
    `--modify=${o.allowModify === false ? 'none' : 'all'}`,
    '--', '/in.pdf', '/out.pdf',
  ]);
  // qpdf renvoie 3 pour de simples avertissements : le fichier est alors produit.
  let out;
  try {
    out = mod.FS.readFile('/out.pdf');
  } catch {
    throw new Error(`Chiffrement impossible (${code}) ${logs.join(' ').slice(0, 160)}`);
  }
  return out;
}
