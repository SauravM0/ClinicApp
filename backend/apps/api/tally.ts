import { taxSplit } from '../../packages/contracts/billing';

export interface TallySalesLine { rateBps: number; subtotalPaise: number; taxPaise: number }
export interface TallyPayment { method: string; totalPaise: number }
export interface TallyReceipt { invoiceNo: string; method: string; totalPaise: number }

export interface TallyIpdSale {
  invoiceNo: string;
  partyLedgerName: string;
  date?: string;
  tpaReceivablePaise?: number;
  patientSelfPayPaise?: number;
  advanceAppliedPaise?: number;
  payments?: TallyPayment[];
  lines: TallySalesLine[];
  narration?: string;
}

export interface TallyTpaSettlement {
  invoiceNo: string;
  partyLedgerName: string;
  bankLedgerName?: string;
  date?: string;
  netSettledPaise: number;
  tds194jPaise?: number;
  disallowedPaise?: number;
  utrNo?: string;
  narration?: string;
}

export interface TallyIpdAdvance {
  advanceId?: string;
  patientName?: string;
  method: string;
  amountPaise: number;
  date?: string;
  narration?: string;
}

export interface TallyDoctorTdsJournal {
  doctorName: string;
  baseFeePaise: number;
  tdsRateBps?: number;
  tdsPaise?: number;
  date?: string;
  invoiceNo?: string;
  narration?: string;
}

export interface TallyInput {
  branchCode: string;
  date: string;
  sales: TallySalesLine[];
  payments: TallyPayment[];
  receipts?: TallyReceipt[];
  ipdSales?: TallyIpdSale[];
  tpaSettlements?: TallyTpaSettlement[];
  advances?: TallyIpdAdvance[];
  tdsJournals?: TallyDoctorTdsJournal[];
}

const rupees = (paise: number) => (paise / 100).toFixed(2);
const xml = (value: string) => value.replace(/[&<>"']/g, ch => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' } as Record<string, string>
)[ch] ?? ch);
const methodLedger = (method: string) => (
  method === 'CASH' ? 'Cash'
    : method === 'UPI' ? 'UPI'
      : method === 'CARD' ? 'Card'
        : method === 'ADVANCE' ? 'Advance from Patients (IPD)'
          : method
);
const tallyDate = (isoDate: string) => isoDate.replaceAll('-', '');

