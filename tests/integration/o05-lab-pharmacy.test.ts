import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnvFile } from 'node:process';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { Pool } from '../../src/node_modules/pg';

loadEnvFile('.env');
const testUrl = new URL(process.env.DATABASE_URL!);
testUrl.pathname = '/clinic_test';
const adminUrl = new URL(process.env.DATABASE_ADMIN_URL!);
adminUrl.pathname = '/clinic_test';
const admin = new Pool({ connectionString: adminUrl.toString() });
const appDb = new Pool({ connectionString: testUrl.toString() });

const TENANT = '10000000-0000-4000-8000-000000000001';
const BRANCH = '10000000-0000-4000-8000-000000000011';
const DOCTOR = '10000000-0000-4000-8000-000000000102';
const PHARMACIST = '30000000-0000-4000-8000-000000000102';
const LAB_CODE = 'O05-CBC';
let patientId = '';
let visitId = '';
let teleVisitId = '';
let labOrderId = '';
let criticalOrderId = '';
let labResultId = '';
let criticalResultId = '';
let h1ItemId = '';
let xItemId = '';
let okBatchId = '';
let expiredBatchId = '';
let heldBatchId = '';
let xBatchId = '';
let returnBatchId = '';
let raceBatchId = '';
let dispenseId = '';
let raceDispenseId = '';
let noDoctorVisitId = '';
let noDoctorDispenseId = '';
let returnId = '';

async function asApp<T>(sql: string, params: unknown[] = []): Promise<T> {
  const client = await appDb.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.branch_id',$2,true)", [TENANT, BRANCH]);
    const result = await client.query<T>(sql, params);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function errorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return String((error as { code?: string }).code ?? '');
  }
  return '';
}

