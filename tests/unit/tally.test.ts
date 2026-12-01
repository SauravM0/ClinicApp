import { describe, expect, it } from 'vitest';
import { buildTallyXml } from '../../src/apps/api/tally';

const sample = {
  branchCode: 'A1',
  date: '2026-11-29',
  sales: [
    { rateBps: 0, subtotalPaise: 50000, taxPaise: 0 },
    { rateBps: 500, subtotalPaise: 20000, taxPaise: 1000 },
  ],
  payments: [
    { method: 'CASH', totalPaise: 21000 },
    { method: 'UPI', totalPaise: 50000 },
  ],
};

describe('TallyPrime consolidated OPD export', () => {
  it('emits a balanced daily Sales voucher with split CGST/SGST', () => {
    const xml = buildTallyXml(sample);
    expect(xml).toContain('<ENVELOPE>');
    expect(xml).toContain('VCHTYPE="Sales"');
    expect(xml).toContain('Consolidated OPD sales A1 2026-11-29');
    expect(xml).toContain('<LEDGERNAME>Exempt Sales</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>Taxable Sales @ 5.00%</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>CGST Output</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>SGST Output</LEDGERNAME>');
    expect(xml).toContain('<AMOUNT>-210.00</AMOUNT>');
    expect(xml).toContain('<AMOUNT>-500.00</AMOUNT>');
    const amounts = [...xml.matchAll(/<AMOUNT>(-?\d+\.\d{2})<\/AMOUNT>/g)].map(match => Number(match[1]));
    expect(amounts.reduce((sum, value) => sum + value, 0)).toBeCloseTo(0, 2);
  });
  it('escapes XML-sensitive text in narration', () => {
    expect(buildTallyXml({ ...sample, branchCode: 'A1 & <B>' })).toContain('A1 &amp; &lt;B&gt;');
  });
  it('emits no voucher when there are no finalized sales', () => {
    const xml = buildTallyXml({ ...sample, sales: [], payments: [] });
    expect(xml).not.toContain('<VOUCHER');
    expect(xml).toContain('<REQUESTDATA></REQUESTDATA>');
  });
});
