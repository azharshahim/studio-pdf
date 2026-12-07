import { describe, expect, it } from 'vitest';
import { FONT_RULES, parseFontName, resolveFontFamily } from '../src/fontMatch.js';
import { CATALOG, matchCatalogByName } from '../src/fonts.js';

const r = (n, fb) => resolveFontFamily(n, matchCatalogByName, fb);

describe('correspondance des polices du PDF', () => {
  it('lit le style dans le nom et retire le préfixe de sous-ensemble', () => {
    expect(parseFontName('ABCDEF+Calibri-BoldItalic')).toEqual({ base: 'calibri', bold: true, italic: true });
    expect(parseFontName('TimesNewRomanPS-BoldMT')).toMatchObject({ base: 'timesnewroman', bold: true });
    expect(parseFontName('Arial,Italic')).toMatchObject({ base: 'arial', italic: true });
  });

  it('remplace les polices Word par leurs équivalents libres', () => {
    expect(r('ABCDEF+Calibri-Bold').family).toBe('Carlito');
    expect(r('Cambria').family).toBe('Caladea');
    expect(r('Georgia-Italic').family).toBe('Gelasio');
    expect(r('Verdana').family).toBe('DejaVu Sans');
    expect(r('ComicSansMS').family).toBe('Comic Neue');
    expect(r('Consolas').family).toBe('Inconsolata');
    expect(r('Impact').family).toBe('Anton');
  });

  it('garde les polices PDF standard pour Arial, Times et Courier', () => {
    expect(r('ArialMT').family).toBe('Helvetica');
    expect(r('Helvetica-Bold').family).toBe('Helvetica');
    expect(r('TimesNewRomanPSMT').family).toBe('Times');
    expect(r('CourierNewPSMT').family).toBe('Courier');
  });

  it('remplace les polices Adobe par les familles libres d’Adobe ou proches', () => {
    expect(r('MyriadPro-Regular').family).toBe('Source Sans 3');
    expect(r('MinionPro-Bold').family).toBe('Source Serif 4');
    expect(r('AdobeGaramondPro-Regular').family).toBe('EB Garamond');
  });

  it('reconnaît directement les polices libres du catalogue', () => {
    expect(r('ABCDEF+Roboto-Bold').family).toBe('Roboto');
    expect(r('OpenSans-Light').family).toBe('Open Sans');
  });

  it('devine par mots-clés puis par indication du PDF quand le nom est inconnu', () => {
    expect(r('XyzMonoCode').family).toBe('Courier');
    expect(r('FooSerifDisplay').family).toBe('Times');
    expect(r('g_d0_f1', 'Times').family).toBe('Times');
    expect(r('g_d0_f1').family).toBe('Helvetica');
  });

  it('toutes les cibles existent : catalogue ou polices PDF standard', () => {
    const ids = new Set([...CATALOG.map((c) => c.id), 'Helvetica', 'Times', 'Courier']);
    for (const [, target] of FONT_RULES) expect(ids.has(target), target).toBe(true);
  });
});

describe('DejaVu Sans Mono (bulletins de paie)', () => {
  it('reste en chasse fixe, pas en DejaVu Sans', () => {
    expect(r('IKCJUC+DejaVu-Sans-Mono').family).toBe('DejaVu Sans Mono');
    expect(r('DejaVu-Sans').family).toBe('DejaVu Sans');
  });
});
