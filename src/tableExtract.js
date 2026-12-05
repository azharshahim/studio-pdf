/**
 * Détection de tableaux dans le texte d'un PDF (positions des mots) et export CSV / Excel (.xlsx).
 * Fonctionne sur le texte natif ; pour un scan, lancer l'OCR d'abord (les mots OCR ont des positions).
 */
import { zipStore } from './docTools.js';

/** Élément de texte : { str, x, y, width, height } (repère PDF, y vers le haut). */
export function normalizeItems(items) {
  return (items || [])
    .filter((it) => it && typeof it.str === 'string' && it.str.trim())
    .map((it) => {
      const h = Math.abs(it.height || it.transform?.[3] || 10) || 10;
      const x = it.x ?? it.transform?.[4] ?? 0;
      const y = it.y ?? it.transform?.[5] ?? 0;
      const width = it.width > 0 ? it.width : it.str.length * h * 0.5;
      return { str: it.str, x, y, width, height: h };
    });
}

/** Regroupe en lignes (même ordonnée) puis en cellules (écart horizontal important). */
export function buildRows(items) {
  const rows = [];
  for (const it of normalizeItems(items)) {
    let row = rows.find((r) => Math.abs(r.y - it.y) <= Math.max(2, it.height * 0.4));
    if (!row) rows.push((row = { y: it.y, items: [] }));
    row.items.push(it);
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    const sorted = r.items.sort((a, b) => a.x - b.x);
    const cells = [];
    for (const it of sorted) {
      const last = cells[cells.length - 1];
      const gap = last ? it.x - last.x2 : Infinity;
      if (last && gap <= Math.max(it.height * 0.9, 6)) {
        last.text += (gap > it.height * 0.12 ? ' ' : '') + it.str;
        last.x2 = Math.max(last.x2, it.x + it.width);
      } else {
        cells.push({ text: it.str, x: it.x, x2: it.x + it.width });
      }
    }
    return { y: r.y, cells };
  });
}

/** Colonnes d'un bloc : union des étendues horizontales des cellules (cellules très larges ignorées). */
function columnsOf(block) {
  const widths = block.flatMap((r) => r.cells.map((c) => c.x2 - c.x));
  const total = Math.max(...block.flatMap((r) => r.cells.map((c) => c.x2))) - Math.min(...block.flatMap((r) => r.cells.map((c) => c.x)));
  const limit = Math.max(total * 0.6, 1);
  const spans = block.flatMap((r) => r.cells.filter((c) => c.x2 - c.x <= limit).map((c) => [c.x, c.x2])).sort((a, b) => a[0] - b[0]);
  const cols = [];
  for (const [a, b] of spans) {
    const last = cols[cols.length - 1];
    if (last && a <= last[1] + 2) last[1] = Math.max(last[1], b);
    else cols.push([a, b]);
  }
  return widths.length ? cols : [];
}

/**
 * Transforme une page en lignes de tableau.
 * Les lignes à une seule cellule restent en colonne A ; un bloc de lignes à plusieurs cellules devient un tableau aligné.
 * @returns {string[][]}
 */
export function pageToTable(items) {
  const rows = buildRows(items);
  const out = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].cells.length < 2) {
      out.push([rows[i].cells.map((c) => c.text).join(' ')]);
      i++;
      continue;
    }
    // Bloc tabulaire : lignes à ≥ 2 cellules (une ligne isolée à 1 cellule dedans est tolérée, ex. cellule fusionnée).
    let j = i;
    while (j < rows.length && (rows[j].cells.length >= 2 || (rows[j + 1] && rows[j + 1].cells.length >= 2 && rows[j - 1]?.cells.length >= 2))) j++;
    const block = rows.slice(i, j);
    const cols = columnsOf(block);
    for (const r of block) {
      const line = new Array(cols.length).fill('');
      for (const c of r.cells) {
        const mid = (c.x + c.x2) / 2;
        let k = cols.findIndex(([a, b]) => mid >= a - 1 && mid <= b + 1);
        if (k < 0) k = cols.reduce((best, [a, b], idx) => (Math.abs((a + b) / 2 - mid) < Math.abs((cols[best][0] + cols[best][1]) / 2 - mid) ? idx : best), 0);
        line[k] = line[k] ? `${line[k]} ${c.text}` : c.text;
      }
      out.push(line);
    }
    i = j;
  }
  return out;
}

/* ───────────── CSV ───────────── */

const csvCell = (s, sep) => (/["\n\r]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV UTF-8 avec BOM, séparateur « ; » (ouvre directement dans Excel en français). */
export function tablesToCsv(pages, { sep = ';' } = {}) {
  const lines = [];
  pages.forEach((rows, idx) => {
    if (pages.length > 1 && idx > 0) lines.push('');
    for (const r of rows) lines.push(r.map((c) => csvCell(c, sep)).join(sep));
  });
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/* ───────────── XLSX ───────────── */

export function colName(n) {
  let s = '';
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Nombre simple (« 1 234,56 », « -12.5 ») → Number ; sinon null. Les codes à zéro initial restent du texte. */
export function parseNumber(s) {
  const t = String(s).trim().replace(/[   ]/g, '');
  if (!/^[-−]?\d+([.,]\d+)?$/.test(t)) return null;
  if (/^[-−]?0\d/.test(t)) return null; // 0612345678, 007…
  if (t.replace(/[-−.,]/g, '').length > 15) return null;
  return Number(t.replace('−', '-').replace(',', '.'));
}

const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const xmlClean = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');

function sheetXml(rows) {
  const body = rows
    .map((r, ri) => {
      const cells = r
        .map((val, ci) => {
          if (val === '' || val == null) return '';
          const ref = `${colName(ci)}${ri + 1}`;
          const num = parseNumber(val);
          return num !== null
            ? `<c r="${ref}"><v>${num}</v></c>`
            : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(xmlClean(val))}</t></is></c>`;
        })
        .join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

/** Classeur .xlsx : une feuille par page (feuilles vides ignorées). */
export function tablesToXlsx(pages) {
  const sheets = pages.map((rows, i) => ({ rows, name: `Page ${i + 1}` })).filter((s) => s.rows.length);
  if (!sheets.length) sheets.push({ rows: [[]], name: 'Page 1' });
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>` },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.rows) })),
  ];
  return zipStore(files);
}
