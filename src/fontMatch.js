/**
 * Correspondance « nom de police du PDF » → police disponible dans l'appli.
 * Les polices de Word, d'Adobe ou du système ne peuvent pas être redistribuées :
 * on les remplace par des équivalents libres aux mêmes largeurs (Carlito pour
 * Calibri, Caladea pour Cambria…) ou de style très proche.
 */

/** Retire préfixe de sous-ensemble, styles et suffixes d'éditeur : « ABCDEF+Calibri-BoldItalic » → base « calibri ». */
export function parseFontName(name = '') {
  let n = String(name).replace(/^[A-Z]{6}\+/, '');
  const lower = n.toLowerCase();
  const bold = /bold|black|heavy|semibold|demi|extrabold|ultra|(^|[-_ ,])bd([-_ ,]|$)/.test(lower);
  const italic = /italic|oblique|(^|[-_ ,])(it|ital|obl)([-_ ,]|$)/.test(lower);
  // La famille est avant le premier « - » ou « , » ; on retire ensuite les suffixes de style ou d'éditeur collés au nom.
  n = lower.split(/[-,]/)[0].replace(/[^a-z0-9 ]+/g, '');
  const tail = /(bolditalic|boldoblique|semibold|extrabold|demibold|bold|black|heavy|italic|oblique|regular|medium|light|thin|mt|ps|std|pro|lt|ot|tt|nova)$/;
  for (let i = 0; i < 4 && tail.test(n) && n.replace(tail, '').length >= 3; i++) n = n.replace(tail, '');
  n = n.replace(/ +/g, '');
  return { base: n, bold, italic };
}

/**
 * [expression sur le nom compact, famille cible]. Les cibles sont des ids du
 * catalogue ou les polices PDF standard (Helvetica, Times, Courier).
 * L'ordre compte : les cas précis passent avant les cas généraux.
 */
