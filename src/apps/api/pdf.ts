import { chromium } from 'playwright';
import { taxSplit } from '../../packages/contracts/billing';

const CHROME = process.env.CHROME_PATH ?? process.env.BROWSER_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, ch => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>
)[ch] ?? ch);

export interface PrescriptionData {
  clinic: { clinic: string; branch: string };
  patient: { name: string; uhid: string; gender: string | null; dob: string | null };
  doctor: { name: string; reg_no: string | null };
  version: number;
  signed: boolean;
  draft: boolean;
  signed_at: string | null;
  content_hash: string;
  content: Record<string, unknown>;
  addenda: { content: Record<string, unknown>; created_at: string }[];
}

function list(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function text(value: unknown): string { return typeof value === 'string' ? value : ''; }

function section(title: string, body: string): string {
  return body ? `<section><h2>${escapeHtml(title)}</h2>${body}</section>` : '';
}

export function prescriptionHtml(data: PrescriptionData): string {
  const c = data.content;
  const complaints = list(c.complaints).map(x => {
    const item = x as Record<string, unknown>;
    return `<li>${escapeHtml(text(item.text))}${text(item.duration_text) ? ` <span class="muted">(${escapeHtml(text(item.duration_text))})</span>` : ''}</li>`;
  }).join('');
  const observations = list(c.observations).map(x => {
    const item = x as Record<string, unknown>;
    const unit = text(item.unit) ? ` ${escapeHtml(text(item.unit))}` : '';
    return `<li>${escapeHtml(text(item.value))}${unit}${text(item.code) ? ` <span class="muted">[${escapeHtml(text(item.code))}]</span>` : ''}</li>`;
  }).join('');
  const allergies = c.allergy_status === 'NONE_REPORTED'
    ? '<p>None reported.</p>'
    : list(c.allergies).map(x => {
      const item = x as Record<string, unknown>;
      const extra = [text(item.reaction), text(item.severity)].filter(Boolean).map(escapeHtml).join(' · ');
      return `<li>${escapeHtml(text(item.substance))}${extra ? ` <span class="muted">(${extra})</span>` : ''}</li>`;
    }).join('');
  const allergyBlock = `<p class="badge">${escapeHtml(text(c.allergy_status) || 'UNKNOWN')}</p>${allergies ? `<ul>${allergies}</ul>` : ''}`;
  const diagnoses = list(c.diagnoses).map(x => {
    const item = x as Record<string, unknown>;
    return `<li><span class="badge">${escapeHtml(text(item.code))}</span> ${escapeHtml(text(item.display))}${text(item.certainty) ? ` <span class="muted">(${escapeHtml(text(item.certainty))})</span>` : ''}</li>`;
  }).join('');
  const medications = list(c.medications).map((x, i) => {
    const item = x as Record<string, unknown>;
    return `<tr><td>${i + 1}</td><td><strong>${escapeHtml(text(item.display_name))}</strong>${text(item.instructions) ? `<br/><span class="muted">${escapeHtml(text(item.instructions))}</span>` : ''}</td>`
      + `<td>${escapeHtml(text(item.dose))}</td><td>${escapeHtml(text(item.route))}</td><td>${escapeHtml(text(item.frequency))}</td><td>${escapeHtml(text(item.duration))}</td></tr>`;
  }).join('');
  const followUp = c.follow_up as Record<string, unknown> | undefined;
  const followUpBody = followUp
    ? `<p>${text(followUp.date) ? `Review on <strong>${escapeHtml(text(followUp.date))}</strong>. ` : ''}${escapeHtml(text(followUp.instructions))}</p>`
    : '';
  const addenda = data.addenda.map(a => `<li>${escapeHtml(text(a.content.note))}<br/><span class="muted">${escapeHtml(a.created_at)}</span></li>`).join('');
  const draftBanner = data.draft
    ? '<div class="draft">DRAFT — NOT VALID FOR DISPENSING</div>'
    : '';

  return `<!doctype html><html lang="${escapeHtml(text(c.language) || 'en')}"><head><meta charset="utf-8"/>
<style>
  body{font-family:"Noto Sans Devanagari","Nirmala UI","Segoe UI",sans-serif;color:#1b2733;margin:24px;font-size:13px;line-height:1.5}
  header{border-bottom:2px solid #0f766e;padding-bottom:12px;margin-bottom:16px;display:flex;justify-content:space-between}
  h1{font-size:18px;margin:0;color:#0f766e} h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#475569;margin:16px 0 6px}
  .muted{color:#64748b;font-weight:400} .badge{display:inline-block;background:#e2e8f0;border-radius:6px;padding:2px 8px;font-weight:600}
  table{width:100%;border-collapse:collapse;margin-top:6px} th,td{border-bottom:1px solid #e2e8f0;padding:6px;text-align:left;vertical-align:top}
  th{background:#f1f5f9;font-size:11px;text-transform:uppercase} footer{margin-top:24px;border-top:1px solid #e2e8f0;padding-top:8px;font-size:11px;color:#64748b}
  .hash{font-family:monospace;word-break:break-all}
  .draft{border:2px solid #b91c1c;color:#b91c1c;font-weight:700;text-align:center;padding:8px;margin-bottom:12px;letter-spacing:.12em}
</style></head><body>
${draftBanner}
<header><div><h1>${escapeHtml(data.clinic.clinic)}</h1><div class="muted">${escapeHtml(data.clinic.branch)}</div></div>
<div style="text-align:right"><strong>Prescription</strong><div class="muted">Version ${data.version} · ${data.signed ? 'SIGNED' : 'DRAFT'}</div></div></header>
<p><strong>${escapeHtml(data.patient.name)}</strong> · ${escapeHtml(data.patient.uhid)}
${data.patient.gender ? ` · ${escapeHtml(data.patient.gender)}` : ''}${data.patient.dob ? ` · DOB ${escapeHtml(data.patient.dob)}` : ''}</p>
<p class="muted">Prescribed by ${escapeHtml(data.doctor.name)}${data.doctor.reg_no ? ` · Reg. No. ${escapeHtml(data.doctor.reg_no)}` : ''}</p>
${section('Complaints', complaints ? `<ul>${complaints}</ul>` : '')}
${section('Observations', observations ? `<ul>${observations}</ul>` : '')}
${section('Allergy status', allergyBlock)}
${section('Diagnoses (ICD-10)', diagnoses ? `<ul>${diagnoses}</ul>` : '')}
${section('Assessment', text(c.assessment) ? `<p>${escapeHtml(text(c.assessment))}</p>` : '')}
${section('Medications', medications ? `<table><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Route</th><th>Frequency</th><th>Duration</th></tr></thead><tbody>${medications}</tbody></table>` : '')}
${section('Follow-up', followUpBody)}
${section('Addenda', addenda ? `<ul>${addenda}</ul>` : '')}
<footer>${data.signed && data.signed_at ? `Signed ${escapeHtml(data.signed_at)}. ` : ''}Content hash <span class="hash">${escapeHtml(data.content_hash)}</span><br/>
Synthetic local prototype · ABHA verification and ABDM exchange are not connected.</footer>
</body></html>`;
}

export async function renderPdf(html: string): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, timeout: 30_000 });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 15_000 });
    return await page.pdf({ format: 'A4', printBackground: true });
  } finally {
    await browser.close();
  }
}

