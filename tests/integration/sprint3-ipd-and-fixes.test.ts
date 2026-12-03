import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { randomUUID } from 'node:crypto';
import { Pool } from '../../src/node_modules/pg';
import { createApp } from '../../src/apps/api/app';
import { decryptFidelius } from '../../src/packages/contracts/fidelius';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
process.env.DATABASE_URL = testUrl.toString();
const adminUrl = new URL(process.env.DATABASE_ADMIN_URL!);
adminUrl.pathname = '/clinic_test';
process.env.DATABASE_ADMIN_URL = adminUrl.toString();

const runtime = new Pool({ connectionString: process.env.DATABASE_URL });
const admin = new Pool({ connectionString: adminUrl.toString() });

const ALPHA_DOCTOR_ID = '10000000-0000-4000-8000-000000000102';
const ALPHA_DOCTOR2_ID = '10000000-0000-4000-8000-000000000103';
const ALPHA_DLX_BED_ID = '80000000-0000-4000-8000-000000000102';
const ALPHA_ICU_BED_ID = '80000000-0000-4000-8000-000000000103';
const BETA_GEN_BED_ID = '80000000-0000-4000-8000-000000000201';
const ALPHA_BATCH_ID = '60000000-0000-4000-8000-000000000001';

const REQUESTER_KEYS = {
  privateKey: 'DMxHPri8d7IT23KgLk281zZenMfVHSdeamq0RhwlIBk=',
  publicKey: 'BAheD5rUqTy4V5xR4/6HWmYpopu5CO+KO8BECS0udNqUTSNo91TIqIIy1A4Vh+F94c+n9vAcwXU2bGcfsI5f69Y=',
  nonce: '6uj1RdDUbcpI3lVMZvijkMC8Te20O4Bcyz0SyivX8Eg=',
};

let app: Awaited<ReturnType<typeof createApp>>;
let origin = '';
let reception = '';
let doctor = '';
let doctor2 = '';
let billing = '';
let pharmacist = '';
let nurse = '';
let clinicAdmin = '';
let betaReception = '';
let betaDoctor = '';

type Json = Record<string, unknown>;

async function call(method: string, path: string, token?: string, body?: unknown, key?: string) {
  const res = await fetch(origin + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* keep raw text */
  }
  return { status: res.status, body: parsed as Json };
}

async function login(email: string, branchCode: string) {
  const res = await call('POST', '/auth/login', undefined, {
    email,
    password: process.env.DEMO_PASSWORD,
    branchCode,
  });
  expect(res.status).toBe(201);
  return (res.body as { token: string }).token;
}

function istDate(offsetDays = 0): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(Date.now() + offsetDays * 86_400_000));
  const value = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

beforeAll(async () => {
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  reception = await login('reception@alpha.test', 'A1');
  doctor = await login('doctor@alpha.test', 'A1');
  doctor2 = await login('doctor2@alpha.test', 'A1');
  billing = await login('billing@alpha.test', 'A1');
  pharmacist = await login('pharmacist@alpha.test', 'A1');
  nurse = await login('nurse@alpha.test', 'A1');
  clinicAdmin = await login('admin@alpha.test', 'A1');
  betaReception = await login('reception@beta.test', 'B1');
  betaDoctor = await login('doctor@beta.test', 'B1');
});

afterAll(async () => {
  await app?.close();
  await runtime.end();
  await admin.end();
  execFileSync('node', ['scripts/setup.mjs', '--test'], { stdio: 'ignore' });
});

