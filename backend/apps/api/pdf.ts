import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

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
${section('Assessment', text(c.assessment) ? `<p>${escapeHtml(text(c.assessment))}</p>` : '')}
${section('Medications', medications ? `<table><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Route</th><th>Frequency</th><th>Duration</th></tr></thead><tbody>${medications}</tbody></table>` : '')}
${section('Follow-up', followUpBody)}
${section('Addenda', addenda ? `<ul>${addenda}</ul>` : '')}
<footer>${data.signed && data.signed_at ? `Signed ${escapeHtml(data.signed_at)}. ` : ''}Content hash <span class="hash">${escapeHtml(data.content_hash)}</span><br/>
Synthetic local prototype · ABHA verification and ABDM exchange are not connected.</footer>
</body></html>`;
}

export async function renderPdf(html: string): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'clinic-rx-'));
  const htmlPath = join(dir, 'rx.html');
  const pdfPath = join(dir, 'rx.pdf');
  const profileDir = join(dir, 'chrome-profile');
  try {
    await writeFile(htmlPath, html, 'utf8');
    await new Promise<void>((resolve, reject) => {
      const args = [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        ...(process.env.NODE_ENV === 'test' && process.env.CHROME_TEST_NO_SANDBOX === 'true' ? ['--no-sandbox'] : []),
        `--user-data-dir=${profileDir}`, '--no-pdf-header-footer',
        `--print-to-pdf=${pdfPath}`, pathToFileURL(htmlPath).href,
      ];
      const child = spawn(CHROME, args, { stdio: 'ignore' });
      const timer = setTimeout(() => { child.kill(); reject(new Error('PDF rendering timed out')); }, 30000);
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('exit', () => {
        clearTimeout(timer);
        if (existsSync(pdfPath)) resolve(); else reject(new Error('PDF renderer produced no output'));
      });
    });
    return await readFile(pdfPath);
  } finally {
    // Chrome's Windows Crashpad helper can briefly hold files in its temporary
    // profile after the browser process exits. Retry transient file locks so a
    // successfully rendered PDF is not turned into an HTTP 500 during cleanup.
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
}

export function renderPrescriptionPdf(data: PrescriptionData): Promise<Buffer> {
  return renderPdf(prescriptionHtml(data));
}
