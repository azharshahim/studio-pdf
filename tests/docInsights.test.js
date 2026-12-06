import { describe, expect, it } from 'vitest';
import { classifyDoc, extractKeyInfo, isValidIban, searchLines, summarizeExtractive } from '../src/docInsights.js';

const CONTRAT = `CONTRAT ÉTUDIANT 2023/2024
N° de client : 33965437   Le : 30/11/2023
Titulaire du contrat : Madame MBUMBA, née le 20/06/2003, 1 RUE VIRGIL, 93200 ST DENIS.
Validité du forfait : du 01/12/2023 au 30/11/2024. Mode de paiement : prélèvement SEPA.
Le signataire déclare l'exactitude des renseignements donnés ci-dessus et souscrit au contenu des conditions générales.
Contact : yeni@example.com ou 06 12 34 56 78. Titulaire du contrat à jour.`;

describe('infos clés', () => {
  it('dates, e-mail, téléphone, références', () => {
    const k = extractKeyInfo(CONTRAT);
    expect(k.dates).toEqual(expect.arrayContaining(['30/11/2023', '20/06/2003', '01/12/2023', '30/11/2024']));
    expect(k.emails).toEqual(['yeni@example.com']);
    expect(k.phones).toEqual(['06 12 34 56 78']);
    expect(k.refs.join(' ')).toMatch(/33965437/);
  });
  it('montants en €, Rs et $', () => {
    const k = extractKeyInfo('Total 1 250,00 € ; payé Rs 713.00 ; frais $12.50 ; 45 EUR');
    expect(k.amounts).toEqual(expect.arrayContaining(['1 250,00 €', 'Rs 713.00', '$12.50', '45 EUR']));
  });
  it('IBAN : seul un IBAN à clé valide est gardé', () => {
    expect(isValidIban('FR7630006000011234567890189')).toBe(true);
    expect(isValidIban('FR7630006000011234567890188')).toBe(false);
    const k = extractKeyInfo('IBAN FR76 3000 6000 0112 3456 7890 189 et FR76 3000 6000 0112 3456 7890 188');
    expect(k.ibans).toEqual(['FR76 3000 6000 0112 3456 7890 189']);
  });
  it('dates en toutes lettres', () => {
    expect(extractKeyInfo('Signé le 5 décembre 2024 à Paris').dates).toEqual(['5 décembre 2024']);
  });
  it('texte vide', () => {
    expect(extractKeyInfo('')).toEqual({ dates: [], amounts: [], ibans: [], emails: [], phones: [], urls: [], refs: [] });
  });
});

describe('type de document', () => {
  it('contrat, facture, ticket, autre', () => {
    expect(classifyDoc(CONTRAT)).toBe('contract');
    expect(classifyDoc('FACTURE n° 2024-17 Total TTC 120 € TVA 20 %')).toBe('invoice');
    expect(classifyDoc('MasterCard DEBIT APPROVED Sale Rs 713.00 BATCH NO 12')).toBe('receipt');
    expect(classifyDoc('Bonjour, voici une phrase quelconque.')).toBe('other');
  });
});

describe('résumé par extraits', () => {
  it('garde au plus n phrases recopiées du texte, dans l’ordre', () => {
    const s = summarizeExtractive(CONTRAT, 2);
    expect(s.length).toBeLessThanOrEqual(2);
    for (const x of s) expect(CONTRAT.replace(/\s+/g, ' ')).toContain(x);
  });
  it('texte vide ou trop court : liste vide', () => {
    expect(summarizeExtractive('')).toEqual([]);
    expect(summarizeExtractive('ok')).toEqual([]);
  });
});

describe('recherche', () => {
  const pages = [
    { n: 1, text: 'Total à payer : 120 €\nDate limite : 12/01/2025' },
    { n: 2, text: 'Conditions générales\nRésiliation sous 30 jours' },
  ];
  it('trouve sans tenir compte des accents ni de la casse', () => {
    const r = searchLines('RESILIATION', pages);
    expect(r[0]).toMatchObject({ page: 2 });
    expect(r[0].line).toMatch(/Résiliation/);
  });
  it('plusieurs mots : la ligne qui les contient tous passe en premier', () => {
    const r = searchLines('date limite', pages);
    expect(r[0]).toMatchObject({ page: 1 });
  });
  it('aucun résultat', () => {
    expect(searchLines('zzzz', pages)).toEqual([]);
    expect(searchLines('', pages)).toEqual([]);
  });
});
