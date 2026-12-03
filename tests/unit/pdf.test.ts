import { describe, expect, it } from 'vitest';
import { prescriptionHtml, renderPdf, type PrescriptionData } from '../../src/apps/api/pdf';

const base: PrescriptionData = {
  clinic: { clinic: 'Alpha Clinic', branch: 'Alpha Central' },
  patient: { name: 'Synthetic Patient', uhid: 'ALPHA-26-0000001', gender: 'female', dob: '1990-01-01' },
  doctor: { name: 'Dr. Synthetic Alpha', reg_no: 'SYN-ALPHA-0001' },
  version: 1,
  signed: false,
  draft: true,
  signed_at: null,
  content_hash: 'a'.repeat(64),
  content: { language: 'hi', allergies: [{ substance: 'Penicillin', reaction: 'rash' }], allergy_status: 'KNOWN', medications: [{ display_name: 'दवा', dose: '1', route: 'oral', frequency: 'bd', duration: '3 दिन' }] },
  addenda: [],
};

describe('prescription PDF HTML', () => {
  it('renders PDF bytes with the configured browser', async () => {
    const pdf = await renderPdf('<!doctype html><html><meta charset="utf-8"><body>Synthetic preview</body></html>');
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('watermarks an unsigned doctor preview', () => {
    const html = prescriptionHtml(base);
    expect(html).toContain('DRAFT — NOT VALID FOR DISPENSING');
    expect(html).toContain('Version 1 · DRAFT');
    expect(html).toContain('दवा');
  });
  it('does not watermark a signed prescription', () => {
    const html = prescriptionHtml({ ...base, signed: true, draft: false, signed_at: '2026-11-29T10:00:00.000Z' });
    expect(html).not.toContain('NOT VALID FOR DISPENSING');
    expect(html).toContain('Version 1 · SIGNED');
    expect(html).toContain('Signed 2026-11-29T10:00:00.000Z');
  });
});
