/**
 * Outils de document, 100 % locaux : numéros de page, en-têtes et pieds de page,
 * signets, export Word (.docx) et comparaison de deux textes.
 * Les fonctions travaillent sur des octets PDF ou sur du texte : pas de DOM.
 */
import { PDFDocument, StandardFonts, rgb, PDFName, PDFHexString } from 'pdf-lib';

/* ───────────── Numéros de page, en-têtes et pieds de page ───────────── */

/** Remplace {n}, {total}, {date}, {titre} dans un modèle de texte. */
export function fillTemplate(tpl, { n, total, date, title }) {
  return String(tpl || '')
    .replaceAll('{n}', String(n))
    .replaceAll('{total}', String(total))
    .replaceAll('{date}', date || '')
    .replaceAll('{titre}', title || '');
}

/**
 * Ajoute en-tête, pied de page et numéros de page.
 * @param {Uint8Array} bytes
 * @param {{header?:string, footer?:string, numbering?:'none'|'bottom-center'|'bottom-right'|'bottom-left'|'top-right',
 *          numberFormat?:string, start?:number, skipFirst?:boolean, size?:number, margin?:number, date?:string, title?:string}} o
 */
export async function addHeaderFooter(bytes, o = {}) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = o.size || 10;
  const margin = o.margin || 28;
  const pages = doc.getPages();
  const total = pages.length;
  const start = Number.isFinite(o.start) ? o.start : 1;
  const numbering = o.numbering || 'bottom-center';
  const fmt = o.numberFormat || '{n} / {total}';
  const color = rgb(0.25, 0.25, 0.28);
  const ctx = { total, date: o.date || new Date().toLocaleDateString('fr-FR'), title: o.title || '' };
  const sanitize = (s) => s.replace(/[^ -ÿ]/g, '?'); // Helvetica standard : Latin-1

  pages.forEach((page, i) => {
    const { width, height } = page.getSize();
    const n = start + i;
    const draw = (text, where) => {
      const t = sanitize(text);
      if (!t.trim()) return;
      const w = font.widthOfTextAtSize(t, size);
      let x = (width - w) / 2;
      if (where.endsWith('right')) x = width - margin - w;
      if (where.endsWith('left')) x = margin;
      const y = where.startsWith('top') ? height - margin - size * 0.8 : margin * 0.7;
      page.drawText(t, { x, y, size, font, color });
    };
    const c = { ...ctx, n };
    if (o.header) draw(fillTemplate(o.header, c), 'top-center');
    if (o.footer) draw(fillTemplate(o.footer, c), 'bottom-left');
    if (numbering !== 'none' && !(o.skipFirst && i === 0)) draw(fillTemplate(fmt, c), numbering);
  });
  return doc.save();
}

/* ───────────── Signets (plan du document) ───────────── */

/**
 * Remplace le plan du document. Chaque entrée : { title, page (1-based), level (0 = racine) }.
 * Un niveau ne peut dépasser d'un cran le précédent.
 */
export async function setBookmarks(bytes, entries) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const ctx = doc.context;
  const pages = doc.getPages();
  const catalog = doc.catalog;
  if (!entries.length) {
    catalog.delete(PDFName.of('Outlines'));
    return doc.save();
  }
  // Normalise les niveaux.
  let prev = -1;
  const items = entries.map((e) => {
    const level = Math.max(0, Math.min(Math.floor(e.level || 0), prev + 1));
    prev = level;
    return { title: String(e.title || 'Sans titre'), page: Math.min(Math.max(1, e.page | 0), pages.length), level, children: [] };
  });
  const roots = [];
  const stack = [];
  for (const it of items) {
    while (stack.length > it.level) stack.pop();
    (stack.length ? stack[stack.length - 1].children : roots).push(it);
    stack.push(it);
  }
  const outlines = ctx.obj({ Type: 'Outlines' });
  const outlinesRef = ctx.register(outlines);
  const count = (list) => list.reduce((s, x) => s + 1 + count(x.children), 0);
  const build = (list, parentRef) => {
    const refs = list.map((it) => {
      const dict = ctx.obj({});
      it.ref = ctx.register(dict);
      it.dict = dict;
      return it;
    });
    refs.forEach((it, i) => {
      const { dict } = it;
      dict.set(PDFName.of('Title'), PDFHexString.fromText(it.title));
      dict.set(PDFName.of('Parent'), parentRef);
      if (i > 0) dict.set(PDFName.of('Prev'), refs[i - 1].ref);
      if (i < refs.length - 1) dict.set(PDFName.of('Next'), refs[i + 1].ref);
      dict.set(PDFName.of('Dest'), ctx.obj([pages[it.page - 1].ref, PDFName.of('Fit')]));
      if (it.children.length) {
        const kids = build(it.children, it.ref);
        dict.set(PDFName.of('First'), kids[0].ref);
        dict.set(PDFName.of('Last'), kids[kids.length - 1].ref);
        dict.set(PDFName.of('Count'), ctx.obj(count(it.children)));
      }
    });
    return refs;
  };
  const top = build(roots, outlinesRef);
  outlines.set(PDFName.of('First'), top[0].ref);
  outlines.set(PDFName.of('Last'), top[top.length - 1].ref);
  outlines.set(PDFName.of('Count'), ctx.obj(count(roots)));
  catalog.set(PDFName.of('Outlines'), outlinesRef);
  catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  return doc.save();
}