const RULES = [
  // ── Polices Microsoft Office / Windows ──
  [/^arialblack/, 'Archivo Black'],
  [/^arialnarrow|^helveticanarrow|^arialcondensed|^helveticacondensed/, 'PT Sans Narrow'],
  [/^arial|^helvetica|^liberationsans|^nimbussans|^swiss|^univers|^frutiger$|^arimo/, 'Helvetica'],
  [/^timesnewroman|^times|^liberationserif|^nimbusroman|^tinos|^tms ?rmn|^dutch/, 'Times'],
  [/^couriernew|^courier|^liberationmono|^nimbusmono|^cousine|^ocr[ab]?/, 'Courier'],
  [/^calibri|^carlito|^candara/, 'Carlito'],
  [/^cambria|^caladea|^constantia/, 'Caladea'],
  [/^georgia/, 'Gelasio'],
  [/^verdana|^tahoma|^dejavusans(?!mono)|^bitstreamvera|^lucidagrande|^geneva/, 'DejaVu Sans'],
  [/^segoescript|^lucidahandwriting|^brushscript|^monotypecorsiva|^zapfchancery|^mistral|^kunstler|^edwardian|^vivaldi/, 'Dancing Script'],
  [/^segoeui|^segoe|^selawik|^lucidasans|^corbel|^aptos|^sfpro|^sanfrancisco|^systemui|^applesystem|^blinkmacsystemfont/, 'Open Sans'],
  [/^trebuchet|^helveticaneue/, 'Fira Sans'],
  [/^dejavusansmono|^dejavumono|^bitstreamveramono/, 'DejaVu Sans Mono'],
  [/^consolas|^lucidaconsole|^lucidasanstypewriter|^andalemono|^menlo|^monaco|^sfmono/, 'Inconsolata'],
  [/^comicsans|^comicneue|^chalkboard|^marker ?felt/, 'Comic Neue'],
  [/^centurygothic|^twcen|^avantgarde|^itcavantgarde/, 'Questrial'],
  [/^futura|^jost/, 'Jost'],
  [/^impact|^haettenschweiler|^compacta/, 'Anton'],
  [/^franklingothic|^librefranklin|^itcfranklin/, 'Libre Franklin'],
  [/^palatino|^bookantiqua|^pagella|^zapfcalligraphic/, 'Crimson Pro'],
  [/^bookman|^rockwell|^clarendon|^stencil$/, 'Arvo'],
  [/^centuryschoolbook|^century$|^newcenturyschlbk|^schoolbook/, 'Gelasio'],
  [/^baskerville|^calisto|^bellmt|^bell$/, 'Libre Baskerville'],
  [/^didot|^bodoni|^modern ?no/, 'Playfair Display'],
  [/^copperplate|^trajan|^engraversmt/, 'Cinzel'],
  [/^gillsans|^gill$/, 'Cabin'],
  [/^optima|^lucidabright|^lucidacalligraphy/, 'Lato'],
  [/^avenir|^nunito/, 'Nunito Sans'],
  [/^bernard|^goudy|^perpetua|^sabon|^caslon|^bembo/, 'Libre Caslon Text'],
  [/^wingdings|^webdings|^symbol|^zapfdingbats/, 'Noto Sans'],
  // ── Polices Adobe (les familles « Source » d'Adobe sont libres) ──
  [/^adobegaramond|^garamond|^agaramond|^garamondpremier|^itcgaramond/, 'EB Garamond'],
  [/^minion|^adobecaslon|^kepler|^utopia/, 'Source Serif 4'],
  [/^myriad|^adobeclean|^adobehebrew|^adobearabic|^adobethai|^adobedevanagari|^acumin|^sourcesans/, 'Source Sans 3'],
  [/^sourceserif|^adobesong|^adobefangsong|^adobeheiti|^adobekaiti|^adobemyungjo/, 'Source Serif 4'],
  [/^sourcecode|^adobemono/, 'Source Code Pro'],
  [/^lucida/, 'Open Sans'],
  [/^trebuc/, 'Fira Sans'],
  [/^tw ?cen/, 'Questrial'],
  [/^myriad/, 'Source Sans 3'],
  [/^cooper|^broadway|^algerian|^bauhaus/, 'Abril Fatface'],
  [/^rage|^freestyle|^script|^lucidacal/, 'Great Vibes'],
];

/** Mots-clés de dernier recours. */
function guessByKeywords(base, fallback) {
  if (/mono|courier|typewriter|code|consol|fixed/.test(base)) return 'Courier';
  if (/script|hand|brush|callig|cursive|written/.test(base)) return 'Dancing Script';
  if (/narrow|condensed/.test(base)) return 'PT Sans Narrow';
  if (/sans|gothic|grotesk|grotesque|helv|arial/.test(base)) return 'Helvetica';
  if (/serif|roman|times|garamond|antiqua|text|book|mincho|song/.test(base)) return 'Times';
  if (fallback === 'Courier' || fallback === 'Times' || fallback === 'Helvetica') return fallback;
  return 'Helvetica';
}

/**
 * @param {string} name nom de la police dans le PDF
 * @param {(base:string)=>string|null} matchCatalog correspondance directe avec le catalogue
 * @param {string} [fallback] 'Helvetica' | 'Times' | 'Courier' selon les indications du PDF
 * @returns {{family:string, bold:boolean, italic:boolean, how:string}}
 */
export function resolveFontFamily(name, matchCatalog, fallback = 'Helvetica') {
  const { base, bold, italic } = parseFontName(name);
  const direct = matchCatalog?.(name);
  if (direct) return { family: direct, bold, italic, how: 'catalog' };
  for (const [re, family] of RULES) if (re.test(base)) return { family, bold, italic, how: 'alias' };
  // Le nom complet peut en dire plus que la famille seule (« DejaVu-Sans-Mono » → base « dejavu »).
  const full = String(name).replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  for (const [re, family] of RULES) if (re.test(full)) return { family, bold, italic, how: 'alias' };
  return { family: guessByKeywords(base, fallback), bold, italic, how: 'guess' };
}

export const FONT_RULES = RULES;