describe('Sprint 2 Cycle 3 bugfixes and Sprint 3 Cycle 1 IPD workflows on real PostgreSQL', () => {
  it('S2C3-BUG-01: allows a separate PHARMACY invoice after a PAID OPD invoice on the same visit', async () => {
    const patient = await call('POST', '/patients', reception, { name: 'Bug01 OPD+Pharma', gender: 'female' }, randomUUID());
    expect(patient.status).toBe(201);
    const patientId = String(patient.body.id);

    const visit = await call('POST', '/visits/check-in', reception, { patient_id: patientId }, randomUUID());
    expect(visit.status).toBe(201);
    const visitId = String(visit.body.id);

    const opdInv = await call(
      'POST',
      '/invoices',
      billing,
      { visit_id: visitId, lines: [{ code: 'CONS_OPD', quantity: 1 }] },
      randomUUID(),
    );
    expect(opdInv.status).toBe(201);
    expect(opdInv.body.invoice_type).toBe('OPD');
    const opdInvoiceId = String(opdInv.body.id);

    // Duplicate OPD invoice on the same visit must still return 409.
    const dupOpd = await call(
      'POST',
      '/invoices',
      billing,
      { visit_id: visitId, lines: [{ code: 'CONS_OPD', quantity: 1 }] },
      randomUUID(),
    );
    expect(dupOpd.status).toBe(409);

    const finalized = await call('POST', `/invoices/${opdInvoiceId}/finalize`, billing, { expected_version: 1 }, randomUUID());
    expect(finalized.status).toBe(201);
    const paid = await call(
      'POST',
      '/payments/cash',
      billing,
      { invoice_id: opdInvoiceId, amount_paise: 50000 },
      randomUUID(),
    );
    expect(paid.status).toBe(201);
    expect((paid.body.invoice as { status: string }).status).toBe('PAID');

    // Dispense FEFO pharmacy stock for the SAME visit -> 201 + separate PHARMACY invoice.
    const dispensed = await call(
      'POST',
      '/pharmacy/dispense',
      pharmacist,
      {
        patient_id: patientId,
        visit_id: visitId,
        patient_address: 'Synthetic Ward Road',
        items: [{ sku: 'SYN-PARA', quantity: 1 }],
      },
      randomUUID(),
    );
    expect(dispensed.status).toBe(201);
    expect(dispensed.body.invoice_type).toBe('PHARMACY');
    expect(dispensed.body.invoice_id).toBeTruthy();
    expect(dispensed.body.invoice_id).not.toBe(opdInvoiceId);

    const invoices = (await call('GET', '/invoices', billing)).body as unknown as {
      id: string;
      visit_id: string;
      invoice_type: string;
      status: string;
    }[];
    const visitInvoices = invoices.filter(inv => inv.visit_id === visitId);
    expect(visitInvoices).toHaveLength(2);
    expect(visitInvoices.find(inv => inv.id === opdInvoiceId)).toMatchObject({ invoice_type: 'OPD', status: 'PAID' });
    expect(visitInvoices.find(inv => inv.id === dispensed.body.invoice_id)).toMatchObject({
      invoice_type: 'PHARMACY',
      status: 'DRAFT',
    });
  });

  it('S2C3-BUG-02: encrypts patient phone/ABHA with blind indexes, protects Fidelius keys, and fails closed on tampered PHI', async () => {
    const suffix = String(Date.now()).slice(-8);
    const phone = `97${suffix}`;
    const abha = `91${suffix}1234`;

    const reg = await call(
      'POST',
      '/patients',
      reception,
      { name: 'Bug02 PII Patient', gender: 'male', phone, abha },
      randomUUID(),
    );
    expect(reg.status).toBe(201);
    expect(reg.body.phone).toBe(phone);
    expect(reg.body.abha).toBe(abha);
    const patientId = String(reg.body.id);
    const uhid = String(reg.body.uhid);

    const dbRow = (
      await admin.query(
        'SELECT phone, abha, phone_cipher, phone_hmac, abha_cipher, abha_hmac, pii_key_version FROM patient WHERE id=$1',
        [patientId],
      )
    ).rows[0] as {
      phone: string | null;
      abha: string | null;
      phone_cipher: string;
      phone_hmac: string;
      abha_cipher: string;
      abha_hmac: string;
      pii_key_version: number;
    };
    expect(dbRow.phone).toBeNull();
    expect(dbRow.abha).toBeNull();
    expect(dbRow.phone_cipher).toMatch(/^v2\.\d+\./);
    expect(dbRow.abha_cipher).toMatch(/^v2\.\d+\./);
    expect(dbRow.phone_cipher).not.toContain(phone);
    expect(dbRow.abha_cipher).not.toContain(abha);
    expect(dbRow.phone_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(dbRow.abha_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(dbRow.pii_key_version).toBeGreaterThanOrEqual(1);

    // Randomized AES-GCM ciphertext uniqueness vs deterministic HMAC blind index.
    const reg2 = await call(
      'POST',
      '/patients',
      reception,
      { name: 'Bug02 PII Duplicate Phone', gender: 'female', phone },
      randomUUID(),
    );
    expect(reg2.status).toBe(201);
    const dbRow2 = (
      await admin.query('SELECT phone_cipher, phone_hmac FROM patient WHERE id=$1', [reg2.body.id])
    ).rows[0] as { phone_cipher: string; phone_hmac: string };
    expect(dbRow2.phone_cipher).not.toBe(dbRow.phone_cipher);
    expect(dbRow2.phone_hmac).toBe(dbRow.phone_hmac);

    // Decrypted detail and blind-index phone search.
    const fetched = await call('GET', `/patients/${patientId}`, reception);
    expect(fetched.status).toBe(200);
    expect(fetched.body.phone).toBe(phone);
    expect(fetched.body.abha).toBe(abha);
    expect(fetched.body).not.toHaveProperty('phone_cipher');
    expect(fetched.body).not.toHaveProperty('phone_hmac');
    expect(fetched.body).not.toHaveProperty('abha_cipher');
    expect(fetched.body).not.toHaveProperty('abha_hmac');

    const searched = await call('GET', `/patients?q=${encodeURIComponent(phone)}`, reception);
    expect(searched.status).toBe(200);
    expect((searched.body as unknown as { id: string }[]).map(p => p.id)).toContain(patientId);

    // Patient OTP request validates phone against phone_hmac.
    const wrongOtp = await call('POST', '/patient/auth/otp/request', undefined, { uhid, phone: '9999999999' });
    expect(wrongOtp.status).toBe(401);

    const otpReq = await call('POST', '/patient/auth/otp/request', undefined, { uhid, phone });
    expect(otpReq.status).toBe(201);
    const otpVerify = await call('POST', '/patient/auth/otp/verify', undefined, {
      challenge_id: otpReq.body.id,
      otp: otpReq.body.dev_otp,
    });
    expect(otpVerify.status).toBe(201);
    const patientToken = String(otpVerify.body.token);

    // Runtime role cannot read plaintext fidelius_private_key column.
    await expect(runtime.query('SELECT fidelius_private_key FROM tenant_key')).rejects.toMatchObject({ code: '42501' });
    const tenantKeyRows = (
      await admin.query('SELECT fidelius_private_key, fidelius_private_key_encrypted FROM tenant_key WHERE active=true')
    ).rows as { fidelius_private_key: string | null; fidelius_private_key_encrypted: string | null }[];
    expect(tenantKeyRows.every(r => r.fidelius_private_key === null && /^v[12]\./.test(r.fidelius_private_key_encrypted ?? ''))).toBe(true);

    // ABDM encrypted Fidelius bundle using encrypted tenant Fidelius private key.
    const visit = await call(
      'POST',
      '/visits/check-in',
      reception,
      { patient_id: patientId, assigned_doctor_id: ALPHA_DOCTOR_ID },
      randomUUID(),
    );
    expect(visit.status).toBe(201);
    const visitId = String(visit.body.id);

    const consent = await call(
      'POST',
      '/patient-consents',
      reception,
      {
        patient_id: patientId,
        purpose: 'ABDM_M2',
        channel: 'ABDM',
        language: 'en',
        active: true,
        consent_artefact_id: `s2c3-artefact-${suffix}`,
      },
      randomUUID(),
    );
    expect(consent.status).toBe(201);

    const bundleRes = await call('POST', '/patient/abdm/bundles', patientToken, {
      visit_id: visitId,
      consent_artefact_id: `s2c3-artefact-${suffix}`,
      requesterPublicKey: REQUESTER_KEYS.publicKey,
      requesterNonce: REQUESTER_KEYS.nonce,
    });
    expect(bundleRes.status).toBe(201);
    const encryptedPayload = bundleRes.body.encryptedPayload as {
      encryptedContent: string;
      keyMaterial: { publicKey: string; nonce: string };
    };
    expect(encryptedPayload.encryptedContent).toBeTruthy();
    const decryptedBundle = JSON.parse(
      decryptFidelius({
        cipherText: encryptedPayload.encryptedContent,
        requesterNonce: REQUESTER_KEYS.nonce,
        senderNonce: encryptedPayload.keyMaterial.nonce,
        requesterPrivateKey: REQUESTER_KEYS.privateKey,
        senderPublicKey: encryptedPayload.keyMaterial.publicKey,
      }),
    ) as { bundle: { resourceType: string }; careContext: { contextId: string } };
    expect(decryptedBundle.bundle.resourceType).toBe('Bundle');
    expect(decryptedBundle.careContext.contextId).toBe(`ctx-${visitId}`);

    // Fail-closed openStoredPhi: unsealed JSON and swapped AAD must both fail non-200.
    expect(
      (await call('POST', `/visits/${visitId}/transitions`, doctor, { expected_version: 1, target_state: 'IN_CONSULT' }, randomUUID())).status,
    ).toBe(201);
    const draft = await call(
      'PUT',
      `/visits/${visitId}/draft`,
      doctor,
      { expected_version: 0, complaints: [{ text: 'Synthetic cough' }], assessment: 'Viral URI' },
      randomUUID(),
    );
    expect(draft.status).toBe(200);
    const docId = String(draft.body.document_id);

    const okDetail = await call('GET', `/visits/${visitId}`, doctor);
    expect(okDetail.status).toBe(200);

    const v1 = (
      await admin.query('SELECT tenant_id, branch_id, content, content_hash FROM clinical_document_version WHERE document_id=$1 AND version=1', [docId])
    ).rows[0] as { tenant_id: string; branch_id: string; content: unknown; content_hash: string };

    // 1) Inject unsealed JSON as version 2 -> openStoredPhi rejects with 503.
    await admin.query(
      `INSERT INTO clinical_document_version(id, tenant_id, branch_id, document_id, version, content, content_hash)
       VALUES($1,$2,$3,$4,2,$5::jsonb,$6)`,
      [randomUUID(), v1.tenant_id, v1.branch_id, docId, JSON.stringify({ complaints: [{ text: 'unsealed' }] }), v1.content_hash],
    );
    await admin.query('UPDATE clinical_document SET current_version=2 WHERE id=$1', [docId]);
    const unsealedRes = await call('GET', `/visits/${visitId}`, doctor);
    expect(unsealedRes.status).not.toBe(200);
    expect(unsealedRes.status).toBe(503);

    // 2) Inject v1's sealed envelope under a different rowId (version 3) -> AAD mismatch fails closed.
    await admin.query(
      `INSERT INTO clinical_document_version(id, tenant_id, branch_id, document_id, version, content, content_hash)
       VALUES($1,$2,$3,$4,3,$5::jsonb,$6)`,
      [randomUUID(), v1.tenant_id, v1.branch_id, docId, JSON.stringify(v1.content), v1.content_hash],
    );
    await admin.query('UPDATE clinical_document SET current_version=3 WHERE id=$1', [docId]);
    const swappedAadRes = await call('GET', `/visits/${visitId}`, doctor);
    expect(swappedAadRes.status).not.toBe(200);
    expect(swappedAadRes.status).toBe(500);
  });

  it('S2C3-BUG-03: enforces pharmacy return quarantine inspection once (API + DB trigger) and Schedule H1 role guards', async () => {
    const patient = await call('POST', '/patients', reception, { name: 'Bug03 Return Patient', gender: 'unknown' }, randomUUID());
    expect(patient.status).toBe(201);
    const patientId = String(patient.body.id);

    const beforeBatches = (await call('GET', '/pharmacy/batches', pharmacist)).body as unknown as {
      id: string;
      qty_on_hand: number;
    }[];
    const beforeQty = beforeBatches.find(b => b.id === ALPHA_BATCH_ID)!.qty_on_hand;

    // Reception cannot create or inspect returns.
    expect(
      (
        await call(
          'POST',
          '/pharmacy/returns',
          reception,
          { patient_id: patientId, batch_id: ALPHA_BATCH_ID, quantity: 2, reason: 'Unauthorized attempt' },
          randomUUID(),
        )
      ).status,
    ).toBe(403);

    const created = await call(
      'POST',
      '/pharmacy/returns',
      pharmacist,
      { patient_id: patientId, batch_id: ALPHA_BATCH_ID, quantity: 2, reason: 'Unopened blister return' },
      randomUUID(),
    );
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('QUARANTINED');
    const returnId = String(created.body.id);

    expect((await call('GET', '/pharmacy/returns', reception)).status).toBe(403);
    const listed = await call('GET', '/pharmacy/returns', pharmacist);
    expect(listed.status).toBe(200);
    expect((listed.body as unknown as { id: string; status: string }[]).find(r => r.id === returnId)).toMatchObject({
      status: 'QUARANTINED',
    });

    const approved = await call(
      'POST',
      `/pharmacy/returns/${returnId}/inspect`,
      pharmacist,
      { decision: 'APPROVED' },
      randomUUID(),
    );
    expect(approved.status).toBe(201);
    expect(approved.body.status).toBe('APPROVED');

    const afterBatches = (await call('GET', '/pharmacy/batches', pharmacist)).body as unknown as {
      id: string;
      qty_on_hand: number;
    }[];
    const afterQty = afterBatches.find(b => b.id === ALPHA_BATCH_ID)!.qty_on_hand;
    expect(afterQty).toBe(beforeQty + 2);

    const ledger = (
      await admin.query('SELECT delta_qty, reason FROM stock_ledger WHERE ref_id=$1', [returnId])
    ).rows as { delta_qty: number; reason: string }[];
    expect(ledger).toEqual([{ delta_qty: 2, reason: 'RETURN_APPROVED' }]);

    // Re-inspection fails with 409 at the API and 42501 at the DB trigger.
    const secondInspect = await call(
      'POST',
      `/pharmacy/returns/${returnId}/inspect`,
      pharmacist,
      { decision: 'REJECTED' },
      randomUUID(),
    );
    expect(secondInspect.status).toBe(409);
    await expect(
      admin.query("UPDATE return_quarantine SET status='REJECTED' WHERE id=$1", [returnId]),
    ).rejects.toMatchObject({ code: '42501' });

    // Schedule H1 register role guards.
    const h1Pharmacist = await call('GET', '/pharmacy/schedule-h1', pharmacist);
    expect(h1Pharmacist.status).toBe(200);
    expect(Array.isArray(h1Pharmacist.body)).toBe(true);
    expect((await call('GET', '/pharmacy/schedule-h1', reception)).status).toBe(403);
  });

  it('O-06 IPD: runs admission, IST-midnight bed transfer, MAR, clinical discharge, provisional->final GST split billing, settlement, cleaning, and tenant isolation', async () => {
    const wardsRes = await call('GET', '/ipd/wards', nurse);
    expect(wardsRes.status).toBe(200);
    const bedsRes = await call('GET', '/ipd/beds', nurse);
    expect(bedsRes.status).toBe(200);

    const p1 = await call('POST', '/patients', reception, { name: 'IPD Primary Patient', gender: 'male' }, randomUUID());
    expect(p1.status).toBe(201);
    const patientId = String(p1.body.id);

    const p2 = await call('POST', '/patients', reception, { name: 'IPD Second Patient', gender: 'female' }, randomUUID());
    expect(p2.status).toBe(201);

    // Admit patient into DLX-01 (650000 paise/day).
    const admitted = await call(
      'POST',
      '/ipd/admissions',
      nurse,
      {
        patient_id: patientId,
        doctor_id: ALPHA_DOCTOR_ID,
        bed_id: ALPHA_DLX_BED_ID,
        admission_reason: 'Acute dengue monitoring',
        is_mlc: false,
      },
      randomUUID(),
    );
    expect(admitted.status).toBe(201);
    expect(admitted.body.status).toBe('ADMITTED');
    expect(admitted.body.current_bed_id).toBe(ALPHA_DLX_BED_ID);
    expect(admitted.body.version).toBe(1);
    const admissionId = String(admitted.body.id);

    const wardIssue=await call('POST',`/ipd/admissions/${admissionId}/indents`,nurse,{sku:'SYN-PARA',quantity:2},randomUUID());
    expect(wardIssue.status).toBe(201);
    expect(wardIssue.body.status).toBe('ISSUED');
    const wardIndentId=String(wardIssue.body.id);
    const wardReturn=await call('POST',`/ipd/indents/${wardIndentId}/return`,nurse,{quantity:1},randomUUID());
    expect(wardReturn.status).toBe(201);
    expect(wardReturn.body.returned_qty).toBe(1);

    // Duplicate admission into already occupied DLX-01 returns 409.
    const dupAdmit = await call(
      'POST',
      '/ipd/admissions',
      reception,
      {
        patient_id: String(p2.body.id),
        doctor_id: ALPHA_DOCTOR_ID,
        bed_id: ALPHA_DLX_BED_ID,
        admission_reason: 'Duplicate bed test',
      },
      randomUUID(),
    );
    expect(dupAdmit.status).toBe(409);

    // Anchor initial stay start across an IST midnight in the past so transfer + current discharge stay ordered.
    const stayStartIso = `${istDate(-2)}T23:50:00+05:30`;
    const transferAtIso = `${istDate(-1)}T00:10:00+05:30`;
    await admin.query('UPDATE admission SET admitted_at=$1 WHERE id=$2', [stayStartIso, admissionId]);
    await admin.query('UPDATE admission_bed_stay SET started_at=$1 WHERE admission_id=$2', [stayStartIso, admissionId]);

    // Stale expected_version on bed transfer returns 409.
    const staleTransfer = await call(
      'POST',
      `/ipd/admissions/${admissionId}/transfer`,
      nurse,
      { target_bed_id: ALPHA_ICU_BED_ID, expected_version: 99, transferred_at: transferAtIso },
      randomUUID(),
    );
    expect(staleTransfer.status).toBe(409);

    // Mid-stay bed transfer DLX-01 -> ICU-01 (1200000 paise/day) across IST midnight.
    const transferred = await call(
      'POST',
      `/ipd/admissions/${admissionId}/transfer`,
      nurse,
      {
        target_bed_id: ALPHA_ICU_BED_ID,
        expected_version: 1,
        transferred_at: transferAtIso,
        reason: 'Requires ICU monitoring',
      },
      randomUUID(),
    );
    expect(transferred.status).toBe(201);
    expect((transferred.body.closed_stay as { ended_at: string | null }).ended_at).not.toBeNull();
    expect(transferred.body.new_stay).toMatchObject({
      bed_id: ALPHA_ICU_BED_ID,
      ward_type: 'ICU',
      daily_tariff_paise: 1_200_000,
    });
    expect((transferred.body.admission as { version: number }).version).toBe(2);

    const bedsAfterTransfer = (await call('GET', '/ipd/beds', nurse)).body as unknown as {
      id: string;
      status: string;
    }[];
    expect(bedsAfterTransfer.find(b => b.id === ALPHA_DLX_BED_ID)?.status).toBe('CLEANING');
    expect(bedsAfterTransfer.find(b => b.id === ALPHA_ICU_BED_ID)?.status).toBe('OCCUPIED');

    // Nursing MAR: doctor logs scheduled dose, nurse marks GIVEN, re-administering returns 409.
    const marLogged = await call(
      'POST',
      `/ipd/admissions/${admissionId}/mar`,
      doctor,
      {
        medication_name: 'Inj. Paracetamol 1g',
        dose: '1000 mg',
        route: 'IV',
        scheduled_at: new Date().toISOString(),
        notes: 'Infuse over 15 min',
      },
      randomUUID(),
    );
    expect(marLogged.status).toBe(201);
    expect(marLogged.body.status).toBe('SCHEDULED');
    const marId = String(marLogged.body.id);

    const marList = await call('GET', `/ipd/admissions/${admissionId}/mar`, nurse);
    expect(marList.status).toBe(200);
    expect((marList.body as unknown as { id: string }[]).some(m => m.id === marId)).toBe(true);

    const marGiven = await call(
      'POST',
      `/ipd/mar/${marId}/administer`,
      nurse,
      { status: 'GIVEN', notes: 'Administered on schedule' },
      randomUUID(),
    );
    expect(marGiven.status).toBe(201);
    expect(marGiven.body.status).toBe('GIVEN');

    const marReAdminister = await call(
      'POST',
      `/ipd/mar/${marId}/administer`,
      nurse,
      { status: 'HELD' },
      randomUUID(),
    );
    expect(marReAdminister.status).toBe(409);

    // Clinical discharge: doctor-only + registered reg_no required; keeps bed OCCUPIED until billing settles.
    const dischargeBody = {
      expected_version: 2,
      discharge_summary: {
        final_diagnosis: 'Viral febrile illness, recovered',
        hospital_course: 'Monitored in DLX-01 then ICU-01; afebrile at discharge',
        discharge_advice: 'Oral fluids and follow-up in OPD after 5 days',
      },
    };
    expect(
      (await call('POST', `/ipd/admissions/${admissionId}/clinical-discharge`, nurse, dischargeBody, randomUUID())).status,
    ).toBe(403);

    await admin.query('UPDATE staff_user SET reg_no=NULL WHERE id=$1', [ALPHA_DOCTOR2_ID]);
    try {
      const noRegDischarge = await call(
        'POST',
        `/ipd/admissions/${admissionId}/clinical-discharge`,
        doctor2,
        dischargeBody,
        randomUUID(),
      );
      expect(noRegDischarge.status).toBe(403);
    } finally {
      await admin.query("UPDATE staff_user SET reg_no='SYN-ALPHA-0002' WHERE id=$1", [ALPHA_DOCTOR2_ID]);
    }

    const blockedDischarge=await call('POST',`/ipd/admissions/${admissionId}/clinical-discharge`,doctor,dischargeBody,randomUUID());
    expect(blockedDischarge.status).toBe(409);
    const clearedIndent=await call('POST',`/ipd/indents/${wardIndentId}/clear`,nurse,{},randomUUID());
    expect(clearedIndent.status).toBe(201);

    const discharged = await call(
      'POST',
      `/ipd/admissions/${admissionId}/clinical-discharge`,
      doctor,
      dischargeBody,
      randomUUID(),
    );
    expect(discharged.status).toBe(201);
    expect(discharged.body.status).toBe('CLINICALLY_DISCHARGED');
    expect(discharged.body.version).toBe(3);

    const bedsAfterClinical = (await call('GET', '/ipd/beds', nurse)).body as unknown as { id: string; status: string }[];
    expect(bedsAfterClinical.find(b => b.id === ALPHA_ICU_BED_ID)?.status).toBe('OCCUPIED');

    // Billing: PROVISIONAL cannot be finalized; FINAL voids provisional and splits 5% DLX vs 0% ICU GST.
    const provisional = await call(
      'POST',
      `/ipd/admissions/${admissionId}/bill`,
      billing,
      { mode: 'PROVISIONAL' },
      randomUUID(),
    );
    expect(provisional.status).toBe(201);
    expect(provisional.body.status).toBe('PROVISIONAL');
    expect(provisional.body.invoice_type).toBe('IPD');
    const provisionalId = String(provisional.body.id);

    expect(
      (await call('POST', `/invoices/${provisionalId}/finalize`, billing, { expected_version: 1 }, randomUUID())).status,
    ).toBe(409);

    const finalBill = await call(
      'POST',
      `/ipd/admissions/${admissionId}/bill`,
      billing,
      { mode: 'FINAL' },
      randomUUID(),
    );
    expect(finalBill.status).toBe(201);
    expect(finalBill.body.status).toBe('DRAFT');
    expect(finalBill.body.invoice_type).toBe('IPD');
    const finalInvoiceId = String(finalBill.body.id);

    const provDb = (await admin.query('SELECT status FROM invoice WHERE id=$1', [provisionalId])).rows[0] as {
      status: string;
    };
    expect(provDb.status).toBe('VOIDED');

    const billLines = finalBill.body.lines as {
      service_code: string;
      tax_rate_bps: number;
      unit_price_paise: number;
      quantity: number;
      subtotal: number;
      tax: number;
      total: number;
    }[];
    expect(billLines).toHaveLength(3);
    expect(billLines[0]).toMatchObject({
      service_code: 'IPD_ROOM_NON_ICU_5',
      tax_rate_bps: 500,
      unit_price_paise: 650_000,
      quantity: 1,
      subtotal: 650_000,
      tax: 32_500,
      total: 682_500,
    });
    expect(billLines[1]).toMatchObject({
      service_code: 'IPD_ROOM_ICU',
      tax_rate_bps: 0,
      unit_price_paise: 1_200_000,
      quantity: 1,
      subtotal: 1_200_000,
      tax: 0,
      total: 1_200_000,
    });
    expect(billLines[2]).toMatchObject({service_code:'IPD_PHARMA_COMPOSITE',tax_rate_bps:0,quantity:1,unit_price_paise:10_000,subtotal:10_000,tax:0,total:10_000});
    expect(finalBill.body).toMatchObject({
      subtotal_paise: 1_860_000,
      tax_paise: 32_500,
      total_paise: 1_892_500,
    });

    const finalized = await call(
      'POST',
      `/invoices/${finalInvoiceId}/finalize`,
      billing,
      { expected_version: 1 },
      randomUUID(),
    );
    expect(finalized.status).toBe(201);
    expect(finalized.body.status).toBe('FINALIZED');

    const cash = await call(
      'POST',
      '/payments/cash',
      billing,
      { invoice_id: finalInvoiceId, amount_paise: 1_892_500 },
      randomUUID(),
    );
    expect(cash.status).toBe(201);
    expect((cash.body.invoice as { status: string }).status).toBe('PAID');

    // Full payment settles CLINICALLY_DISCHARGED -> DISCHARGED and ICU-01 OCCUPIED -> CLEANING.
    const admissionsList = (await call('GET', '/ipd/admissions', nurse)).body as unknown as {
      id: string;
      status: string;
    }[];
    expect(admissionsList.find(a => a.id === admissionId)?.status).toBe('DISCHARGED');

    const bedsAfterPayment = (await call('GET', '/ipd/beds', nurse)).body as unknown as { id: string; status: string }[];
    expect(bedsAfterPayment.find(b => b.id === ALPHA_ICU_BED_ID)?.status).toBe('CLEANING');

    // Bed housekeeping CLEANING -> AVAILABLE.
    const cleanedDlx = await call(
      'POST',
      `/ipd/beds/${ALPHA_DLX_BED_ID}/clean`,
      nurse,
      { target_status: 'AVAILABLE' },
      randomUUID(),
    );
    expect(cleanedDlx.status).toBe(201);
    expect(cleanedDlx.body.status).toBe('AVAILABLE');

    const cleanedIcu = await call(
      'POST',
      `/ipd/beds/${ALPHA_ICU_BED_ID}/clean`,
      nurse,
      { target_status: 'AVAILABLE' },
      randomUUID(),
    );
    expect(cleanedIcu.status).toBe(201);
    expect(cleanedIcu.body.status).toBe('AVAILABLE');

    // Tenant isolation across Alpha and Beta IPD wards, beds, admissions, and MAR.
    const betaWards = (await call('GET', '/ipd/wards', betaReception)).body as unknown as { id: string }[];
    expect(betaWards.some(w => w.id.startsWith('10000000') || w.id.endsWith('101') || w.id.endsWith('102'))).toBe(false);
    const betaBeds = (await call('GET', '/ipd/beds', betaReception)).body as unknown as { id: string }[];
    expect(betaBeds.some(b => b.id === ALPHA_DLX_BED_ID || b.id === ALPHA_ICU_BED_ID)).toBe(false);
    const betaAdmissions = (await call('GET', '/ipd/admissions', betaReception)).body as unknown as { id: string }[];
    expect(betaAdmissions.some(a => a.id === admissionId)).toBe(false);

    expect((await call('GET', `/ipd/admissions/${admissionId}/mar`, betaDoctor)).status).toBe(404);
    expect(
      (
        await call(
          'POST',
          `/ipd/admissions/${admissionId}/mar`,
          betaDoctor,
          { medication_name: 'Cross-tenant med', dose: '1 tab', route: 'PO', scheduled_at: new Date().toISOString() },
          randomUUID(),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          'POST',
          `/ipd/admissions/${admissionId}/transfer`,
          betaReception,
          { target_bed_id: BETA_GEN_BED_ID, expected_version: 3 },
          randomUUID(),
        )
      ).status,
    ).toBe(404);
    expect(
      (await call('POST', `/ipd/beds/${BETA_GEN_BED_ID}/clean`, nurse, { target_status: 'MAINTENANCE' }, randomUUID())).status,
    ).toBe(404);
  });

  it('NHCX cashless: prepares encrypted claim bundle, applies adjudication and UTR settlement, then completes discharge', async () => {
    const patient=await call('POST','/patients',reception,{name:'Synthetic Cashless Patient',gender:'female'},randomUUID());
    expect(patient.status).toBe(201);
    const admission=await call('POST','/ipd/admissions',nurse,{patient_id:patient.body.id,doctor_id:ALPHA_DOCTOR_ID,
      bed_id:ALPHA_DLX_BED_ID,admission_reason:'Synthetic cashless admission'},randomUUID());
    expect(admission.status).toBe(201);
    const admissionId=String(admission.body.id);
    const discharged=await call('POST',`/ipd/admissions/${admissionId}/clinical-discharge`,doctor,{
      expected_version:1,discharge_summary:{final_diagnosis:'Synthetic condition',hospital_course:'Observed and stable',discharge_advice:'Routine follow-up'},
    },randomUUID());
    expect(discharged.status).toBe(201);
    const bill=await call('POST',`/ipd/admissions/${admissionId}/bill`,billing,{mode:'FINAL',packages:[{code:'PKG_DAYCARE_OT',quantity:1}]},randomUUID());
    expect(bill.status).toBe(201);
    expect((bill.body.lines as Json[]).filter(line=>String(line.description).includes('PKG_DAYCARE_OT /'))).toHaveLength(4);
    expect((bill.body.lines as Json[]).find(line=>String(line.description).includes('RETAIL_CONSUMABLE'))?.tax_rate_bps).toBe(500);
    const invoiceId=String(bill.body.id);
    const finalized=await call('POST',`/invoices/${invoiceId}/finalize`,billing,{expected_version:1},randomUUID());
    expect(finalized.status).toBe(201);
    const claim=await call('POST',`/ipd/admissions/${admissionId}/tpa-submit`,billing,
      {insurer_name:'Synthetic Health Insurer',policy_no:'SYN-POLICY-0001',claim_use:'claim'},randomUUID());
    expect(claim.status).toBe(201);
    const claimId=String(claim.body.id);
    expect(claim.body.claim_bundle.meta.profile[0]).toContain('/ClaimBundle');
    const stored=(await admin.query('SELECT claim_bundle FROM tpa_claim_ledger WHERE id=$1',[claimId])).rows[0].claim_bundle as Record<string,unknown>;
    expect(JSON.stringify(stored)).not.toContain('Synthetic Cashless Patient');
    const listed=await call('GET',`/ipd/admissions/${admissionId}/claims`,billing);
    expect(listed.status).toBe(200);
    expect(listed.body[0].claim_bundle.resourceType).toBe('Bundle');
    const total=Number(finalized.body.total_paise);
    const adjudicated=await call('POST',`/ipd/claims/${claimId}/adjudicate`,billing,
      {decision:'APPROVED',approved_paise:total},randomUUID());
    expect(adjudicated.status).toBe(201);
    const settlement=await call('POST',`/ipd/claims/${claimId}/settle`,billing,
      {utr_no:'SYNTHETIC-UTR-0001',net_settled_paise:total},randomUUID());
    expect(settlement.status).toBe(201);
    expect(settlement.body.invoice.status).toBe('PAID');
    const current=(await call('GET','/ipd/admissions',nurse)).body.find((row:Json)=>row.id===admissionId);
    expect(current.status).toBe('BILL_SETTLED');
    const complete=await call('POST',`/ipd/admissions/${admissionId}/discharge-complete`,nurse,
      {expected_version:current.version},randomUUID());
    expect(complete.status).toBe(201);
    expect(complete.body.status).toBe('DISCHARGED');
  });

  it('enterprise controls are branch scoped, audited, versioned, and enforced on module writes', async () => {
    const initial=await call('GET','/modules',clinicAdmin);
    expect(initial.status).toBe(200);
    expect(initial.body).toEqual(expect.arrayContaining([
      expect.objectContaining({module_key:'PHARMACY',enabled:true,config_version:0}),
      expect.objectContaining({module_key:'LAB',enabled:true,config_version:0}),
    ]));
    expect((await call('POST','/admin/modules/PHARMACY',reception,{enabled:false,expected_version:0},randomUUID())).status).toBe(403);
    const key=randomUUID();
    const disabled=await call('POST','/admin/modules/PHARMACY',clinicAdmin,{enabled:false,expected_version:0},key);
    expect(disabled.status).toBe(201);
    expect(disabled.body).toMatchObject({module_key:'PHARMACY',enabled:false,config_version:1});
    expect(await call('POST','/admin/modules/PHARMACY',clinicAdmin,{enabled:false,expected_version:0},key)).toMatchObject(disabled);
    const blocked=await call('POST','/pharmacy/batches',pharmacist,
      {sku:'SYN-PARA',batch_no:'SYN-MODULE-001',expiry_date:istDate(90),mrp_paise:10000,purchase_paise:5000,quantity:1},randomUUID());
    expect(blocked.status).toBe(403);
    expect((await call('GET','/modules',reception)).body).toEqual(expect.arrayContaining([
      expect.objectContaining({module_key:'PHARMACY',enabled:false,config_version:1}),
    ]));
    const adminA2=await login('admin@alpha.test','A2');
    expect((await call('GET','/modules',adminA2)).body).toEqual(expect.arrayContaining([
      expect.objectContaining({module_key:'PHARMACY',enabled:true,config_version:0}),
    ]));
    expect((await call('POST','/admin/modules/PHARMACY',clinicAdmin,{enabled:true,expected_version:0},randomUUID())).status).toBe(409);
    const enabled=await call('POST','/admin/modules/PHARMACY',clinicAdmin,{enabled:true,expected_version:1},randomUUID());
    expect(enabled.status).toBe(201);
    expect(enabled.body).toMatchObject({enabled:true,config_version:2});
  });
});
