import { describe, expect, it } from 'vitest';
import { buildTallyXml } from '../../apps/api/tally';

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
  it('emits balanced IPD, TPA settlement, advance and Sec 194J journal vouchers', () => {
    const xml=buildTallyXml({branchCode:'A1',date:'2026-11-29',sales:[],payments:[],
      ipdSales:[{invoiceNo:'IPD-A1-1',partyLedgerName:'Synthetic TPA Receivable',tpaReceivablePaise:4000,
        advanceAppliedPaise:1000,payments:[{method:'CASH',totalPaise:2000}],patientSelfPayPaise:3000,
        lines:[{rateBps:0,subtotalPaise:10000,taxPaise:0}]}],
      tpaSettlements:[{invoiceNo:'IPD-A1-1',partyLedgerName:'Synthetic TPA',netSettledPaise:3500,tds194jPaise:500,utrNo:'SYN-UTR'}],
      advances:[{advanceId:'ADV-1',method:'UPI',amountPaise:1000}],
      tdsJournals:[{doctorName:'Dr Synthetic',baseFeePaise:5000,tdsRateBps:1000,tdsPaise:500}],
    });
    expect(xml).toContain('VCHTYPE="Sales"');
    expect(xml).toContain('TPA settlement against IPD-A1-1 UTR SYN-UTR');
    expect(xml).toContain('Advance from Patients (IPD)');
    expect(xml).toContain('TDS Payable - Sec 194J');
    const ledgerXml=xml.replace(/<BILLALLOCATIONS\.LIST>[\s\S]*?<\/BILLALLOCATIONS\.LIST>/g,'');
    const amounts=[...ledgerXml.matchAll(/<AMOUNT>(-?\d+\.\d{2})<\/AMOUNT>/g)].map(m=>Number(m[1]));
    expect(amounts.reduce((sum,value)=>sum+value,0)).toBeCloseTo(0,2);
  });
});
