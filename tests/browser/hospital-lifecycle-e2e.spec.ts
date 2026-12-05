import { expect, test } from '../../src/node_modules/@playwright/test';
import { loadEnvFile } from 'node:process';

loadEnvFile('.env');

test('Pass 2 E2E: Reception -> Doctor -> Lab -> Pharmacy GRN & Dispense -> Admin GST Invoice -> Patient Portal', async ({ page }) => {
  test.setTimeout(120000);
  const stamp = Date.now();
  const patientName = `Lifecycle Patient ${stamp}`;
  const phone = `+9197${String(stamp).slice(-8)}`;
  const password = process.env.DEMO_PASSWORD!;

  // 1. Reception logs in, registers patient (with phone), books slot, checks in to Dr. Synthetic Alpha.
  await page.goto('http://127.0.0.1:3100');
  await page.getByLabel('Email', { exact: true }).fill('reception@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/reception$/);

  await page.locator('aside').getByRole('link', { name: 'Patients', exact: true }).click();
  await page.getByLabel('Patient name', { exact: true }).fill(patientName);
  await page.getByLabel('Date of birth').fill('1991-06-15');
  await page.locator('input[name="phone"]').fill(phone);
  await page.getByRole('button', { name: 'Register patient', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Registered');
  const statusText = await page.getByRole('status').innerText();
  const uhidMatch = /ALPHA-\d{2}-\d{7}/.exec(statusText);
  expect(uhidMatch).not.toBeNull();
  const uhid = uhidMatch![0];

  // Confirm RBAC navigation guard prevents reception from opening /admin.
  await page.goto('http://127.0.0.1:3100/admin');
  await expect(page.getByText(/Portal unavailable for reception/i)).toBeVisible();
  await page.getByRole('button', { name: 'Go to my portal' }).click();
  await expect(page).toHaveURL(/\/reception$/);

  // Check in walk-in assigned to Dr. Synthetic Alpha.
  await page.locator('aside').getByRole('link', { name: 'OPD Queue', exact: true }).click();
  const patOpt = page.locator('select[name="patient"] option', { hasText: patientName }).first();
  await page.locator('select[name="patient"]').selectOption({ label: (await patOpt.innerText()).trim() });
  await page.locator('select[name="doctor"]').selectOption({ label: 'Dr. Synthetic Alpha' });
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Checked in');
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();

  // 2. Doctor starts consult, captures vitals, ICD-10 diagnosis, e-Rx, signs Rx, and orders Lab test.
  await page.getByLabel('Email', { exact: true }).fill('doctor@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/doctor$/);
  const visitRow = page.locator('tbody tr').filter({ hasText: patientName }).first();
  await visitRow.getByRole('button', { name: 'Start consult' }).click();
  await visitRow.getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/doctor\/consult/);

  await page.getByLabel(/Complaints/i).fill('Persistent cough | 4 days');
  await page.getByRole('button', { name: 'Add ICD-10 diagnosis' }).click();
  await page.getByLabel('Assessment').fill('Acute bronchitis');
  await page.getByRole('button', { name: 'Add medicine to e-Rx' }).click();
  await page.getByRole('button', { name: 'Save consultation draft' }).click();
  await expect(page.getByRole('status')).toContainText('Consultation draft saved');

  await page.getByRole('button', { name: 'Sign prescription' }).click();
  await expect(page.getByRole('status')).toContainText('Prescription signed');

  await page.getByRole('button', { name: 'Order lab test' }).click();
  await expect(page.getByRole('status')).toContainText('Lab order placed');
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();

  // 3. Lab collects sample, processes, enters result draft; Doctor verifies result.
  await page.getByLabel('Email', { exact: true }).fill('lab@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/lab$/);
  await page.getByRole('link', { name: 'Orders & Samples', exact: true }).click();
  await expect(page).toHaveURL(/\/lab\/orders$/);
  const labRow = page.locator('tbody tr').filter({ hasText: patientName }).first();
  await labRow.getByRole('button', { name: 'Collect sample' }).click();
  await expect(page.getByRole('status')).toContainText('Sample collected');
  await labRow.getByRole('button', { name: 'Start process' }).click();
  await expect(page.getByRole('status')).toContainText('IN_PROCESS');

  await page.getByRole('link', { name: 'Result Entry', exact: true }).click();
  await expect(page).toHaveURL(/\/lab\/results$/);
  const orderOpt = page.locator('select[name="order"] option', { hasText: patientName }).first();
  await page.locator('select[name="order"]').selectOption({ label: (await orderOpt.innerText()).trim() });
  await page.locator('input[name="value"]').fill('94');
  await page.locator('input[name="unit"]').fill('mg/dL');
  await page.getByRole('button', { name: 'Save result draft' }).click();
  await expect(page.getByRole('status')).toContainText('Result draft saved');
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();

  await page.getByLabel('Email', { exact: true }).fill('doctor@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await page.locator('aside').getByRole('link', { name: 'Lab Review', exact: true }).click();
  const labOrdersCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Lab orders & results' }) });
  await labOrdersCard.locator('tbody tr').filter({ hasText: patientName }).first().getByRole('button', { name: 'Verify result' }).click();
  await expect(page.getByRole('status')).toContainText('Verified');
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();

  // 4. Pharmacy receives GRN stock and dispenses against the visit.
  await page.getByLabel('Email', { exact: true }).fill('pharmacist@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/medical$/);
  await page.locator('aside').getByRole('link', { name: 'Inventory & Receipt', exact: true }).click();
  await page.locator('input[name="batch_no"]').fill(`GRN-${stamp}`);
  await page.locator('input[name="expiry_date"]').fill('2029-12-31');
  await page.locator('input[name="mrp"]').fill('100.00');
  await page.locator('input[name="purchase"]').fill('60.00');
  await page.locator('input[name="quantity"]').fill('5');
  await page.getByRole('button', { name: 'Receive stock' }).click();
  await expect(page.getByRole('status')).toContainText('Received 5 units');

  await page.locator('aside').getByRole('link', { name: 'FEFO Dispense', exact: true }).click();
  const dispVisitOpt = page.locator('select[name="visit"] option', { hasText: patientName }).first();
  await page.locator('select[name="visit"]').selectOption({ label: (await dispVisitOpt.innerText()).trim() });
  await expect(page.getByText('Signed e-Prescription for selected visit')).toBeVisible();
  await expect(page.locator('li', { hasText: /Alprazolam/ }).first()).toBeVisible();
  await page.locator('select[name="sku"]').selectOption('SYN-PARA');
  await page.locator('input[name="address"]').fill('42 Wellness Street, Pune');
  await page.getByRole('button', { name: 'Dispense stock' }).click();
  await expect(page.getByRole('status')).toContainText('Dispensed');
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();

  // 5. Admin creates/finalizes GST invoice, downloads GST PDF, and inspects Department Overview.
  await page.getByLabel('Email', { exact: true }).fill('admin@alpha.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto('http://127.0.0.1:3100/reception/billing');
  const billVisitOpt = page.locator('select[name="visit"] option', { hasText: patientName }).first();
  await page.locator('select[name="visit"]').selectOption({ label: (await billVisitOpt.innerText()).trim() });
  await page.getByRole('button', { name: 'Create draft invoice' }).click();
  await expect(page.getByRole('status')).toContainText('Invoice draft created');
  await page.getByRole('button', { name: 'Finalize selected draft' }).click();
  await expect(page.getByRole('status')).toContainText('Finalized INV/');
  const invPdfPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download GST PDF' }).click();
  expect((await invPdfPromise).suggestedFilename()).toContain('.pdf');

  await page.goto('http://127.0.0.1:3100/admin/overview');
  await expect(page.getByText('Department billing breakdown')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out / switch branch' }).click();
  await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible();

  // 6. Patient logs into /patient via OTP, views Rx & Lab Report, downloads both PDFs, and toggles consent.
  await page.getByRole('link', { name: 'Patient Portal (OTP Login)' }).click();
  await expect(page).toHaveURL(/\/patient$/);
  await page.locator('input[name="uhid"]').fill(uhid);
  await page.locator('input[name="phone"]').fill(phone);
  await page.getByRole('button', { name: 'Request OTP' }).click();
  await expect(page.getByText(/Sandbox Dev OTP/)).toBeVisible();
  await page.getByRole('button', { name: 'Verify & open portal' }).click();
  await expect(page.getByRole('heading', { name: patientName })).toBeVisible();

  const rxDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Rx PDF' }).first().click();
  expect((await rxDownload).suggestedFilename()).toContain('prescription-');

  const labDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Lab PDF' }).first().click();
  expect((await labDownload).suggestedFilename()).toContain('lab-report-');

  await page.getByRole('button', { name: 'Opt in' }).first().click();
  await expect(page.getByRole('status')).toContainText('Opted in');
});