export function renderPrescriptionPdf(data: PrescriptionData): Promise<Buffer> {
  return renderPdf(prescriptionHtml(data));
}

export interface LabReportData {
  clinic: { clinic: string; branch: string };
  patient: { name: string; uhid: string; gender: string | null; dob: string | null };
  order: {
    id: string;
    test_code: string;
    test_name: string;
    loinc_code: string | null;
    sample_type: string;
    sample_barcode: string | null;
    collected_at: string | null;
  };
  result: {
    status: string;
    result_value: number | string | null;
    result_text: string | null;
    unit: string;
    ref_range_text: string | null;
    range_flag: string | null;
    is_critical: boolean;
    verified_at: string | null;
  };
  verifier: { name: string | null; reg_no: string | null };
}

export function labReportHtml(data: LabReportData): string {
  const verified = data.result.status === 'VERIFIED';
  const draftBanner = verified ? '' : '<div class="draft">PRELIMINARY DRAFT — PENDING DOCTOR VERIFICATION</div>';
  const valParts = [
    data.result.result_value !== null && data.result.result_value !== undefined ? `${data.result.result_value} ${data.result.unit}` : '',
    data.result.result_text ?? '',
  ].filter(Boolean).join(' · ');
  const flag = data.result.range_flag ?? (data.result.is_critical ? 'CRITICAL' : 'RECORDED');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<style>
  body{font-family:"Noto Sans Devanagari","Nirmala UI","Segoe UI",sans-serif;color:#1b2733;margin:24px;font-size:13px;line-height:1.5}
  header{border-bottom:2px solid #0f766e;padding-bottom:12px;margin-bottom:16px;display:flex;justify-content:space-between}
  h1{font-size:18px;margin:0;color:#0f766e}
  .muted{color:#64748b} .badge{display:inline-block;background:#e2e8f0;border-radius:6px;padding:2px 8px;font-weight:600}
  .critical{background:#fee2e2;color:#b91c1c}
  table{width:100%;border-collapse:collapse;margin-top:12px} th,td{border-bottom:1px solid #e2e8f0;padding:8px;text-align:left}
  th{background:#f1f5f9;font-size:11px;text-transform:uppercase}
  footer{margin-top:24px;border-top:1px solid #e2e8f0;padding-top:8px;font-size:11px;color:#64748b}
  .draft{border:2px solid #b91c1c;color:#b91c1c;font-weight:700;text-align:center;padding:8px;margin-bottom:12px;letter-spacing:.1em}
</style></head><body>
${draftBanner}
<header>
  <div><h1>${escapeHtml(data.clinic.clinic)}</h1><div class="muted">${escapeHtml(data.clinic.branch)} · Diagnostic Laboratory</div></div>
  <div style="text-align:right"><strong>Lab Report</strong><div class="muted">${verified ? 'VERIFIED' : 'PRELIMINARY'}</div></div>
</header>
<p><strong>${escapeHtml(data.patient.name)}</strong> · ${escapeHtml(data.patient.uhid)}${data.patient.gender ? ` · ${escapeHtml(data.patient.gender)}` : ''}${data.patient.dob ? ` · DOB ${escapeHtml(data.patient.dob)}` : ''}</p>
<p class="muted">Sample: ${escapeHtml(data.order.sample_type)}${data.order.sample_barcode ? ` · Barcode ${escapeHtml(data.order.sample_barcode)}` : ''}${data.order.collected_at ? ` · Collected ${escapeHtml(data.order.collected_at)}` : ''}</p>
<table>
  <thead><tr><th>Test</th><th>LOINC</th><th>Observed Result</th><th>Reference Range</th><th>Flag</th></tr></thead>
  <tbody>
    <tr>
      <td><strong>${escapeHtml(data.order.test_name)}</strong><br/><span class="muted">${escapeHtml(data.order.test_code)}</span></td>
      <td>${escapeHtml(data.order.loinc_code ?? '—')}</td>
      <td><strong>${escapeHtml(valParts || '—')}</strong></td>
      <td>${escapeHtml(data.result.ref_range_text ?? '—')} ${escapeHtml(data.result.unit)}</td>
      <td><span class="badge ${data.result.is_critical || flag.startsWith('CRITICAL') ? 'critical' : ''}">${escapeHtml(flag)}</span></td>
    </tr>
  </tbody>
</table>
<footer>
  ${verified && data.verifier.name ? `Verified by ${escapeHtml(data.verifier.name)}${data.verifier.reg_no ? ` (Reg. No. ${escapeHtml(data.verifier.reg_no)})` : ''}${data.result.verified_at ? ` on ${escapeHtml(data.result.verified_at)}` : ''}. ` : 'Pending doctor verification. '}
  <br/>Order ID: ${escapeHtml(data.order.id)} · Synthetic local prototype.
</footer>
</body></html>`;
}

export function renderLabReportPdf(data: LabReportData): Promise<Buffer> {
  return renderPdf(labReportHtml(data));
}

export interface InvoicePdfLine {
  service_code: string;
  description: string;
  sac_hsn: string;
  quantity: number;
  unit_price_paise: number;
  tax_rate_bps: number;
  line_subtotal_paise: number;
  line_tax_paise: number;
  line_total_paise: number;
}

export interface InvoicePdfData {
  clinic: { legal_name: string; branch: string; gstin: string | null; address: string | null; phone: string | null; footer: string | null };
  patient: { name: string; uhid: string };
  invoice: {
    id: string;
    invoice_no: string | null;
    invoice_type: string;
    status: string;
    subtotal_paise: number;
    tax_paise: number;
    total_paise: number;
    paid_paise: number;
    finalized_at: string | null;
  };
  lines: InvoicePdfLine[];
}

const fmtInr = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

export function invoiceHtml(data: InvoicePdfData): string {
  const isDraft = ['DRAFT', 'PROVISIONAL'].includes(data.invoice.status);
  const { cgst: totalCgst, sgst: totalSgst } = taxSplit(data.invoice.tax_paise);
  const balance = Math.max(0, data.invoice.total_paise - data.invoice.paid_paise);
  const rows = data.lines.map((line, i) => {
    const { cgst, sgst } = taxSplit(line.line_tax_paise);
    return `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(line.description)}</strong><br/><span class="muted">${escapeHtml(line.service_code)}</span></td>
      <td>${escapeHtml(line.sac_hsn)}</td>
      <td>${line.quantity}</td>
      <td>${fmtInr(line.unit_price_paise)}</td>
      <td>${fmtInr(line.line_subtotal_paise)}</td>
      <td>${(line.tax_rate_bps / 100).toFixed(2)}%</td>
      <td>${fmtInr(cgst)}</td>
      <td>${fmtInr(sgst)}</td>
      <td><strong>${fmtInr(line.line_total_paise)}</strong></td>
    </tr>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<style>
  body{font-family:"Noto Sans Devanagari","Nirmala UI","Segoe UI",sans-serif;color:#1b2733;margin:24px;font-size:12px;line-height:1.45}
  header{border-bottom:2px solid #0f766e;padding-bottom:12px;margin-bottom:14px;display:flex;justify-content:space-between}
  h1{font-size:18px;margin:0;color:#0f766e}
  .muted{color:#64748b}
  table{width:100%;border-collapse:collapse;margin-top:10px} th,td{border-bottom:1px solid #e2e8f0;padding:6px;text-align:left;vertical-align:top}
  th{background:#f1f5f9;font-size:10px;text-transform:uppercase}
  .totals{margin-top:14px;margin-left:auto;width:280px;border:1px solid #e2e8f0;border-radius:6px;padding:10px}
  .totals div{display:flex;justify-content:space-between;margin-bottom:4px}
  .draft{border:2px solid #b91c1c;color:#b91c1c;font-weight:700;text-align:center;padding:6px;margin-bottom:10px}
  footer{margin-top:20px;border-top:1px solid #e2e8f0;padding-top:8px;font-size:11px;color:#64748b}
</style></head><body>
${isDraft ? '<div class="draft">PROFORMA / DRAFT INVOICE — NOT A FINAL TAX INVOICE</div>' : ''}
<header>
  <div>
    <h1>${escapeHtml(data.clinic.legal_name)}</h1>
    <div class="muted">${escapeHtml(data.clinic.branch)}${data.clinic.address ? ` · ${escapeHtml(data.clinic.address)}` : ''}</div>
    <div class="muted">${data.clinic.gstin ? `GSTIN: ${escapeHtml(data.clinic.gstin)}` : 'Unregistered / Exempt Healthcare Supply'}${data.clinic.phone ? ` · ${escapeHtml(data.clinic.phone)}` : ''}</div>
  </div>
  <div style="text-align:right">
    <strong>TAX INVOICE (${escapeHtml(data.invoice.invoice_type)})</strong>
    <div>${escapeHtml(data.invoice.invoice_no ?? 'DRAFT')}</div>
    <div class="muted">Status: ${escapeHtml(data.invoice.status)}${data.invoice.finalized_at ? ` · ${escapeHtml(data.invoice.finalized_at)}` : ''}</div>
  </div>
</header>
<p><strong>Bill To:</strong> ${escapeHtml(data.patient.name)} · UHID ${escapeHtml(data.patient.uhid)}</p>
<table>
  <thead><tr><th>#</th><th>Item / Service</th><th>SAC/HSN</th><th>Qty</th><th>Rate</th><th>Taxable</th><th>GST %</th><th>CGST</th><th>SGST</th><th>Total</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="totals">
  <div><span>Taxable Subtotal</span><span>${fmtInr(data.invoice.subtotal_paise)}</span></div>
  <div><span>CGST</span><span>${fmtInr(totalCgst)}</span></div>
  <div><span>SGST</span><span>${fmtInr(totalSgst)}</span></div>
  <div><strong>Invoice Total</strong><strong>${fmtInr(data.invoice.total_paise)}</strong></div>
  <div><span>Paid</span><span>${fmtInr(data.invoice.paid_paise)}</span></div>
  <div><strong>Balance Due</strong><strong>${fmtInr(balance)}</strong></div>
</div>
<footer>${escapeHtml(data.clinic.footer ?? 'Thank you for choosing our clinic. Computer-generated GST summary.')}<br/>Invoice ID: ${escapeHtml(data.invoice.id)}</footer>
</body></html>`;
}

export function renderInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  return renderPdf(invoiceHtml(data));
}
