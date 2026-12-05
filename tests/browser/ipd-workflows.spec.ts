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


  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/lab/orders');
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();
});
