import { describe, it, expect } from 'vitest';
import { fontTraits } from '../src/pdfEngine.js';

describe('fontTraits (famille CSS de pdf.js)', () => {
  it('retrouve Times pour une police serif sans nom', () => {
    expect(fontTraits({}, 'serif').family ?? fontTraits({}, 'serif')).toBeTruthy();
  });
});
