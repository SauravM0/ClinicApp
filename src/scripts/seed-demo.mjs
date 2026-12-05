import { loadEnvFile } from 'node:process';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';

try { loadEnvFile('.env'); } catch { /* Containers provide environment. */ }

const url = new URL(process.env.DATABASE_ADMIN_URL ?? '');
if (url.pathname !== '/clinic') {
  throw new Error('seed-demo.mjs is restricted to the local /clinic database');
}

const db = new pg.Client({ connectionString: url.toString() });
await db.connect();

try {
  await db.query('BEGIN');
  const alphaTenant = '10000000-0000-4000-8000-000000000001';
  const alphaBranch = '10000000-0000-4000-8000-000000000011';

  await db.query(
    `INSERT INTO clinic_config(tenant_id,branch_id,legal_name,gstin,address,phone,upi_vpa,invoice_footer,default_slot_minutes)
     VALUES($1,$2,'Alpha Multispeciality Clinic','27AAACA1234A1Z5','12 Wellness Avenue, Pune 411001','+912025550100','alpha.clinic@upi','Synthetic local clinic prototype · Subject to Pune jurisdiction.',15)
     ON CONFLICT(tenant_id,branch_id) DO NOTHING`,
    [alphaTenant, alphaBranch],
  );

  const extraLabTests = [
    ['CBC-PANEL', '58410-2', 'Complete Blood Count (CBC)', 'EDTA Blood', 90, 7.0, 20.0, 'g/dL', '12.0-16.0'],
    ['HBA1C', '4548-4', 'Glycated Hemoglobin (HbA1c)', 'EDTA Blood', 120, null, 10.0, '%', '4.0-5.6'],
    ['CREATININE', '2160-0', 'Serum Creatinine', 'Serum', 90, null, 4.0, 'mg/dL', '0.6-1.2'],
    ['TSH-ULTRA', '3016-3', 'Thyroid Stimulating Hormone (TSH)', 'Serum', 180, 0.1, 20.0, 'mIU/L', '0.4-4.5'],
  ];
  for (const [code, loinc, name, sampleType, tat, low, high, unit, range] of extraLabTests) {
    const id = randomUUID();
    await db.query(
      `INSERT INTO lab_test_catalog(id,tenant_id,code,loinc_code,name,sample_type,tat_target_minutes,critical_low,critical_high,unit,ref_range_text)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(tenant_id,code) DO NOTHING`,
      [id, alphaTenant, code, loinc, name, sampleType, tat, low, high, unit, range],
    );
  }

  const extraPharmacy = [
    ['SYN-AMOX-500', 'Amoxicillin 500mg', 'Synthetic Mox 500', '3004', 'MED_RETAIL_5', 'H', 15, 'AMOX-2027A', '2027-11-30', 12000, 7500, 40],
    ['SYN-MET-500', 'Metformin 500mg', 'Synthetic Glycomet 500', '3004', 'MED_RETAIL_5', 'H', 20, 'MET-2028A', '2028-09-30', 4500, 2500, 60],
    ['SYN-CET-10', 'Cetirizine 10mg', 'Synthetic Okacet 10', '3004', 'MED_RETAIL_5', 'OTC', 20, 'CET-2028B', '2028-08-31', 2500, 1200, 50],
  ];
  for (const [sku, generic, brand, hsn, taxRule, schedule, reorder, batchNo, expiry, mrp, purchase, qty] of extraPharmacy) {
    await db.query(
      `INSERT INTO pharmacy_item(id,tenant_id,sku,generic_name,brand_name,hsn_code,tax_rule_code,schedule_class,reorder_level)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(tenant_id,sku) DO NOTHING`,
      [randomUUID(), alphaTenant, sku, generic, brand, hsn, taxRule, schedule, reorder],
    );
    const item = (await db.query('SELECT id FROM pharmacy_item WHERE tenant_id=$1 AND sku=$2', [alphaTenant, sku])).rows[0];
    if (item) {
      await db.query(
        `INSERT INTO pharmacy_batch(id,tenant_id,branch_id,item_id,batch_no,expiry_date,mrp_paise,purchase_paise,qty_on_hand)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(tenant_id,branch_id,item_id,batch_no) DO NOTHING`,
        [randomUUID(), alphaTenant, alphaBranch, item.id, batchNo, expiry, mrp, purchase, qty],
      );
    }
  }

  // Ensure realistic baseline service catalog additions for lab & procedure billing.
  const extraServices = [
    ['LAB_CBC', '9993', 'Complete Blood Count Panel', 0, false, 45000],
    ['LAB_HBA1C', '9993', 'HbA1c Diagnostic Assay', 0, false, 60000],
    ['PROC_ECG', '9993', '12-Lead ECG Investigation', 0, false, 35000],
  ];
  for (const [code, sac, desc, rateBps, itc, price] of extraServices) {
    await db.query(
      `INSERT INTO tax_rule(id,tenant_id,code,sac_hsn,description,rate_bps,itc_eligible,effective_from)
       VALUES($1,$2,$3,$4,$5,$6,$7,'2025-09-22') ON CONFLICT(tenant_id,code) DO NOTHING`,
      [randomUUID(), alphaTenant, code, sac, desc, rateBps, itc],
    );
    await db.query(
      `INSERT INTO service_catalog(id,tenant_id,code,description,tax_rule_code,default_price_paise)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,code) DO NOTHING`,
      [randomUUID(), alphaTenant, code, desc, code, price],
    );
  }

  await db.query('COMMIT');
  console.log(`Seeded rich synthetic demo catalog (${createHash('sha256').update(alphaTenant).digest('hex').slice(0, 8)}).`);
} catch (e) {
  await db.query('ROLLBACK');
  throw e;
} finally {
  await db.end();
}