beforeAll(async () => {
  const stamp = Date.now().toString().slice(-9);
  patientId = randomUUID();
  visitId = randomUUID();
  teleVisitId = randomUUID();
  noDoctorVisitId = randomUUID();
  await admin.query('INSERT INTO patient(id,tenant_id,uhid,name,gender) VALUES($1,$2,$3,$4,$5)',
    [patientId, TENANT, `O05-${stamp}`, 'Synthetic O05 Patient', 'unknown']);
  await admin.query('INSERT INTO visit(id,tenant_id,branch_id,patient_id,doctor_id,service_date,token_no,teleconsult) VALUES($1,$2,$3,$4,$5,current_date,900001,false)',
    [visitId, TENANT, BRANCH, patientId, DOCTOR]);
  await admin.query('INSERT INTO visit(id,tenant_id,branch_id,patient_id,service_date,token_no,teleconsult) VALUES($1,$2,$3,$4,current_date,900002,true)',
    [teleVisitId, TENANT, BRANCH, patientId]);
  await admin.query('INSERT INTO visit(id,tenant_id,branch_id,patient_id,service_date,token_no,teleconsult) VALUES($1,$2,$3,$4,current_date,900003,false)',
    [noDoctorVisitId, TENANT, BRANCH, patientId]);
  const salt = randomBytes(16).toString('hex');
  await admin.query('INSERT INTO staff_user(id,email,display_name,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING',
    [PHARMACIST, `o05-pharmacist-${stamp}@test.local`, 'Synthetic pharmacist', `${salt}:${scryptSync('synthetic-password', salt, 64).toString('hex')}`]);
  await admin.query('INSERT INTO membership(tenant_id,branch_id,user_id,role) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [TENANT, BRANCH, PHARMACIST, 'pharmacist']);
  await admin.query(`INSERT INTO lab_test_catalog(id,tenant_id,code,name,sample_type,tat_target_minutes,critical_low,critical_high,unit,ref_range_text,active)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)`, [randomUUID(), TENANT, LAB_CODE, 'Synthetic CBC', 'BLOOD', 90, 4, 8, 'g/dL', '12-16 g/dL']);
  const catalog = (await admin.query('SELECT id FROM lab_test_catalog WHERE tenant_id=$1 AND code=$2', [TENANT, LAB_CODE])).rows[0]!.id as string;
  labOrderId = randomUUID();
  criticalOrderId = randomUUID();
  await asApp('INSERT INTO lab_order(id,tenant_id,branch_id,patient_id,visit_id,test_code,status,sample_barcode,collected_at,tat_due_at,ordered_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [labOrderId, TENANT, BRANCH, patientId, visitId, LAB_CODE, 'SAMPLE_COLLECTED', `O05-${stamp}-A`, new Date(Date.now() - 70 * 60_000).toISOString(), new Date(Date.now() + 20 * 60_000).toISOString(), DOCTOR]);
  await asApp('INSERT INTO lab_order(id,tenant_id,branch_id,patient_id,visit_id,test_code,status,sample_barcode,collected_at,tat_due_at,ordered_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [criticalOrderId, TENANT, BRANCH, patientId, visitId, LAB_CODE, 'SAMPLE_COLLECTED', `O05-${stamp}-B`, new Date().toISOString(), new Date(Date.now() + 90 * 60_000).toISOString(), DOCTOR]);
  labResultId = randomUUID();
  criticalResultId = randomUUID();
  await asApp('INSERT INTO lab_result(id,tenant_id,branch_id,order_id,result_value,result_text,unit,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [labResultId, TENANT, BRANCH, labOrderId, 13, '13', 'g/dL', 'DRAFT', DOCTOR]);
  await asApp('INSERT INTO lab_result(id,tenant_id,branch_id,order_id,result_value,result_text,unit,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [criticalResultId, TENANT, BRANCH, criticalOrderId, 3, '3', 'g/dL', 'DRAFT', DOCTOR]);
  void catalog;

  h1ItemId = randomUUID();
  xItemId = randomUUID();
  await admin.query(`INSERT INTO pharmacy_item(id,tenant_id,sku,generic_name,brand_name,hsn_code,tax_rule_code,schedule_class,reorder_level,active)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true)`, [h1ItemId, TENANT, 'O05-H1', 'Synthetic H1 drug', 'Brand H1', '3004', 'MED_RETAIL_5', 'H1', 10]);
  await admin.query(`INSERT INTO pharmacy_item(id,tenant_id,sku,generic_name,brand_name,hsn_code,tax_rule_code,schedule_class,reorder_level,active)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true)`, [xItemId, TENANT, 'O05-X', 'Synthetic X drug', 'Brand X', '3004', 'MED_RETAIL_5', 'X', 10]);
  okBatchId = randomUUID();
  expiredBatchId = randomUUID();
  heldBatchId = randomUUID();
  xBatchId = randomUUID();
  returnBatchId = randomUUID();
  raceBatchId = randomUUID();
  for (const [id, itemId, batchNo, expiry, qty, held] of [
    [okBatchId, h1ItemId, 'O05-OK', '2027-01-01', 5, false],
    [expiredBatchId, h1ItemId, 'O05-EXPIRED', '2020-01-01', 5, false],
    [heldBatchId, h1ItemId, 'O05-HELD', '2027-01-01', 5, true],
    [xBatchId, xItemId, 'O05-X', '2027-01-01', 5, false],
    [returnBatchId, h1ItemId, 'O05-RETURN', '2027-01-01', 5, false],
    [raceBatchId, h1ItemId, 'O05-RACE', '2027-01-01', 5, false],
  ] as const) {
    await admin.query('INSERT INTO pharmacy_batch(id,tenant_id,branch_id,item_id,batch_no,expiry_date,mrp_paise,purchase_paise,qty_on_hand,quarantined) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [id, TENANT, BRANCH, itemId, batchNo, expiry, 10000, 6000, qty, held]);
  }
  dispenseId = randomUUID();
  raceDispenseId = randomUUID();
  noDoctorDispenseId = randomUUID();
  await asApp('INSERT INTO dispense(id,tenant_id,branch_id,patient_id,visit_id,patient_address,dispensed_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [dispenseId, TENANT, BRANCH, patientId, visitId, 'Synthetic address', PHARMACIST]);
  await asApp('INSERT INTO dispense(id,tenant_id,branch_id,patient_id,visit_id,patient_address,dispensed_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [raceDispenseId, TENANT, BRANCH, patientId, visitId, 'Synthetic address', PHARMACIST]);
  await asApp('INSERT INTO dispense(id,tenant_id,branch_id,patient_id,visit_id,patient_address,dispensed_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [noDoctorDispenseId, TENANT, BRANCH, patientId, noDoctorVisitId, 'Synthetic address', PHARMACIST]);
});

afterAll(async () => { await Promise.all([appDb.end(), admin.end()]); });

describe('O-05 lab and pharmacy invariants on real PostgreSQL', () => {
  it('locks a doctor-verified lab result against mutation', async () => {
    await asApp('UPDATE lab_result SET status=$1,verified_by=$2,verified_at=now() WHERE id=$3', ['VERIFIED', DOCTOR, labResultId]);
    expect(await errorCode(() => asApp('UPDATE lab_result SET result_value=$1 WHERE id=$2', [14, labResultId]))).toBe('42501');
  });

  it('requires critical value acknowledgement before an alert can close', async () => {
    const alerts = await asApp<{ rows: Array<{ id: string }> }>('SELECT id FROM lab_critical_alert WHERE tenant_id=$1 AND result_id=$2', [TENANT, criticalResultId]);
    expect(alerts.rows).toHaveLength(1);
    const alertId = alerts.rows[0]!.id;
    expect(await errorCode(() => asApp('UPDATE lab_critical_alert SET closed_at=now() WHERE id=$1', [alertId]))).toBe('42501');
    await asApp('UPDATE lab_critical_alert SET acknowledged_by_doctor_id=$1,acknowledged_at=now() WHERE id=$2', [DOCTOR, alertId]);
    await asApp('UPDATE lab_critical_alert SET closed_at=now() WHERE id=$1', [alertId]);
  });

  it('increments FEFO dispensing side effects, records a registered H1 doctor and blocks expired and quarantined batches', async () => {
    const lineId = randomUUID();
    await asApp('INSERT INTO dispense_line(id,tenant_id,branch_id,dispense_id,item_id,batch_id,quantity,unit_price_paise) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [lineId, TENANT, BRANCH, dispenseId, h1ItemId, okBatchId, 2, 10000]);
    const batch = await admin.query('SELECT qty_on_hand FROM pharmacy_batch WHERE id=$1', [okBatchId]);
    expect(batch.rows[0]!.qty_on_hand).toBe(3);
    const register = await admin.query('SELECT patient_name,doctor_reg_no FROM schedule_h1_register WHERE tenant_id=$1 AND dispense_line_id=$2', [TENANT, lineId]);
    expect(register.rows[0]!.patient_name).toBe('Synthetic O05 Patient');
    expect(register.rows[0]!.doctor_reg_no).toBe('SYN-ALPHA-0001');
    expect(await errorCode(() => asApp('INSERT INTO dispense_line(id,tenant_id,branch_id,dispense_id,item_id,batch_id,quantity,unit_price_paise) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [randomUUID(), TENANT, BRANCH, dispenseId, h1ItemId, expiredBatchId, 1, 10000]))).not.toBe('');
    expect(await errorCode(() => asApp('INSERT INTO dispense_line(id,tenant_id,branch_id,dispense_id,item_id,batch_id,quantity,unit_price_paise) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [randomUUID(), TENANT, BRANCH, dispenseId, h1ItemId, heldBatchId, 1, 10000]))).not.toBe('');
  });

  it('rejects Schedule H1 dispense when the prescriber has no registration number', async () => {
    expect(await errorCode(() => asApp('INSERT INTO dispense_line(id,tenant_id,branch_id,dispense_id,item_id,batch_id,quantity,unit_price_paise) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [randomUUID(), TENANT, BRANCH, noDoctorDispenseId, h1ItemId, raceBatchId, 1, 10000]))).not.toBe('');
  });

  it('locks the batch row before checking stock during dispense', async () => {
    const holder = await appDb.connect();
    let blocked: Promise<unknown>;
    try {
      await holder.query('BEGIN');
      await holder.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.branch_id',$2,true)", [TENANT, BRANCH]);
      await holder.query('SELECT qty_on_hand FROM pharmacy_batch WHERE id=$1 FOR UPDATE', [raceBatchId]);
      await holder.query('UPDATE pharmacy_batch SET qty_on_hand=1 WHERE id=$1', [raceBatchId]);
      blocked = asApp('INSERT INTO dispense_line(id,tenant_id,branch_id,dispense_id,item_id,batch_id,quantity,unit_price_paise) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [randomUUID(), TENANT, BRANCH, raceDispenseId, h1ItemId, raceBatchId, 4, 10000]).catch(error => error);
      await new Promise(resolve => setTimeout(resolve, 150));
      await holder.query('COMMIT');
    } finally {
      holder.release();
    }
    const error = await blocked!;
    expect(String((error as { message?: string }).message ?? '')).toContain('Insufficient sellable stock');
  });

  it('blocks Schedule X on teleconsult and keeps good shelf stock sellable during a patient return', async () => {
    const teleDispenseId = randomUUID();
    await asApp('INSERT INTO dispense(id,tenant_id,branch_id,patient_id,visit_id,patient_address,dispensed_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [teleDispenseId, TENANT, BRANCH, patientId, teleVisitId, 'Synthetic address', PHARMACIST]);
    expect(await errorCode(() => asApp('INSERT INTO dispense_line(id,tenant_id,branch_id,dispense_id,item_id,batch_id,quantity,unit_price_paise) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [randomUUID(), TENANT, BRANCH, teleDispenseId, xItemId, xBatchId, 1, 10000]))).not.toBe('');
    returnId = randomUUID();
    await asApp('INSERT INTO return_quarantine(id,tenant_id,branch_id,batch_id,quantity,patient_id,returned_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [returnId, TENANT, BRANCH, returnBatchId, 1, patientId, PHARMACIST, 'Synthetic patient return']);
    let batch = await admin.query('SELECT qty_on_hand,quarantined FROM pharmacy_batch WHERE id=$1', [returnBatchId]);
    expect(batch.rows[0]!.qty_on_hand).toBe(5);
    expect(batch.rows[0]!.quarantined).toBe(false);
    await asApp('UPDATE return_quarantine SET status=$1,inspected_by=$2,inspected_at=now() WHERE id=$3', ['APPROVED', PHARMACIST, returnId]);
    batch = await admin.query('SELECT qty_on_hand,quarantined FROM pharmacy_batch WHERE id=$1', [returnBatchId]);
    expect(batch.rows[0]!.qty_on_hand).toBe(6);
    expect(batch.rows[0]!.quarantined).toBe(false);
    const ledger = await admin.query("SELECT 1 FROM stock_ledger WHERE batch_id=$1 AND reason='RETURN_APPROVED' AND ref_id=$2", [returnBatchId, returnId]);
    expect(ledger.rowCount).toBe(1);
  });
});
