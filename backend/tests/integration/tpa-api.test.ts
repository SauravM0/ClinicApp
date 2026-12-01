import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { createApp } from '../../apps/api/app';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();
const adminUrl = new URL(process.env.DATABASE_ADMIN_URL!);
adminUrl.pathname = '/clinic_test';
process.env.DATABASE_ADMIN_URL = adminUrl.toString();

let app: Awaited<ReturnType<typeof createApp>>;
let origin = '';
let billing = '';
let reception = '';
let admissionId = '';
let invoiceId = '';
let claimId = '';
let claimedPaise = 0;

async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
  const response = await fetch(origin + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

beforeAll(async () => {
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  const login = await call('POST', '/api/v1/auth/login', undefined, {
    email: 'billing@alpha.test', password: process.env.DEMO_PASSWORD, branchCode: 'A1',
  });
  billing = login.body.token as string;
  const receptionLogin = await call('POST', '/api/v1/auth/login', undefined, {
    email: 'reception@alpha.test', password: process.env.DEMO_PASSWORD, branchCode: 'A1',
  });
  reception = receptionLogin.body.token as string;
});

afterAll(async () => { await app?.close(); });

describe('NHCX/TPA claim and split settlement API', () => {
  it('creates an admission and bill for the payer workflow', async () => {
    const patient = await call('POST', '/api/v1/patients', reception, { name: 'Synthetic TPA Patient' }, 'tpa-patient');
    expect(patient.status).toBe(201);
    const admission = await call('POST', '/api/v1/ipd/admissions', reception, {
      patient_id: patient.body.id as string,
      doctor_id: '10000000-0000-4000-8000-000000000102',
      bed_id: '80000000-0000-4000-8000-000000000102',
      admission_reason: 'Synthetic payer workflow fixture',
    }, 'tpa-admission');
    expect(admission.status).toBe(201);
    admissionId = admission.body.id as string;
    const bill = await call('POST', `/api/v1/ipd/admissions/${admissionId}/bill`, billing, { mode: 'FINAL' }, 'tpa-bill');
    expect(bill.status).toBe(201);
    invoiceId = bill.body.id as string;
    const finalized = await call('POST', `/api/v1/invoices/${invoiceId}/finalize`, billing, { expected_version: bill.body.version }, 'tpa-finalize');
    expect(finalized.status).toBe(201);
    const cashTender=20_000;
    const cash=await call('POST','/payments/cash',billing,{invoice_id:invoiceId,amount_paise:cashTender},'tpa-cash-share');
    expect(cash.status).toBe(201);
    claimedPaise=(finalized.body.total_paise as number)-cashTender;
  });

  it('submits an idempotent FHIR claim and records adjudication and settlement', async () => {
    const body = { insurer_name: 'Synthetic TPA', policy_no: 'POLICY-SYN-01', claim_use: 'preauthorization', claimed_paise: claimedPaise, invoice_id: invoiceId };
    const submitted = await call('POST', `/api/v1/ipd/admissions/${admissionId}/claims`, billing, body, 'tpa-claim');
    expect(submitted.status).toBe(201);
    const submission = submitted.body as { id: string; claim_bundle: { resourceType: string } };
    expect(submission.claim_bundle.resourceType).toBe('Bundle');
    claimId = submission.id;
    expect((await call('POST', `/api/v1/ipd/admissions/${admissionId}/claims`, billing, body, 'tpa-claim')).body.id).toBe(claimId);

    const adjudicated = await call('POST', `/api/v1/ipd/claims/${claimId}/adjudicate`, billing, {
      decision: 'APPROVED', approved_paise: claimedPaise, copay_paise: 0, disallowed_paise: 0,
    }, 'tpa-adjudicate');
    expect(adjudicated.status).toBe(201);
    const response = adjudicated.body.response_bundle as { entry: { resource: { resourceType: string } }[] };
    expect(response.entry.some(entry => entry.resource.resourceType === 'ClaimResponse')).toBe(true);

    const settled = await call('POST', `/api/v1/ipd/claims/${claimId}/settle`, billing, {
      utr_no: 'SYNTHETIC-UTR-001', tds_194j_paise: 0, net_settled_paise: claimedPaise,
    }, 'tpa-settle');
    expect(settled.status).toBe(201);
    const notice = settled.body.payment_notice_bundle as { entry: { resource: { resourceType: string } }[] };
    expect(notice.entry.some(entry => entry.resource.resourceType === 'PaymentNotice')).toBe(true);
    const invoice=(await call('GET','/invoices',billing)).body as {id:string;status:string;paid_paise:number}[];
    expect(invoice.find(row=>row.id===invoiceId)).toMatchObject({status:'PAID',paid_paise:claimedPaise+20_000});
  });
});
