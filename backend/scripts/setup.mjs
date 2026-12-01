import { loadEnvFile } from 'node:process';
import { readFileSync, readdirSync } from 'node:fs';
import { createCipheriv, createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import pg from 'pg';
try { loadEnvFile('.env'); } catch { /* Containers provide environment. */ }
const test = process.argv.includes('--test');
const url = new URL(process.env.DATABASE_ADMIN_URL);
if (!['/clinic','/clinic_test'].includes(url.pathname)) throw new Error('Setup restricted to local clinic databases');
if (!['127.0.0.1','localhost','postgres'].includes(url.hostname)) throw new Error('Setup restricted to local Docker');
const admin = new pg.Client({ connectionString: url.toString() });
await admin.connect();
try {
  const password = process.env.DB_APP_PASSWORD;
  if (!/^[a-f0-9]{48}$/.test(password ?? '')) throw new Error('Run init-env first');
  const exists = await admin.query("SELECT 1 FROM pg_roles WHERE rolname='clinic_app'");
  if (!exists.rowCount) await admin.query(`CREATE ROLE clinic_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
  else await admin.query(`ALTER ROLE clinic_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
  if (test) {
    const found = await admin.query("SELECT 1 FROM pg_database WHERE datname='clinic_test'");
    if (!found.rowCount) await admin.query('CREATE DATABASE clinic_test OWNER clinic_owner');
  }
} finally { await admin.end(); }
if (test) url.pathname = '/clinic_test';
const db = new pg.Client({ connectionString: url.toString() });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query('SELECT pg_advisory_xact_lock(94101)');
  await db.query('CREATE TABLE IF NOT EXISTS schema_migration(version text PRIMARY KEY, hash text NOT NULL)');
  const migrationDir = new URL('../../database/migrations/', import.meta.url);
  const files = readdirSync(migrationDir).filter(f => /^\d{3}-.+\.sql$/.test(f)).sort();
  for (const file of files) {
    const version = file.slice(0, 3);
    const sql = readFileSync(new URL(file, migrationDir), 'utf8');
    const hash = createHash('sha256').update(sql).digest('hex');
    const migration = await db.query('SELECT hash FROM schema_migration WHERE version=$1', [version]);
    if (migration.rowCount && migration.rows[0].hash !== hash) throw new Error(`Applied migration ${file} changed: create a new migration`);
    if (!migration.rowCount) { await db.query(sql); await db.query('INSERT INTO schema_migration VALUES($1,$2)', [version, hash]); }
  }
  if (test) {
    if ((await db.query('SELECT current_database() AS name')).rows[0].name !== 'clinic_test') throw new Error('Refusing fixture reset outside clinic_test');
    await db.query('TRUNCATE tpa_claim_ledger,doctor_payout,withholding_rule,package_component,ipd_advance,ward_indent_line,ward_indent,nursing_mar,admission_bed_stay,admission,bed,ward,lab_critical_alert,lab_result,lab_order,lab_test_catalog,dispense_line,dispense,stock_ledger,return_quarantine,pharmacy_batch,pharmacy_item,webhook_inbox,refund,credit_note,payment_allocation,payment,invoice_line,invoice,document_sequence,service_catalog,tax_rule,clinical_document_addendum,clinical_document_version,clinical_document,visit,outbox_event,abdm_care_context,abha_verification,consent_event,patient_guardian_link,patient_session,patient_otp_challenge,idempotency_result,audit_event,appointment,patient,staff_session,membership,staff_user,tenant_key,branch,tenant CASCADE');
  }
  const tenants = [['10000000-0000-4000-8000-000000000001','Alpha Clinic','ALPHA'],['20000000-0000-4000-8000-000000000001','Beta Clinic','BETA']];
  for (const t of tenants) await db.query('INSERT INTO tenant(id,name,code) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING', t);
  const branches = [
    ['10000000-0000-4000-8000-000000000011',tenants[0][0],'A1','Alpha Central'],
    ['10000000-0000-4000-8000-000000000012',tenants[0][0],'A2','Alpha West'],
    ['20000000-0000-4000-8000-000000000011',tenants[1][0],'B1','Beta Central'],
  ];
  for (const b of branches) await db.query('INSERT INTO branch(id,tenant_id,code,name) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING', b);
  if (!process.env.TENANT_KEK_MASTER || process.env.TENANT_KEK_MASTER.length < 16) throw new Error('TENANT_KEK_MASTER missing');
  const masterKey = createHash('sha256').update(process.env.TENANT_KEK_MASTER).digest();
  const sealV1 = (key, aad, plaintext) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
  };
  const sealV2 = (key, aad, plaintext, keyVersion = 1) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return `v2.${keyVersion}.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
  };
  const phiAad = (tenantId, table, rowId, field, keyVersion = 1) => `${tenantId}:${table}:${rowId}:${field}:${keyVersion}`;
  const fidelius = {
    privateKey: 'AYhVZpbVeX4KS5Qm/W0+9Ye2q3rnVVGmqRICmseWni4=',
    publicKey: 'BABVt+mpRLMXiQpIfEq6bj8hlXsdtXIxLsspmMgLNI1SR5mHgDVbjHO2A+U4QlMddGzqyEidzm1AkhtSxSO2Ahg=',
    nonce: 'lmXgblZwotx+DfBgKJF0lZXtAXgBEYr5khh79Zytr2Y=',
  };
  for (const t of tenants) {
    const dek = randomBytes(32);
    const encryptedDek = sealV1(masterKey, t[0], dek);
    const encryptedFideliusKey = sealV2(dek, phiAad(t[0], 'tenant_key', '1', 'fidelius_private_key', 1), Buffer.from(fidelius.privateKey, 'utf8'), 1);
    await db.query(`INSERT INTO tenant_key(tenant_id,key_version,encrypted_dek,kek_version,fidelius_private_key,fidelius_private_key_encrypted,fidelius_public_key,fidelius_nonce,active)
      VALUES($1,1,$2,1,NULL,$3,$4,$5,true) ON CONFLICT(tenant_id,key_version) DO UPDATE SET encrypted_dek=EXCLUDED.encrypted_dek,
      kek_version=EXCLUDED.kek_version,fidelius_private_key=NULL,fidelius_private_key_encrypted=EXCLUDED.fidelius_private_key_encrypted,
      fidelius_public_key=EXCLUDED.fidelius_public_key,fidelius_nonce=EXCLUDED.fidelius_nonce,active=true`,
      [t[0],encryptedDek,encryptedFideliusKey,fidelius.publicKey,fidelius.nonce]);
  }
  const staff = [
    ['10000000-0000-4000-8000-000000000101','reception@alpha.test','Alpha reception','reception',null],
    ['10000000-0000-4000-8000-000000000102','doctor@alpha.test','Dr. Synthetic Alpha','doctor','SYN-ALPHA-0001'],
    ['10000000-0000-4000-8000-000000000103','doctor2@alpha.test','Dr. Synthetic Beta','doctor','SYN-ALPHA-0002'],
    ['10000000-0000-4000-8000-000000000104','billing@alpha.test','Alpha billing','billing',null],
    ['10000000-0000-4000-8000-000000000105','lab@alpha.test','Alpha lab technician','lab_tech',null],
    ['10000000-0000-4000-8000-000000000106','pharmacist@alpha.test','Alpha pharmacist','pharmacist',null],
    ['10000000-0000-4000-8000-000000000107','nurse@alpha.test','Alpha nurse','nurse',null],
    ['10000000-0000-4000-8000-000000000108','admin@alpha.test','Alpha clinic admin','admin',null],
    ['20000000-0000-4000-8000-000000000101','reception@beta.test','Beta reception','reception',null],
    ['20000000-0000-4000-8000-000000000102','doctor@beta.test','Dr. Synthetic Beta','doctor','SYN-BETA-0001'],
    ['20000000-0000-4000-8000-000000000108','admin@beta.test','Beta clinic admin','admin',null],
  ];
  if (!process.env.DEMO_PASSWORD || process.env.DEMO_PASSWORD.length < 16) throw new Error('Demo password missing');
  for (const [id,email,name,role,regNo] of staff) {
    const salt = randomBytes(16).toString('hex');
    const hash = `${salt}:${scryptSync(process.env.DEMO_PASSWORD,salt,64).toString('hex')}`;
    await db.query('INSERT INTO staff_user(id,email,display_name,password_hash,reg_no) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET reg_no=COALESCE(staff_user.reg_no,EXCLUDED.reg_no)',[id,email,name,hash,regNo]);
    for (const b of branches.filter(b => b[1][0] === id[0])) await db.query('INSERT INTO membership VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[b[1],b[0],id,role]);
  }
  const doctorSpecialties = [
    ['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000102','CARDIOLOGY',true,'10000000-0000-4000-8000-000000000108'],
    ['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000102','CARDIOLOGY',true,'10000000-0000-4000-8000-000000000108'],
    ['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000103','ENDOCRINOLOGY',true,'10000000-0000-4000-8000-000000000108'],
    ['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000103','ENDOCRINOLOGY',true,'10000000-0000-4000-8000-000000000108'],
    ['20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000011','20000000-0000-4000-8000-000000000102','DERMATOLOGY',true,'20000000-0000-4000-8000-000000000108'],
  ];
  for (const assignment of doctorSpecialties) await db.query(`INSERT INTO doctor_specialty
    (tenant_id,branch_id,doctor_id,specialty_code,is_primary,verification_status,captured_by)
    VALUES($1,$2,$3,$4,$5,'LOCAL_CAPTURE',$6) ON CONFLICT(tenant_id,branch_id,doctor_id,specialty_code)
    DO UPDATE SET is_primary=EXCLUDED.is_primary,verification_status='LOCAL_CAPTURE',captured_by=EXCLUDED.captured_by`,assignment);
  // Non-login system actor for signed provider-webhook audit rows.
  const systemId = '00000000-0000-4000-8000-000000000000';
  const systemSalt = randomBytes(16).toString('hex');
  await db.query('INSERT INTO staff_user(id,email,display_name,password_hash,active) VALUES($1,$2,$3,$4,false) ON CONFLICT(id) DO UPDATE SET active=false',
    [systemId,'system@clinic.local','System (provider webhook)',`${systemSalt}:${scryptSync(randomBytes(18).toString('hex'),systemSalt,64).toString('hex')}`]);
  // Effective-dated GST fixtures and server-side price list (synthetic amounts in paise).
  const services = [
    ['CONS_OPD','9993','OPD consultation',0,false,50000],
    ['LAB_OPD','9993','OPD diagnostic lab',0,false,30000],
    ['MED_RETAIL_5','3004','Retail medicine (5%)',500,true,10000],
    ['MED_LIFE_SAVING_0','3004','Life-saving medicine (nil)',0,false,20000],
    ['COSMETIC_18','9997','Cosmetic procedure (18%)',1800,true,100000],
    ['IPD_ROOM_NON_ICU_EXEMPT','9993','IPD non-ICU room rent (<= 5000/day exempt)',0,false,250000],
    ['IPD_ROOM_NON_ICU_5','9993','IPD non-ICU room rent (> 5000/day 5% GST no ITC)',500,false,650000],
    ['IPD_ROOM_ICU','9993','IPD ICU/CCU/NICU room rent (exempt)',0,false,1200000],
    ['IPD_PHARMA_COMPOSITE','9993','IPD composite ward pharmacy supply (exempt)',0,false,10000],
  ];
  for (const t of tenants) for (const [code,sac,description,rateBps,itc,price] of services) {
    await db.query(`INSERT INTO tax_rule(id,tenant_id,code,sac_hsn,description,rate_bps,itc_eligible,effective_from)
      VALUES($1,$2,$3,$4,$5,$6,$7,'2025-09-22') ON CONFLICT(tenant_id,code) DO NOTHING`,[randomUUID(),t[0],code,sac,description,rateBps,itc]);
    await db.query(`INSERT INTO service_catalog(id,tenant_id,code,description,tax_rule_code,default_price_paise)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,code) DO NOTHING`,[randomUUID(),t[0],code,description,code,price]);
  }
  const packageComponents = [
    ['ROOM','Daycare room stay component','9993','IPD_ROOM_NON_ICU_EXEMPT',300000],
    ['OT','Operating theatre charges','9993','CONS_OPD',450000],
    ['SURGEON','Surgeon fee component','9993','CONS_OPD',200000],
    ['RETAIL_CONSUMABLE','Retail medical consumables (5% GST)','3004','MED_RETAIL_5',50000],
  ];
  for (const t of tenants) {
    const tenantKey = t[0][0] === '1' ? '1' : '2';
    await db.query(`INSERT INTO withholding_rule(id,tenant_id,code,section_code,description,rate_bps,effective_from)
      VALUES($1,$2,$3,$4,$5,$6,'2025-09-22') ON CONFLICT(tenant_id,code) DO NOTHING`,
      [randomUUID(),t[0],'TDS_194J_PRO','194J','Professional fee TDS Sec 194J (10%)',1000]);
    await db.query(`INSERT INTO service_catalog(id,tenant_id,code,description,tax_rule_code,default_price_paise)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,code) DO NOTHING`,
      [randomUUID(),t[0],'PKG_DAYCARE_OT','Daycare OT surgical package','IPD_ROOM_NON_ICU_EXEMPT',1000000]);
    for (let i = 0; i < packageComponents.length; i += 1) {
      const [itemType,description,sacHsn,taxRuleCode,allocatedPaise] = packageComponents[i];
      const compId = `90000000-0000-4000-8000-000000000${tenantKey}0${i + 1}`;
      await db.query(`INSERT INTO package_component(id,tenant_id,package_code,item_type,description,sac_hsn,tax_rule_code,allocated_amount_paise)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
        [compId,t[0],'PKG_DAYCARE_OT',itemType,description,sacHsn,taxRuleCode,allocatedPaise]);
    }
  }
  const wards = [
    ['GEN','General Ward','GENERAL',250000,'GEN-01'],
    ['DLX','Deluxe Ward','DELUXE',650000,'DLX-01'],
    ['ICU','ICU Ward','ICU',1200000,'ICU-01'],
  ];
  for (const [branchId,tenantId] of [branches[0],branches[2]]) {
    const branchKey = tenantId[0] === '1' ? '1' : '2';
    for (let i = 0; i < wards.length; i += 1) {
      const [code,name,wardType,tariff,bedCode] = wards[i];
      const wardId = `70000000-0000-4000-8000-000000000${branchKey}0${i + 1}`;
      const bedId = `80000000-0000-4000-8000-000000000${branchKey}0${i + 1}`;
      await db.query(`INSERT INTO ward(id,tenant_id,branch_id,code,name,ward_type,daily_tariff_paise)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(tenant_id,branch_id,code) DO NOTHING`,
        [wardId,tenantId,branchId,code,name,wardType,tariff]);
      await db.query(`INSERT INTO bed(id,tenant_id,branch_id,ward_id,bed_code)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,branch_id,bed_code) DO NOTHING`,
        [bedId,tenantId,branchId,wardId,bedCode]);
    }
  }
  const labTests = [
    ['GLU-FASTING','2344-0','Synthetic fasting glucose','Blood',60,null,120,'mg/dL','70-99'],
  ];
  for (const t of tenants) for (const [code,loinc,name,sampleType,tat,low,high,unit,range] of labTests) {
    const id = `40000000-0000-4000-8000-00000000000${t[0][0] === '1' ? '1' : '2'}`;
    await db.query(`INSERT INTO lab_test_catalog(id,tenant_id,code,loinc_code,name,sample_type,tat_target_minutes,critical_low,critical_high,unit,ref_range_text)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(tenant_id,code) DO NOTHING`,[id,t[0],code,loinc,name,sampleType,tat,low,high,unit,range]);
  }
  const pharmacyItems = [
    ['0','SYN-PARA','Paracetamol','Synthetic Paracetamol','3004','MED_RETAIL_5','OTC',10],
    ['1','SYN-ALPRA','Alprazolam','Synthetic Alprazolam','3004','MED_RETAIL_5','H1',5],
  ];
  for (const t of tenants) for (const [slot,sku,generic,brand,hsn,taxRule,schedule,reorder] of pharmacyItems) {
    const id = `50000000-0000-4000-8000-0000000000${slot}${t[0][0] === '1' ? '1' : '2'}`;
    await db.query(`INSERT INTO pharmacy_item(id,tenant_id,sku,generic_name,brand_name,hsn_code,tax_rule_code,schedule_class,reorder_level)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(tenant_id,sku) DO NOTHING`,[id,t[0],sku,generic,brand,hsn,taxRule,schedule,reorder]);
  }
  const alpha = tenants[0][0];
  const alphaBranch = branches[0][0];
  const itemId = '50000000-0000-4000-8000-000000000001';
  const h1ItemId = '50000000-0000-4000-8000-000000000011';
  const batches = [
    ['60000000-0000-4000-8000-000000000001',itemId,'O05-API-A','2028-12-31',10000,5000,10,false],
    ['60000000-0000-4000-8000-000000000002',itemId,'O05-API-EXP','2020-01-01',10000,5000,5,false],
    ['60000000-0000-4000-8000-000000000003',itemId,'O05-API-Q','2028-06-30',10000,5000,5,true],
    ['60000000-0000-4000-8000-000000000011',h1ItemId,'S3-H1-A','2028-12-31',10000,5000,10,false],
  ];
  for (const [id,batchItemId,batchNo,expiry,mrp,purchase,qty,quarantined] of batches) {
    await db.query(`INSERT INTO pharmacy_batch(id,tenant_id,branch_id,item_id,batch_no,expiry_date,mrp_paise,purchase_paise,qty_on_hand,quarantined)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(tenant_id,branch_id,item_id,batch_no) DO NOTHING`,[id,alpha,alphaBranch,batchItemId,batchNo,expiry,mrp,purchase,qty,quarantined]);
  }
  // Stable synthetic outpatient fixture and draft bill; no real patient data or contact details.
  const samplePatient='30000000-0000-4000-8000-000000000001';
  const sampleVisit='31000000-0000-4000-8000-000000000001';
  const sampleInvoice='32000000-0000-4000-8000-000000000001';
  await db.query(`INSERT INTO patient(id,tenant_id,uhid,name,gender) VALUES($1,$2,'ALPHA-DEMO-0001','Synthetic Demo Patient','unknown') ON CONFLICT(id) DO NOTHING`,[samplePatient,alpha]);
  await db.query(`INSERT INTO visit(id,tenant_id,branch_id,patient_id,doctor_id,service_date,token_no,state)
    SELECT $1,$2,$3,$4,'10000000-0000-4000-8000-000000000102',d.service_date,d.next_token,'COMPLETED'
    FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS service_date,
      COALESCE(MAX(token_no),0)+1 AS next_token FROM visit WHERE tenant_id=$2 AND branch_id=$3
      AND service_date=(now() AT TIME ZONE 'Asia/Kolkata')::date) d ON CONFLICT(id) DO NOTHING`,[sampleVisit,alpha,alphaBranch,samplePatient]);
  await db.query(`INSERT INTO invoice(id,tenant_id,branch_id,visit_id,patient_id,status,subtotal_paise,tax_paise,total_paise,invoice_type)
    VALUES($1,$2,$3,$4,$5,'DRAFT',50000,0,50000,'OPD') ON CONFLICT(id) DO NOTHING`,[sampleInvoice,alpha,alphaBranch,sampleVisit,samplePatient]);
  await db.query(`INSERT INTO invoice_line(id,tenant_id,branch_id,invoice_id,service_code,description,sac_hsn,quantity,unit_price_paise,tax_rate_bps,line_subtotal_paise,line_tax_paise,line_total_paise)
    VALUES('33000000-0000-4000-8000-000000000001',$1,$2,$3,'CONS_OPD','Synthetic OPD consultation','9993',1,50000,0,50000,0,50000) ON CONFLICT(id) DO NOTHING`,[alpha,alphaBranch,sampleInvoice]);
  await db.query('COMMIT');
  console.log(`Migrated and seeded ${test ? 'clinic_test (isolated fixtures reset)' : 'clinic (existing data preserved)'}.`);
} catch (e) { await db.query('ROLLBACK'); throw e; }
finally { await db.end(); }
