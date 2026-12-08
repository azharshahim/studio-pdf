import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: '' }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({}), OPS: {} }));
const { buildLines, migrateEditLineIds } = await import('../src/pdfEngine.js');

const item = (str, x, y, width = 100) => ({
  str,
  transform: [12, 0, 0, 12, x, y],
  width,
  height: 12,
  fontName: 'g_f1',
  hasEOL: true,
});

const base = [item('Premier paragraphe', 50, 700), item('Deuxième ligne', 50, 685), item('Troisième ligne', 50, 670)];

describe('identifiants de ligne stables (risque 7)', () => {
  it('ajouter une ligne avant les autres ne décale pas leurs identifiants', () => {
    const before = buildLines(base, {}, 1);
    const after = buildLines([item('Titre ajouté', 50, 740), ...base], {}, 1);
    for (const l of before) {
      const same = after.find((x) => x.text === l.text);
      expect(same.id, `identifiant de « ${l.text} »`).toBe(l.id);
    }
  });

  it('les identifiants sont uniques, même pour deux lignes identiques', () => {
    const lines = buildLines([item('Total', 50, 700), item('Total', 50, 700), item('Total', 50, 600)], {}, 2);
    const ids = lines.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('l’ancien identifiant (rang) reste disponible pour les sessions enregistrées', () => {
    const lines = buildLines(base, {}, 1);
    expect(lines.map((l) => l.legacyId)).toEqual(['p1-l0', 'p1-l1', 'p1-l2']);
  });

  it('migre les identifiants d’une session enregistrée vers les nouveaux', () => {
    const lines = buildLines(base, {}, 1);
    const edits = [
      { id: 'e1', page: 1, kind: 'edit', lineId: 'p1-l1', lineIds: ['p1-l1', 'p1-l2'] },
      { id: 'e2', page: 2, kind: 'edit', lineId: 'p2-l0' },
      { id: 'e3', page: 1, kind: 'add', lineId: null },
    ];
    const n = migrateEditLineIds(edits, 1, lines);
    expect(n).toBe(1);
    expect(edits[0].lineId).toBe(lines[1].id);
    expect(edits[0].lineIds).toEqual([lines[1].id, lines[2].id]);
    expect(edits[1].lineId).toBe('p2-l0'); // autre page : inchangé
    // Idempotent : rejouer ne change plus rien.
    expect(migrateEditLineIds(edits, 1, lines)).toBe(0);
  });
});
