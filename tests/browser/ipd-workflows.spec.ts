import { expect, test } from '../../src/node_modules/@playwright/test';

const admissionId = '00000000-0000-4000-8000-000000000101';
const claimId = '00000000-0000-4000-8000-000000000202';
const indentId = '00000000-0000-4000-8000-000000000303';
const invoiceRow = (number: number) => ({
  id: `synthetic-invoice-${number}`,
  visit_id: null,
  admission_id: null,
  invoice_type: 'OPD',
  status: 'FINALIZED',
  invoice_no: `INV-${String(number).padStart(3, '0')}`,
  subtotal_paise: 10000,
  tax_paise: 0,
  total_paise: 10000,
  paid_paise: 0,
  version: 1,
  created_at: '2026-12-02T08:00:00.000Z',
  finalized_at: null,
  patient_name: `Synthetic invoice patient ${number}`,
  uhid: `SYN-INV-${number}`,
  token_no: null,
});
const admission = (status: string) => ({
  id: admissionId,
  patient_id: '00000000-0000-4000-8000-000000000401',
  doctor_id: '00000000-0000-4000-8000-000000000402',
  visit_id: null,
  current_bed_id: '00000000-0000-4000-8000-000000000403',
  status,
  admission_reason: 'Synthetic fixture',
  is_mlc: false,
  admitted_at: '2026-12-01T08:00:00.000Z',
  clinically_discharged_at: null,
  discharged_at: null,
  discharge_summary: null,
  version: 1,
  patient_name: 'Synthetic IPD Patient',
  uhid: 'SYN-26-0000001',
  doctor_name: 'Dr. Synthetic',
  bed_code: 'B-01',
  bed_status: 'OCCUPIED',
  ward_code: 'GEN',
  ward_name: 'General',
  ward_type: 'GENERAL',
  daily_tariff_paise: 250000,
  bed_stays: [],
});