function entry(
  ledger: string,
  paise: number,
  debit: boolean,
  billRef?: { name: string; type: 'New Ref' | 'Agst Ref' },
): string {
  const signed = `${debit ? '-' : ''}${rupees(paise)}`;
  const billXml = billRef
    ? `<BILLALLOCATIONS.LIST><NAME>${xml(billRef.name)}</NAME><BILLTYPE>${billRef.type}</BILLTYPE><AMOUNT>${signed}</AMOUNT></BILLALLOCATIONS.LIST>`
    : '';
  return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(ledger)}</LEDGERNAME>`
    + `<ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`
    + `<AMOUNT>${signed}</AMOUNT>${billXml}</ALLLEDGERENTRIES.LIST>`;
}

function buildSalesCredits(
  lines: TallySalesLine[],
  exemptLedger: string,
  taxablePrefix: string,
): { total: number; credits: string[] } {
  const byRate = new Map<number, { subtotal: number; tax: number }>();
  for (const line of lines) {
    const bucket = byRate.get(line.rateBps) ?? { subtotal: 0, tax: 0 };
    bucket.subtotal += line.subtotalPaise;
    bucket.tax += line.taxPaise;
    byRate.set(line.rateBps, bucket);
  }
  const subtotal = [...byRate.values()].reduce((n, b) => n + b.subtotal, 0);
  const tax = [...byRate.values()].reduce((n, b) => n + b.tax, 0);
  const total = subtotal + tax;
  const credits: string[] = [];
  const exempt = byRate.get(0)?.subtotal ?? 0;
  if (exempt > 0) credits.push(entry(exemptLedger, exempt, false));
  for (const [rateBps, bucket] of [...byRate.entries()].sort((a, b) => a[0] - b[0])) {
    if (rateBps === 0) continue;
    credits.push(entry(`${taxablePrefix} @ ${(rateBps / 100).toFixed(2)}%`, bucket.subtotal, false));
    const { cgst, sgst } = taxSplit(bucket.tax);
    if (cgst > 0) credits.push(entry('CGST Output', cgst, false));
    if (sgst > 0) credits.push(entry('SGST Output', sgst, false));
  }
  return { total, credits };
}

function buildOpdSalesVoucher(input: TallyInput): string {
  const { total, credits } = buildSalesCredits(input.sales, 'Exempt Sales', 'Taxable Sales');
  if (total <= 0) return '';
  const paid = Math.min(total, input.payments.reduce((n, p) => n + p.totalPaise, 0));
  const outstanding = total - paid;
  const debits: string[] = [];
  for (const payment of input.payments) {
    if (payment.totalPaise > 0) debits.push(entry(methodLedger(payment.method), payment.totalPaise, true));
  }
  if (outstanding > 0) debits.push(entry('Sundry Debtors', outstanding, true));
  return `<VOUCHER VCHTYPE="Sales" ACTION="Create" OBJVIEW="Invoice Voucher View">`
    + `<DATE>${tallyDate(input.date)}</DATE>`
    + `<NARRATION>${xml(`Consolidated OPD sales ${input.branchCode} ${input.date}`)}</NARRATION>`
    + `<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>`
    + debits.join('') + credits.join('')
    + `</VOUCHER>`;
}

function buildIpdSaleVoucher(defaultDate: string, sale: TallyIpdSale): string {
  const { total, credits } = buildSalesCredits(sale.lines, 'IPD Exempt Sales', 'IPD Taxable Sales');
  if (total <= 0) return '';
  const tpaReceivable = sale.tpaReceivablePaise ?? 0;
  const advanceApplied = sale.advanceAppliedPaise ?? 0;
  const payments = (sale.payments ?? []).filter(p => p.totalPaise > 0);
  const paymentTotal = payments.reduce((n, p) => n + p.totalPaise, 0);
  const selfPay = sale.patientSelfPayPaise ?? Math.max(0, total - tpaReceivable - advanceApplied - paymentTotal);
  if (tpaReceivable + advanceApplied + paymentTotal + selfPay !== total) {
    throw new Error(`IPD Sales voucher ${sale.invoiceNo} debits must equal credits (${total})`);
  }

  const debits: string[] = [];
  if (tpaReceivable > 0) {
    debits.push(entry(sale.partyLedgerName, tpaReceivable, true, { name: sale.invoiceNo, type: 'New Ref' }));
  }
  if (advanceApplied > 0) {
    debits.push(entry('Advance from Patients (IPD)', advanceApplied, true));
  }
  for (const payment of payments) {
    debits.push(entry(methodLedger(payment.method), payment.totalPaise, true));
  }
  if (selfPay > 0) {
    debits.push(entry('Sundry Debtors', selfPay, true, { name: sale.invoiceNo, type: 'New Ref' }));
  }

  return `<VOUCHER VCHTYPE="Sales" ACTION="Create" OBJVIEW="Invoice Voucher View">`
    + `<DATE>${tallyDate(sale.date ?? defaultDate)}</DATE>`
    + `<VOUCHERNUMBER>${xml(sale.invoiceNo)}</VOUCHERNUMBER>`
    + `<PARTYLEDGERNAME>${xml(sale.partyLedgerName)}</PARTYLEDGERNAME>`
    + `<NARRATION>${xml(sale.narration ?? `IPD bill ${sale.invoiceNo}`)}</NARRATION>`
    + `<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>`
    + debits.join('') + credits.join('')
    + `</VOUCHER>`;
}

function buildTpaSettlementVoucher(defaultDate: string, s: TallyTpaSettlement): string {
  const tds = s.tds194jPaise ?? 0;
  const disallowed = s.disallowedPaise ?? 0;
  const grossSettled = s.netSettledPaise + tds + disallowed;
  if (grossSettled <= 0) return '';
  const debits: string[] = [];
  if (s.netSettledPaise > 0) debits.push(entry(s.bankLedgerName ?? 'Bank', s.netSettledPaise, true));
  if (tds > 0) debits.push(entry('TDS Receivable Sec 194J', tds, true));
  if (disallowed > 0) debits.push(entry('TPA Disallowances', disallowed, true));
  const narration = s.narration ?? `TPA settlement against ${s.invoiceNo}${s.utrNo ? ` UTR ${s.utrNo}` : ''}`;

  return `<VOUCHER VCHTYPE="Receipt" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${tallyDate(s.date ?? defaultDate)}</DATE>`
    + `<PARTYLEDGERNAME>${xml(s.partyLedgerName)}</PARTYLEDGERNAME>`
    + `<NARRATION>${xml(narration)}</NARRATION>`
    + `<VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>`
    + debits.join('')
    + entry(s.partyLedgerName, grossSettled, false, { name: s.invoiceNo, type: 'Agst Ref' })
    + `</VOUCHER>`;
}

function buildAdvanceVoucher(defaultDate: string, adv: TallyIpdAdvance): string {
  if (adv.amountPaise <= 0) return '';
  const narration = adv.narration ?? `IPD advance deposit${adv.patientName ? ` - ${adv.patientName}` : ''}${adv.advanceId ? ` (${adv.advanceId})` : ''}`;
  return `<VOUCHER VCHTYPE="Receipt" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${tallyDate(adv.date ?? defaultDate)}</DATE>`
    + `<NARRATION>${xml(narration)}</NARRATION>`
    + `<VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>`
    + entry(methodLedger(adv.method), adv.amountPaise, true)
    + entry('Advance from Patients (IPD)', adv.amountPaise, false)
    + `</VOUCHER>`;
}

function buildTdsJournalVoucher(defaultDate: string, j: TallyDoctorTdsJournal): string {
  if (j.baseFeePaise <= 0) return '';
  const rateBps = j.tdsRateBps ?? 1000;
  const tdsPaise = j.tdsPaise ?? Math.round((j.baseFeePaise * rateBps) / 10_000);
  if (tdsPaise < 0 || tdsPaise > j.baseFeePaise) {
    throw new Error('TDS amount must be between 0 and doctor base fee');
  }
  const netPayable = j.baseFeePaise - tdsPaise;
  const cleanDoctor = j.doctorName.replace(/^Dr\.?\s+/i, '').trim();
  const doctorLedger = `Dr. ${cleanDoctor} Payable`;
  const credits: string[] = [];
  if (tdsPaise > 0) credits.push(entry('TDS Payable - Sec 194J', tdsPaise, false));
  if (netPayable > 0) credits.push(entry(doctorLedger, netPayable, false));
  const narration = j.narration ?? `Doctor Sec 194J TDS payout for Dr. ${cleanDoctor}${j.invoiceNo ? ` (${j.invoiceNo})` : ''}`;

  return `<VOUCHER VCHTYPE="Journal" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${tallyDate(j.date ?? defaultDate)}</DATE>`
    + `<NARRATION>${xml(narration)}</NARRATION>`
    + `<VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>`
    + entry('Doctor Consultation Share Expense', j.baseFeePaise, true)
    + credits.join('')
    + `</VOUCHER>`;
}

// Consolidated OPD Sales voucher + optional OPD Receipts, IPD/TPA Sales, TPA Settlements,
// IPD Advances, and Doctor Sec 194J TDS Journals (strictly balanced to 0.00).
export function buildTallyXml(input: TallyInput): string {
  const opdSalesXml = buildOpdSalesVoucher(input);
  const receiptsXml = (input.receipts ?? []).filter(r => r.totalPaise > 0).map(r =>
    `<VOUCHER VCHTYPE="Receipt" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${tallyDate(input.date)}</DATE>`
    + `<NARRATION>${xml(`Receipt against ${r.invoiceNo}`)}</NARRATION>`
    + `<VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>`
    + entry(methodLedger(r.method), r.totalPaise, true)
    + entry('Sundry Debtors', r.totalPaise, false)
    + `</VOUCHER>`).join('');
  const ipdSalesXml = (input.ipdSales ?? []).map(s => buildIpdSaleVoucher(input.date, s)).join('');
  const settlementsXml = (input.tpaSettlements ?? []).map(s => buildTpaSettlementVoucher(input.date, s)).join('');
  const advancesXml = (input.advances ?? []).map(a => buildAdvanceVoucher(input.date, a)).join('');
  const tdsXml = (input.tdsJournals ?? []).map(j => buildTdsJournalVoucher(input.date, j)).join('');

  return envelope(opdSalesXml + receiptsXml + ipdSalesXml + settlementsXml + advancesXml + tdsXml);
}

function envelope(vouchers: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>`
    + `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
    + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC>`
    + `<REQUESTDATA>${vouchers}</REQUESTDATA>`
    + `</IMPORTDATA></BODY></ENVELOPE>`;
}
