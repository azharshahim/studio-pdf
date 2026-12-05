import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { addHeaderFooter, setBookmarks, readBookmarks, buildDocx, diffLines, fillTemplate, crc32, zipStore } from '../src/docTools.js';

async function makePdf(n = 3) {
  const d = await PDFDocument.create();
  for (let i = 0; i < n; i++) d.addPage([300, 400]);
  return d.save();
}
async function open(bytes) {
  return pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
}
async function pageText(doc, n) {
  const tc = await (await doc.getPage(n)).getTextContent();
  return tc.items.map((i) => i.str).join(' ');
}

describe('numéros de page, en-têtes et pieds de page', () => {
  it('numérote « n / total », ajoute en-tête et pied, saute la première page', async () => {
    const out = await addHeaderFooter(await makePdf(3), { header: 'Rapport {titre}', footer: 'Le {date}', title: 'X', date: '05/12/2026', skipFirst: true });
    const doc = await open(out);
    const t1 = await pageText(doc, 1);
    const t2 = await pageText(doc, 2);
    expect(t1).toContain('Rapport X');
    expect(t1).not.toContain('1 / 3');
    expect(t2).toContain('2 / 3');
    expect(t2).toContain('Le 05/12/2026');
  });
  it('remplace les variables', () => {
    expect(fillTemplate('{n}/{total}', { n: 2, total: 9 })).toBe('2/9');
  });
});

describe('signets', () => {
  it('écrit puis relit un plan à deux niveaux', async () => {
    const out = await setBookmarks(await makePdf(4), [
      { title: 'Introduction', page: 1, level: 0 },
      { title: 'Contexte é', page: 2, level: 1 },
      { title: 'Conclusion', page: 4, level: 0 },
    ]);
    const doc = await open(out);
    const bm = await readBookmarks(doc);
    expect(bm).toEqual([
      { title: 'Introduction', page: 1, level: 0 },
      { title: 'Contexte é', page: 2, level: 1 },
      { title: 'Conclusion', page: 4, level: 0 },
    ]);
  });
  it('une liste vide supprime le plan', async () => {
    const withBm = await setBookmarks(await makePdf(2), [{ title: 'A', page: 1, level: 0 }]);
    const without = await setBookmarks(withBm, []);
    expect(await readBookmarks(await open(without))).toEqual([]);
  });
});

describe('export Word', () => {
  it('produit une archive valide avec le texte échappé', () => {
    const bytes = buildDocx([{ text: 'Bonjour & <bienvenue>\n\nDeuxième paragraphe' }, { text: 'Page 2' }], { title: 'T' });
    expect(bytes[0]).toBe(0x50); // « PK »
    const s = Buffer.from(bytes).toString('latin1');
    expect(s).toContain('word/document.xml');
    expect(Buffer.from(bytes).toString('utf8')).toContain('Bonjour &amp; &lt;bienvenue&gt;');
    expect(Buffer.from(bytes).toString('utf8')).toContain('w:br w:type="page"');
  });
  it('crc32 connu', () => {
    expect(crc32(new TextEncoder().encode('123456789')).toString(16)).toBe('cbf43926');
  });
  it('le zip se relit avec unzip si disponible', async () => {
    const { execFileSync } = await import('node:child_process');
    const fs = await import('node:fs');
    const os = await import('node:os');
    const f = `${os.tmpdir()}/t-${Date.now()}.docx`;
    fs.writeFileSync(f, buildDocx([{ text: 'a' }]));
    try {
      const out = execFileSync('unzip', ['-t', f]).toString();
      expect(out).toContain('No errors');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    } finally {
      fs.unlinkSync(f);
    }
    expect(zipStore([]).length).toBe(22);
  });
});

describe('comparaison', () => {
  it('repère ajouts et suppressions', () => {
    const d = diffLines(['a', 'b', 'c', 'd'], ['a', 'c', 'x', 'd']);
    expect(d.filter((x) => x.type === 'del').map((x) => x.text)).toEqual(['b']);
    expect(d.filter((x) => x.type === 'add').map((x) => x.text)).toEqual(['x']);
    expect(d.filter((x) => x.type === 'same').map((x) => x.text)).toEqual(['a', 'c', 'd']);
  });
  it('identiques → aucune différence', () => {
    expect(diffLines(['a'], ['a']).every((x) => x.type === 'same')).toBe(true);
  });
});