/** Lit le plan d'un document pdf.js → liste à plat { title, page, level }. */
export async function readBookmarks(pdfjsDoc) {
  const outline = await pdfjsDoc.getOutline();
  const out = [];
  const pageOf = async (dest) => {
    try {
      const d = typeof dest === 'string' ? await pdfjsDoc.getDestination(dest) : dest;
      if (!Array.isArray(d)) return 1;
      const ref = d[0];
      return typeof ref === 'number' ? ref + 1 : (await pdfjsDoc.getPageIndex(ref)) + 1;
    } catch {
      return 1;
    }
  };
  const walk = async (items, level) => {
    for (const it of items || []) {
      out.push({ title: it.title || '', page: await pageOf(it.dest), level });
      await walk(it.items, level + 1);
    }
  };
  await walk(outline, 0);
  return out;
}

/* ───────────── Export Word (.docx) ───────────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Archive ZIP « stockée » (sans compression) : suffisante pour un .docx. */
export function zipStore(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255];
  const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const head = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0),
    ]);
    chunks.push(head, name, data);
    central.push(
      new Uint8Array([
        ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
        ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0),
        ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
      ]),
      name
    );
    offset += head.length + name.length + data.length;
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(centralSize), ...u32(offset), ...u16(0),
  ]);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// Caractères interdits en XML 1.0.
const xmlClean = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');

/**
 * Construit un .docx à partir de pages de texte.
 * @param {{text:string}[]} pages  texte de chaque page (paragraphes séparés par une ligne vide)
 */
export function buildDocx(pages, { title = 'Document' } = {}) {
  const body = [];
  pages.forEach((pg, i) => {
    const paras = String(pg.text || '').split(/\n{2,}/).map((p) => p.replace(/\n/g, ' ').trim()).filter(Boolean);
    if (i > 0) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    for (const p of paras) body.push(`<w:p><w:r><w:t xml:space="preserve">${xmlEsc(xmlClean(p))}</w:t></w:r></w:p>`);
    if (!paras.length) body.push('<w:p/>');
  });
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zipStore([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEsc(xmlClean(title))}</dc:title></cp:coreProperties>` },
    { name: 'word/document.xml', data: doc },
  ]);
}

/* ───────────── Comparaison de deux textes ───────────── */

/** Compare deux listes de lignes. Retourne [{ type: 'same'|'del'|'add', text }]. */
export function diffLines(a, b) {
  const n = a.length;
  const m = b.length;
  // On retire le préfixe et le suffixe communs avant la LCS (cas le plus fréquent : peu de différences).
  let s = 0;
  while (s < n && s < m && a[s] === b[s]) s++;
  let e = 0;
  while (e < n - s && e < m - s && a[n - 1 - e] === b[m - 1 - e]) e++;
  const A = a.slice(s, n - e);
  const B = b.slice(s, m - e);
  const out = a.slice(0, s).map((text) => ({ type: 'same', text }));
  if (A.length * B.length > 16_000_000) {
    // Trop gros : on signale tout le bloc central comme remplacé.
    A.forEach((text) => out.push({ type: 'del', text }));
    B.forEach((text) => out.push({ type: 'add', text }));
  } else {
    const w = B.length + 1;
    const L = new Uint16Array((A.length + 1) * w);
    for (let i = A.length - 1; i >= 0; i--) {
      for (let j = B.length - 1; j >= 0; j--) {
        L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < A.length && j < B.length) {
      if (A[i] === B[j]) {
        out.push({ type: 'same', text: A[i] });
        i++;
        j++;
      } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) out.push({ type: 'del', text: A[i++] });
      else out.push({ type: 'add', text: B[j++] });
    }
    while (i < A.length) out.push({ type: 'del', text: A[i++] });
    while (j < B.length) out.push({ type: 'add', text: B[j++] });
  }
  a.slice(n - e).forEach((text) => out.push({ type: 'same', text }));
  return out;
}

/** Normalise une ligne pour la comparaison (espaces, casse des espaces insécables). */
export function normalizeLine(s) {
  return String(s).replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Regroupe les éléments de texte pdf.js en lignes (même ordonnée, de gauche à droite). */
export function itemsToText(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const y = it.transform?.[5] ?? 0;
    const x = it.transform?.[4] ?? 0;
    const h = Math.abs(it.height || it.transform?.[3] || 10);
    let row = rows.find((r) => Math.abs(r.y - y) <= Math.max(2, h * 0.35));
    if (!row) rows.push((row = { y, parts: [] }));
    row.parts.push({ x, s: it.str });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' '))
    .join('\n');
}
