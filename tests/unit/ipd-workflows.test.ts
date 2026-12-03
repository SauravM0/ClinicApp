import { describe, expect, it } from 'vitest';
import { parseRupeesToPaise, canSettleClaim } from '../../src/apps/web/shared/ipd-workflows';

describe('IPD workflow helpers', () => {
  it('parses rupee input to integer paise without floating point drift', () => {
    expect(parseRupeesToPaise('125.50')).toBe(12550);
    expect(parseRupeesToPaise('0.01')).toBe(1);
  });

  it('rejects malformed or over-precision money input', () => {
    expect(() => parseRupeesToPaise('1.001')).toThrow('Enter an amount with at most two decimal places.');
    expect(() => parseRupeesToPaise('-2')).toThrow('Enter a valid non-negative amount.');
  });

  it('only permits settlement after an approval decision', () => {
    expect(canSettleClaim('APPROVED')).toBe(true);
    expect(canSettleClaim('PARTIAL')).toBe(true);
    expect(canSettleClaim('QUERY')).toBe(false);
    expect(canSettleClaim('SETTLED')).toBe(false);
  });
});
