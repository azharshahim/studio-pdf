import { describe, it, expect } from 'vitest';
import { pageToTable, tablesToCsv, tablesToXlsx, parseNumber, colName } from '../src/tableExtract.js';

const it_ = (str, x, y, width = str.length * 5) => ({ str, x, y, width, height: 10 });

// Facture : titre, puis tableau à 3 colonnes (montants alignés à droite).
const items = [
  it_('FACTURE 2026', 50, 700),
  it_('Désignation', 50, 650), it_('Qté', 250, 650), it_('Prix', 350, 650),
  it_('Clavier', 50, 630), it_('2', 258, 630, 5), it_('45,90', 345, 630),
  it_('Souris sans fil', 50, 610), it_('10', 253, 610, 10), it_('1 234,50', 330, 610, 40),
  it_('Merci de votre confiance', 50, 560),
];

describe('détection de tableau', () => {
  const rows = pageToTable(items);
  it('garde le titre seul puis aligne les colonnes', () => {
    expect(rows[0]).toEqual(['FACTURE 2026']);
    expect(rows[1]).toEqual(['Désignation', 'Qté', 'Prix']);
    expect(rows[2]).toEqual(['Clavier', '2', '45,90']);
    expect(rows[3]).toEqual(['Souris sans fil', '10', '1 234,50']);
    expect(rows[4]).toEqual(['Merci de votre confiance']);
  });
  it('mots d’une même cellule fusionnés', () => {
    const r = pageToTable([it_('Souris', 50, 100), it_('sans', 83, 100, 20), it_('fil', 106, 100, 15), it_('9', 300, 100)]);
    expect(r[0]).toEqual(['Souris sans fil', '9']);
  });
});

describe('CSV et XLSX', () => {
  it('CSV avec BOM, « ; » et guillemets', () => {
    const csv = tablesToCsv([[['a;b', 'c"d', 'e']]]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('"a;b";"c""d";e');
  });
  it('nombres français reconnus, codes à zéro initial gardés en texte', () => {
    expect(parseNumber('1 234,50')).toBe(1234.5);
    expect(parseNumber('-12.5')).toBe(-12.5);
    expect(parseNumber('0612345678')).toBeNull();
    expect(parseNumber('12 €')).toBeNull();
  });
  it('xlsx : archive valide, nombres numériques, texte échappé', async () => {
    const bytes = tablesToXlsx([[['Total & co', '1 234,50']], [], [['x']]]);
    const s = Buffer.from(bytes).toString('utf8');
    expect(s).toContain('xl/worksheets/sheet1.xml');
    expect(s).toContain('xl/worksheets/sheet2.xml'); // la page vide est ignorée : 2 feuilles
    expect(s).not.toContain('sheet3.xml');
    expect(s).toContain('Total &amp; co');
    expect(s).toContain('<v>1234.5</v>');
    const { execFileSync } = await import('node:child_process');
    const fs = await import('node:fs');
    const f = `/tmp/t-${Date.now()}.xlsx`;
    fs.writeFileSync(f, bytes);
    try {
      expect(execFileSync('unzip', ['-t', f]).toString()).toContain('No errors');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    } finally {
      fs.unlinkSync(f);
    }
  });
  it('noms de colonnes', () => {
    expect([0, 25, 26, 27].map(colName)).toEqual(['A', 'Z', 'AA', 'AB']);
  });
});