test('multi-portal IPD ward stock, TPA claims, branch modules, pharmacy receipt and pagination', async ({ page }) => {
  let indentRows: Record<string, unknown>[] = [];
  let claimRows: Record<string, unknown>[] = [];
  let pharmacyBatchRows: Record<string, unknown>[] = [];
  const invoiceRows = Array.from({ length: 101 }, (_, index) => invoiceRow(index + 1));
  const moduleRows = [
    { module_key: 'LAB', enabled: true, config_version: 0, updated_at: null },
    { module_key: 'PHARMACY', enabled: true, config_version: 0, updated_at: null },
    { module_key: 'IPD', enabled: true, config_version: 0, updated_at: null },
  ];
  let admissionStatus = 'ADMITTED';
  const requests: { path: string; query: string; body: Record<string, unknown>; idempotencyKey: string | null }[] = [];

  await page.route('http://localhost:4100/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    let body: Record<string, unknown> = {};
    try {
      const parsed = req.postDataJSON();
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      /* GET or empty request */
    }
    requests.push({
      path,
      query: url.searchParams.toString(),
      body,
      idempotencyKey: req.headers()['idempotency-key'] ?? null,
    });
    const json = (data: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    const pageJson = (data: unknown, offset: number, total: number) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'Access-Control-Expose-Headers': 'X-Total-Count, X-Next-Offset, X-Limit, X-Offset',
          'X-Total-Count': String(total),
          'X-Limit': '100',
          'X-Offset': String(offset),
          ...(offset + 100 < total ? { 'X-Next-Offset': String(offset + 100) } : {}),
        },
        body: JSON.stringify(data),
      });

    if (path === '/health') return json({ status: 'ok', mode: 'local-synthetic-prototype' });
    if (path === '/auth/login') return json({ token: 'synthetic-session' });
    if (path === '/auth/logout') return json({ ok: true });
    if (path === '/context') return json({ clinic: 'Synthetic Clinic', branch: 'Alpha', branch_code: 'A1', role: 'admin', user_id: 'synthetic-admin' });
    if (path === '/analytics/overview') return json({ patients: 1, visits_today: 0, appointments_today: 0, lab_orders_today: 0, invoices: 101, billed_paise: 1010000, collected_paise: 0 });
    if (path === '/invoices' && method === 'GET') {
      const offset = Number(url.searchParams.get('offset') ?? 0);
      return pageJson(invoiceRows.slice(offset, offset + 100), offset, invoiceRows.length);
    }
    if (
      path === '/patients' ||
      path === '/doctors' ||
      path === '/appointments' ||
      path === '/audit' ||
      path === '/visits' ||
      path === '/billing/services' ||
      path === '/lab/catalog' ||
      path === '/lab/orders' ||
      path === '/lab/critical-alerts' ||
      path === '/pharmacy/returns' ||
      path === '/pharmacy/schedule-h1'
    ) {
      return json([]);
    }
    if (path === '/pharmacy/items') return json([{ id: 'item-1', sku: 'SYN-PARA', brand_name: 'Synthetic paracetamol', schedule_class: 'OTC' }]);
    if (path === '/pharmacy/batches' && method === 'GET') return json(pharmacyBatchRows);
    if (path === '/pharmacy/batches' && method === 'POST') {
      pharmacyBatchRows = [{ id: 'synthetic-batch', sku: String(body.sku), batch_no: String(body.batch_no), expiry_date: String(body.expiry_date), qty_on_hand: Number(body.quantity), quarantined: false }];
      return json(pharmacyBatchRows[0]);
    }
    if (path === '/ipd/wards' || path === '/ipd/beds') return json([]);
    if (path === '/modules' && method === 'GET') return json(moduleRows);
    if (path.startsWith('/admin/modules/') && method === 'POST') {
      const moduleKey = path.split('/').pop()!;
      const item = moduleRows.find(row => row.module_key === moduleKey)!;
      item.enabled = Boolean(body.enabled);
      item.config_version = Number(item.config_version) + 1;
      return json(item);
    }
    if (path === '/ipd/admissions') return json([admission(admissionStatus)]);
    if (path === `/ipd/admissions/${admissionId}/indents` && method === 'GET') return json(indentRows);
    if (path === `/ipd/admissions/${admissionId}/indents` && method === 'POST') {
      indentRows = [{ id: indentId, sku: 'SYN-PARA', brand_name: 'Synthetic paracetamol', quantity: 3, returned_qty: 0, status: 'ISSUED', created_at: '2026-12-02T08:00:00.000Z', lines: [{ batch_id: '00000000-0000-4000-8000-000000000501', quantity: 3, returned_qty: 0, unit_price_paise: 1250 }] }];
      return json(indentRows[0]);
    }
    if (path === `/ipd/indents/${indentId}/return`) {
      const indent = indentRows[0];
      indent.returned_qty = Number(indent.returned_qty) + Number(body.quantity);
      return json(indent);
    }
    if (path === `/ipd/indents/${indentId}/clear`) {
      indentRows[0].status = 'CLEARED';
      return json(indentRows[0]);
    }
    if (path === `/ipd/admissions/${admissionId}/claims` && method === 'GET') return json(claimRows);
    if (path === `/ipd/admissions/${admissionId}/tpa-submit`) {
      claimRows = [{ id: claimId, insurer_name: body.insurer_name, policy_no: body.policy_no, claim_use: body.claim_use, status: 'SUBMITTED', claimed_paise: 125000, approved_paise: null, copay_paise: null, disallowed_paise: null, net_settled_paise: null, tds_194j_paise: null, utr_no: null, created_at: '2026-12-02T08:00:00.000Z' }];
      return json(claimRows[0]);
    }
    if (path === `/ipd/claims/${claimId}/adjudicate`) {
      Object.assign(claimRows[0], { status: body.decision, approved_paise: body.approved_paise, copay_paise: body.copay_paise, disallowed_paise: body.disallowed_paise });
      return json(claimRows[0]);
    }
    if (path === `/ipd/claims/${claimId}/settle`) {
      Object.assign(claimRows[0], { status: 'SETTLED', utr_no: body.utr_no, net_settled_paise: body.net_settled_paise, tds_194j_paise: body.tds_194j_paise });
      admissionStatus = 'BILL_SETTLED';
      return json(claimRows[0]);
    }
    if (path === `/ipd/admissions/${admissionId}/discharge-complete`) {
      admissionStatus = 'DISCHARGED';
      return json(admission('DISCHARGED'));
    }
    return json({});
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('admin@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'Command Hub' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Platform & observability readiness' })).toBeVisible();
  await expect(page.locator('.pill-ok', { hasText: 'OK' }).first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Command Hub' })).toBeVisible();

  await page.goto('/medical/ward-stock');
  await page.getByRole('heading', { name: 'IPD Ward Stock' }).waitFor();
  await page.locator('select[name="sku"]').selectOption('SYN-PARA');
  await page.locator('input[name="quantity"]').fill('3');
  await page.getByRole('button', { name: 'Issue ward stock' }).click();
  await expect(page.getByRole('status')).toContainText('Issued 3 × SYN-PARA');
  expect(requests.find(r => r.path === `/ipd/admissions/${admissionId}/indents` && Object.keys(r.body).length > 0)?.body).toEqual({ sku: 'SYN-PARA', quantity: 3 });
  await page.getByLabel('Return quantity for SYN-PARA').fill('1');
  await page.getByRole('button', { name: 'Record return' }).click();
  await expect(page.getByRole('status')).toContainText('Recorded return of 1 × SYN-PARA');
  expect(requests.find(r => r.path === `/ipd/indents/${indentId}/return`)?.body).toEqual({ quantity: 1 });

  await page.goto('/reception/billing');
  await page.locator('input[name="insurer_name"]').fill('Synthetic payer');
  await page.locator('input[name="policy_no"]').fill('POLICY-001');
  await page.locator('select[name="claim_use"]').selectOption('claim');
  await page.getByRole('button', { name: 'Prepare claim bundle' }).click();
  await expect(page.getByRole('status')).toContainText('No external payer gateway was contacted');
  await page.getByLabel('Approved (₹)').fill('1200.00');
  await page.getByLabel('Copay (₹)').fill('50.00');
  await page.getByRole('button', { name: 'Record adjudication' }).click();
  await expect(page.getByText('APPROVED', { exact: true }).first()).toBeVisible();
  await page.getByLabel('UTR / settlement reference').fill('UTR-SYN-001');
  await page.getByLabel('Net received (₹)').fill('1200.00');
  await page.getByRole('button', { name: 'Record insurer settlement' }).click();
  await expect(page.getByText(/Settled · UTR UTR-SYN-001/)).toBeVisible();
  expect(requests.find(r => r.path === `/ipd/claims/${claimId}/settle`)?.body).toMatchObject({ utr_no: 'UTR-SYN-001', net_settled_paise: 120000, tds_194j_paise: 0 });

  await page.goto('/reception/ipd');
  const row = page.locator('article.card').filter({ hasText: 'Synthetic IPD Patient' }).first();
  await row.getByRole('button', { name: 'Complete physical discharge' }).click();
  await expect(row.getByText('DISCHARGED', { exact: true })).toBeVisible();

  await page.goto('/admin/modules');
  await page.getByRole('button', { name: 'Disable LAB' }).click();
  await expect(page.locator('tr').filter({ hasText: 'LAB' }).getByText('DISABLED')).toBeVisible();
  expect(requests.find(r => r.path === '/admin/modules/LAB')?.body).toEqual({ enabled: false, expected_version: 0 });
  await page.goto('/doctor');
  await expect(page.getByRole('link', { name: 'Lab Review' })).toHaveCount(0);

  await page.goto('/medical/inventory');
  const receiptCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Receive pharmacy stock' }) });
  await receiptCard.locator('select[name="sku"]').selectOption('SYN-PARA');
  await receiptCard.locator('input[name="batch_no"]').fill('GITHUB-DEMO-01');
  await receiptCard.locator('input[name="expiry_date"]').fill('2028-06-30');
  await receiptCard.locator('input[name="mrp"]').fill('12.50');
  await receiptCard.locator('input[name="purchase"]').fill('9.75');
  await receiptCard.locator('input[name="quantity"]').fill('24');
  await receiptCard.getByRole('button', { name: 'Receive stock' }).click();
  await expect(page.getByRole('status')).toContainText('Received 24 units into batch GITHUB-DEMO-01');
  const receipt = requests.find(r => r.path === '/pharmacy/batches' && Object.keys(r.body).length > 0);
  expect(receipt?.body).toEqual({ sku: 'SYN-PARA', batch_no: 'GITHUB-DEMO-01', expiry_date: '2028-06-30', mrp_paise: 1250, purchase_paise: 975, quantity: 24 });
  expect(receipt?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/i);
  await expect(page.locator('tbody tr').filter({ hasText: 'GITHUB-DEMO-01' })).toContainText('24');

  await page.goto('/reception/billing');
  await expect(page.getByText('Showing 100 of 101 invoices')).toBeVisible();
  await expect(page.locator('tbody tr').filter({ hasText: 'INV-101' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Load next 100 invoices' }).click();
  await expect(page.locator('tbody tr').filter({ hasText: 'INV-101' })).toBeVisible();
  expect(requests.find(r => r.path === '/invoices' && r.query.includes('offset=100'))?.query).toContain('limit=100');

  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/lab/orders');
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();
});

test('all five role portals route cleanly, perform domain actions, and fit mobile viewports', async ({ page }) => {
  let activeRole = 'reception';
  const patient = { id: '11111111-1111-4111-8111-111111111111', uhid: 'SYN-26-0001001', name: 'Synthetic Portal Patient', dob: '1995-04-12', gender: 'female' };
  const doctor = { id: '22222222-2222-4222-8222-222222222222', display_name: 'Dr. Synthetic Alpha', reg_no: 'SYN-ALPHA-0001' };
  const visit = {
    id: '33333333-3333-4333-8333-333333333333',
    patient_id: patient.id,
    token_no: 7,
    state: 'WAITING_DOCTOR',
    version: 1,
    service_date: '2026-12-03',
    doctor_id: doctor.id,
    patient_name: patient.name,
    uhid: patient.uhid,
    doctor_name: doctor.display_name,
  };
  let draftDoc: { id: string; status: string; current_version: number; signed_version_id: string | null } | null = null;
  let draftBody: { content: Record<string, unknown>; content_hash: string; version: number; signed: boolean } | null = null;
  const labOrder = {
    id: '44444444-4444-4444-8444-444444444444',
    patient_id: patient.id,
    test_code: 'GLU-FASTING',
    test_name: 'Fasting Glucose',
    status: 'ORDERED',
    sla: 'ON_TRACK',
    result_value: null as number | null,
    result_text: null as string | null,
    is_critical: false,
    patient_name: patient.name,
  };

  await page.route('http://localhost:4100/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    let body: Record<string, unknown> = {};
    try {
      const parsed = req.postDataJSON();
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      /* GET or empty request */
    }
    const json = (data: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });

    if (path === '/auth/login') {
      const email = String(body.email ?? '');
      if (email.startsWith('doctor')) activeRole = 'doctor';
      else if (email.startsWith('lab')) activeRole = 'lab_tech';
      else if (email.startsWith('pharmacist')) activeRole = 'pharmacist';
      else if (email.startsWith('admin')) activeRole = 'admin';
      else activeRole = 'reception';
      return json({ token: `token-${activeRole}` });
    }
    if (path === '/auth/logout') return json({ ok: true });
    if (path === '/context') return json({ clinic: 'Synthetic Clinic', branch: 'Alpha', branch_code: 'A1', role: activeRole, user_id: `user-${activeRole}` });
    if (path === '/modules') return json([{ module_key: 'LAB', enabled: true, config_version: 0, updated_at: null }, { module_key: 'PHARMACY', enabled: true, config_version: 0, updated_at: null }, { module_key: 'IPD', enabled: true, config_version: 0, updated_at: null }]);
    if (path === '/analytics/overview') return json({ patients: 1, visits_today: 1, appointments_today: 0, lab_orders_today: 1, invoices: 0, billed_paise: 0, collected_paise: 0 });
    if (path === '/patients') return json([patient]);
    if (path === '/doctors') return json([doctor]);
    if (path === '/appointments' || path === '/audit' || path === '/billing/services' || path === '/invoices' || path === '/ipd/wards' || path === '/ipd/beds' || path === '/ipd/admissions' || path === '/lab/critical-alerts' || path === '/pharmacy/returns' || path === '/pharmacy/schedule-h1') return json([]);
    if (path === '/visits') return json([visit]);
    if (path === `/visits/${visit.id}`) return json({ ...visit, document: draftDoc, draft: draftBody });
    if (path === `/visits/${visit.id}/transitions`) {
      visit.state = String(body.target_state);
      visit.version += 1;
      return json(visit);
    }
    if (path === `/visits/${visit.id}/draft` && method === 'PUT') {
      draftDoc = { id: '55555555-5555-4555-8555-555555555555', status: 'DRAFT', current_version: 1, signed_version_id: null };
      draftBody = { content: body, content_hash: 'abc123def456', version: 1, signed: false };
      return json({ document_id: draftDoc.id, version: 1, content_hash: draftBody.content_hash });
    }
    if (path === '/lab/catalog') return json([{ id: 'cat-1', code: 'GLU-FASTING', name: 'Fasting Glucose', tat_target_minutes: 90, unit: 'mg/dL' }]);
    if (path === '/lab/orders' && method === 'GET') return json([labOrder]);
    if (path === `/lab/orders/${labOrder.id}/sample`) { labOrder.status = 'SAMPLE_COLLECTED'; return json(labOrder); }
    if (path === `/lab/orders/${labOrder.id}/process`) { labOrder.status = 'IN_PROCESS'; return json(labOrder); }
    if (path === `/lab/orders/${labOrder.id}/result`) { labOrder.status = 'RESULT_DRAFT'; labOrder.result_value = Number(body.result_value); return json(labOrder); }
    if (path === `/lab/orders/${labOrder.id}/verify`) { labOrder.status = 'VERIFIED'; return json(labOrder); }
    if (path === '/pharmacy/items') return json([{ id: 'item-1', sku: 'SYN-PARA', brand_name: 'Synthetic paracetamol', schedule_class: 'OTC' }]);
    if (path === '/pharmacy/batches') return json([{ id: 'batch-1', sku: 'SYN-PARA', batch_no: 'B-01', expiry_date: '2028-01-01', qty_on_hand: 10, quarantined: false }]);
    if (path === '/pharmacy/dispense') return json({ picks: [{ batchId: 'batch-1', quantity: 1 }], invoice_id: 'inv-1' });
    return json({});
  });

  // 1. Reception portal
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill('reception@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/reception$/);
  await page.locator('aside').getByRole('link', { name: 'Patients', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Patient registration & directory' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();

  // 2. Doctor portal
  await page.getByLabel('Email', { exact: true }).fill('doctor@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/doctor$/);
  await page.getByRole('button', { name: 'Start consult' }).click();
  await page.getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/doctor\/consult/);
  await page.getByLabel(/Complaints/i).fill('Fever | 2 days');
  await page.getByLabel('Assessment').fill('Synthetic viral fever');
  await page.getByRole('button', { name: 'Save consultation draft' }).click();
  await expect(page.getByRole('status')).toContainText('Consultation draft saved');
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();

  // 3. Medical Lab portal
  await page.getByLabel('Email', { exact: true }).fill('lab@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/lab$/);
  await page.getByRole('button', { name: 'Collect sample' }).click();
  await page.getByRole('button', { name: 'Start process' }).click();
  await page.getByRole('link', { name: 'Result Entry', exact: true }).click();
  await page.locator('input[name="value"]').fill('98');
  await page.locator('input[name="unit"]').fill('mg/dL');
  await page.getByRole('button', { name: 'Save result draft' }).click();
  await expect(page.getByRole('status')).toContainText('Result draft saved');
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();

  // 4. Medicine / Pharmacy portal + mobile viewport check
  await page.getByLabel('Email', { exact: true }).fill('pharmacist@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/medical$/);
  await page.locator('aside').getByRole('link', { name: 'FEFO Dispense', exact: true }).click();
  await page.locator('input[name="address"]').fill('Synthetic address · Test city');
  await page.getByRole('button', { name: 'Dispense stock' }).click();
  await expect(page.getByRole('status')).toContainText('Dispensed 1 × SYN-PARA');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
