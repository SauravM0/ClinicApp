import { test, expect } from '../../src/node_modules/@playwright/test';
import { loadEnvFile } from 'node:process';
loadEnvFile('.env');
const runSeed = Date.now() % 3650;
let slotSequence = 0;
function uniqueSlot() {
  const slot = new Date(2028, 0, 1 + runSeed + slotSequence++, 9, 0, 0);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${slot.getFullYear()}-${pad(slot.getMonth()+1)}-${pad(slot.getDate())}T${pad(slot.getHours())}:${pad(slot.getMinutes())}:${pad(slot.getSeconds())}`;
}
test('registration retry after a lost response remains one patient, then booking and audit work', async ({ page }) => {
  await page.goto('http://127.0.0.1:3100');
  await page.getByLabel('Password', { exact:true }).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page).toHaveURL(/\/reception$/);
  await page.locator('aside').getByRole('link', { name: 'Patients', exact: true }).click();
  await expect(page.getByRole('heading',{name:'Patient registration & directory'})).toBeVisible();
  const name = `Browser synthetic ${Date.now()}`;
  await page.getByLabel('Patient name',{exact:true}).fill(name);
  await page.getByLabel('Date of birth').fill('2000-01-01');
  let dropped = false;
  await page.route('**/patients',async route=>{
    if(route.request().method()==='POST' && !dropped) { dropped=true; await route.fetch(); await route.abort('failed'); }
    else await route.continue();
  });
  await page.getByRole('button',{name:'Register patient',exact:true}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button',{name:'Register patient',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Registered');
  await page.locator('aside').getByRole('link', { name: 'Appointments', exact: true }).click();
  await expect(page.locator('select[name="patient"] option', { hasText: name })).toHaveCount(1);
  const options = await page.locator('select[name="patient"] option').allTextContents();
  expect(options.filter(option => option.includes(name))).toHaveLength(1);
  const pLabel = options.find(option => option.includes(name))!;
  await page.locator('select[name="patient"]').selectOption({ label: pLabel });
  await page.locator('select[name="doctor"]').selectOption({label:'Dr. Synthetic Alpha'});
  const start = uniqueSlot();
  await page.getByLabel('Start time').fill(start);
  await page.getByRole('button',{name:'Confirm appointment'}).click();
  await expect(page.getByRole('status')).toHaveText('Appointment confirmed.');
  await expect(page.getByRole('cell',{name,exact:true})).toBeVisible();
  await page.screenshot({path:'../tests/results/workspace-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.locator('aside').getByRole('link',{name:'Patients',exact:true}).click();
  await page.screenshot({path:'../tests/results/workspace-mobile.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button',{name:'Sign out / switch branch'}).click();
  await expect(page.getByRole('button',{name:'Open workspace'})).toBeVisible();
});

test('check-in, consult, signed PDF, invoice, sandbox UPI and Tally export', async ({ page }) => {
  await page.goto('http://127.0.0.1:3100');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await page.locator('aside').getByRole('link', { name: 'Patients', exact: true }).click();
  const name = `Full flow synthetic ${Date.now()}`;
  await page.getByLabel('Patient name',{exact:true}).fill(name);
  await page.getByRole('button',{name:'Register patient',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Registered');

  await page.getByRole('link', { name: 'Appointments', exact: true }).click();
  const patientOption = page.locator('select[name="patient"] option',{hasText:name}).first();
  const patientLabel = (await patientOption.innerText()).trim();
  await page.locator('select[name="patient"]').first().selectOption({label:patientLabel});
  await page.locator('select[name="doctor"]').first().selectOption({label:'Dr. Synthetic Alpha'});
  const start = uniqueSlot();
  await page.getByLabel('Start time').fill(start);
  await page.getByRole('button',{name:'Confirm appointment'}).click();
  await expect(page.getByRole('status')).toHaveText('Appointment confirmed.');

  await page.getByRole('link',{name:'OPD Queue',exact:true}).click();
  await page.locator('select[name="patient"]').selectOption({label:patientLabel});
  const appointmentOption = page.locator('select[name="appointment"] option',{hasText:name}).first();
  await page.locator('select[name="appointment"]').selectOption({label:(await appointmentOption.innerText()).trim()});
  await page.locator('select[name="doctor"]').selectOption({label:'Dr. Synthetic Alpha'});
  await page.getByRole('button',{name:'Check in',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Checked in');
  await expect(page.locator('tbody tr').filter({hasText:name}).first()).toContainText('WAITING DOCTOR');
  await page.getByRole('button',{name:'Sign out / switch branch'}).click();

  await page.getByLabel('Email',{exact:true}).fill('doctor@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page).toHaveURL(/\/doctor$/);
  const visitRow = page.locator('tbody tr').filter({hasText:name}).first();
  await visitRow.getByRole('button',{name:'Start consult'}).click();
  await visitRow.getByRole('link',{name:'Open'}).click();
  await expect(page).toHaveURL(/\/doctor\/consult/);
  await page.getByLabel(/Complaints/i).fill('Fever | 2 days');
  await page.getByLabel('Assessment').fill('Synthetic viral fever');
  await page.getByRole('button',{name:'Save consultation draft'}).click();
  await expect(page.getByRole('status')).toContainText('Consultation draft saved');
  await page.getByRole('button',{name:'Sign prescription'}).click();
  await expect(page.getByRole('status')).toContainText('Prescription signed');
  const rxDownload = page.waitForEvent('download');
  await page.getByRole('button',{name:'Download signed PDF'}).click();
  expect((await rxDownload).suggestedFilename()).toContain('prescription-');
  await page.getByRole('button',{name:'Sign out / switch branch'}).click();

  await page.getByLabel('Email',{exact:true}).fill('billing@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page).toHaveURL(/\/reception\/billing$/);
  const visitOption = page.locator('select[name="visit"] option',{hasText:name}).first();
  await page.locator('select[name="visit"]').selectOption({label:(await visitOption.innerText()).trim()});
  await page.getByRole('button',{name:'Create draft invoice'}).click();
  await expect(page.getByRole('status')).toContainText('Invoice draft created');
  await page.getByRole('button',{name:'Finalize selected draft'}).click();
  await expect(page.getByRole('status')).toContainText('Finalized INV/');
  await page.locator('input[name="cash"]').fill('200.00');
  await page.getByRole('button',{name:'Record cash'}).click();
  await expect(page.getByRole('status')).toContainText('Cash payment recorded');
  await page.getByRole('button',{name:'Create UPI QR'}).click();
  await expect(page.getByAltText('Sandbox UPI QR')).toBeVisible();
  await expect(page.locator('.upi-qr')).toContainText('upi://pay?');
  await page.screenshot({path:'../tests/results/billing-desktop.png',fullPage:true});
  const tallyDownload = page.waitForEvent('download');
  await page.getByRole('button',{name:'Download consolidated XML'}).click();
  expect((await tallyDownload).suggestedFilename()).toMatch(/^tally-\d{4}-\d{2}-\d{2}\.xml$/);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'../tests/results/billing-mobile.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('lab TAT workflow, critical acknowledgement and FEFO pharmacy dispense', async ({ page }) => {
  await page.goto('http://127.0.0.1:3100');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await page.locator('aside').getByRole('link', { name: 'Patients', exact: true }).click();
  const name = `Lab pharmacy synthetic ${Date.now()}`;
  await page.getByLabel('Patient name',{exact:true}).fill(name);
  await page.getByRole('button',{name:'Register patient',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Registered');

  await page.getByRole('link', { name: 'Appointments', exact: true }).click();
  const patientLabel = (await page.locator('select[name="patient"] option',{hasText:name}).first().innerText()).trim();
  await page.locator('select[name="patient"]').first().selectOption({label:patientLabel});
  await page.locator('select[name="doctor"]').first().selectOption({label:'Dr. Synthetic Alpha'});
  await page.getByLabel('Start time').fill(uniqueSlot());
  await page.getByRole('button',{name:'Confirm appointment'}).click();
  await expect(page.getByRole('status')).toHaveText('Appointment confirmed.');

  await page.getByRole('link',{name:'OPD Queue',exact:true}).click();
  await page.locator('select[name="patient"]').selectOption({label:patientLabel});
  await page.locator('select[name="doctor"]').selectOption({label:'Dr. Synthetic Alpha'});
  await page.getByRole('button',{name:'Check in',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Checked in');
  await page.getByRole('button',{name:'Sign out / switch branch'}).click();

  await page.getByLabel('Email',{exact:true}).fill('lab@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page).toHaveURL(/\/lab$/);
  await page.getByRole('link',{name:'Orders & Samples',exact:true}).click();
  await page.locator('select[name="visit"]').selectOption({label:(await page.locator('select[name="visit"] option',{hasText:name}).first().innerText()).trim()});
  await page.getByRole('button',{name:'Order lab test'}).click();
  await expect(page.getByRole('status')).toContainText('ordered');
  const labRow = page.locator('tbody tr').filter({hasText:name}).first();
  await labRow.getByRole('button',{name:'Collect sample'}).click();
  await expect(page.getByRole('status')).toContainText('Sample collected');
  await labRow.getByRole('button',{name:'Start process'}).click();
  await expect(page.getByRole('status')).toContainText('IN_PROCESS');

  await page.getByRole('link',{name:'Result Entry',exact:true}).click();
  await page.locator('select[name="order"]').selectOption({label:(await page.locator('select[name="order"] option',{hasText:name}).first().innerText()).trim()});
  await page.locator('input[name="value"]').fill('130');
  await page.locator('input[name="unit"]').fill('mg/dL');
  await page.getByRole('button',{name:'Save result draft'}).click();
  await expect(page.getByRole('status')).toContainText('Result draft saved');
  await page.getByRole('button',{name:'Sign out / switch branch'}).click();

  await page.getByLabel('Email',{exact:true}).fill('doctor@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await page.locator('aside').getByRole('link',{name:'Lab Review',exact:true}).click();
  const labOrdersCard = page.locator('section.card').filter({has:page.getByRole('heading',{name:'Lab orders & results'})});
  await labOrdersCard.locator('tbody tr').filter({hasText:name}).first().getByRole('button',{name:'Verify result'}).click();
  await expect(page.getByRole('status')).toContainText('Verified');
  await page.getByRole('button',{name:'Acknowledge critical'}).first().click();
  await expect(page.getByRole('status')).toContainText('Acknowledged critical alert');
  await page.screenshot({path:'../tests/results/lab-tat-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Sign out / switch branch'}).click();

  await page.getByLabel('Email',{exact:true}).fill('pharmacist@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page).toHaveURL(/\/medical$/);
  await page.locator('aside').getByRole('link',{name:'FEFO Dispense',exact:true}).click();
  await page.locator('select[name="visit"]').selectOption({label:(await page.locator('select[name="visit"] option',{hasText:name}).first().innerText()).trim()});
  await page.locator('select[name="sku"]').selectOption('SYN-PARA');
  await page.locator('input[name="address"]').fill('Synthetic address · Test city');
  await page.getByRole('button',{name:'Dispense stock'}).click();
  await expect(page.getByRole('status')).toContainText('Dispensed');
});

test('IPD admit, transfer, nurse clean/MAR, clinical discharge, GST billing settlement and pharmacy return quarantine', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('http://127.0.0.1:3100');
  await page.getByLabel('Email',{exact:true}).fill('reception@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await page.locator('aside').getByRole('link', { name: 'Patients', exact: true }).click();

  const name = `Ipd synthetic ${Date.now()}`;
  await page.getByLabel('Patient name',{exact:true}).fill(name);
  await page.getByRole('button',{name:'Register patient',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Registered');

  await page.locator('aside').getByRole('link',{name:'IPD Desk',exact:true}).click();
  await expect(page.getByRole('heading',{name:'IPD Desk & Bed Board',level:1})).toBeVisible();
  const admitPatientLabel = (await page.locator('select[name="patient_id"] option',{hasText:name}).first().innerText()).trim();
  await page.locator('select[name="patient_id"]').selectOption({label:admitPatientLabel});
  await page.locator('select[name="doctor_id"]').selectOption({label:'Dr. Synthetic Alpha'});
  const dlxOptionLabel = (await page.locator('select[name="bed_id"] option',{hasText:'DLX-01'}).first().innerText()).trim();
  await page.locator('select[name="bed_id"]').selectOption({label:dlxOptionLabel});
  await page.locator('input[name="admission_reason"]').fill('Synthetic observation');
  await page.getByRole('button',{name:'Admit patient',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('Patient admitted.');

  const bedBoard = page.locator('section.card').filter({has:page.getByRole('heading',{name:'Bed Board'})});
  const dlxRow = bedBoard.locator('tbody tr').filter({hasText:'DLX-01'});
  const icuRow = bedBoard.locator('tbody tr').filter({hasText:'ICU-01'});
  await expect(dlxRow).toContainText('OCCUPIED');
  await expect(dlxRow).toContainText(name);

  const admissionCard = page.locator('article.card').filter({hasText:name}).first();
  const icuTargetLabel = (await admissionCard.locator('select[name="target_bed_id"] option',{hasText:'ICU-01'}).first().innerText()).trim();
  await admissionCard.locator('select[name="target_bed_id"]').selectOption({label:icuTargetLabel});
  await admissionCard.getByRole('button',{name:'Transfer bed',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText(`Transferred ${name} to new bed.`);
  await expect(dlxRow).toContainText('CLEANING');
  await expect(icuRow).toContainText('OCCUPIED');
  await expect(icuRow).toContainText(name);

  await page.getByRole('button',{name:'Sign out / switch branch'}).click();
  await page.getByLabel('Email',{exact:true}).fill('nurse@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page).toHaveURL(/\/reception\/ipd$/);

  await expect(dlxRow).toContainText('CLEANING');
  await dlxRow.getByRole('button',{name:'Mark Clean / Available',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('Bed DLX-01 marked available.');
  await expect(dlxRow).toContainText('AVAILABLE');

  await admissionCard.getByRole('button',{name:'Open MAR',exact:true}).click();
  const marSection = page.locator('section.card').filter({has:page.getByRole('heading',{name:`Nursing MAR · ${name}`})});
  await expect(marSection).toBeVisible();
  await marSection.locator('input[name="medication_name"]').fill('Paracetamol 500mg');
  await marSection.locator('input[name="dose"]').fill('500 mg');
  await marSection.locator('input[name="route"]').fill('Oral');
  await marSection.locator('input[name="scheduled_at"]').fill(uniqueSlot());
  await marSection.locator('input[name="notes"]').fill('After food');
  await marSection.getByRole('button',{name:'Add MAR order',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('MAR order added.');
  const marRow = marSection.locator('tbody tr').filter({hasText:'Paracetamol 500mg'}).first();
  await expect(marRow).toContainText('SCHEDULED');
  await marRow.getByRole('button',{name:'Mark Given',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('MAR Paracetamol 500mg marked given.');
  await expect(marRow).toContainText('GIVEN');
  await page.screenshot({path:'../tests/results/ipd-nurse-desktop.png',fullPage:true});

  await page.getByRole('button',{name:'Sign out / switch branch'}).click();
  await page.getByLabel('Email',{exact:true}).fill('doctor@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await page.locator('aside').getByRole('link',{name:'IPD Rounds',exact:true}).click();

  const doctorAdmRow = page.locator('tbody tr').filter({hasText:name}).first();
  const selectBtn = doctorAdmRow.getByRole('button',{name:'Select',exact:true});
  if(await selectBtn.isVisible()) await selectBtn.click();
  const dischargeCard = page.locator('section.card').filter({has:page.getByRole('heading',{name:'Clinical discharge'})});
  await dischargeCard.getByLabel('Final diagnosis').fill('Synthetic acute viral fever, resolved');
  await dischargeCard.getByLabel('Hospital course').fill('Admitted for observation, transferred to ICU, afebrile on discharge.');
  await dischargeCard.getByLabel('Discharge advice').fill('Continue hydration and follow up in 3 days.');
  await dischargeCard.getByRole('button',{name:'Clinical discharge',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText(`Clinical discharge authorized for ${name}.`);
  await expect(doctorAdmRow).toContainText('CLINICALLY_DISCHARGED');

  await page.getByRole('button',{name:'Sign out / switch branch'}).click();
  await page.getByLabel('Email',{exact:true}).fill('billing@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await expect(page).toHaveURL(/\/reception\/billing$/);

  await page.locator('select[name="admission_id"]').selectOption({ label: (await page.locator('select[name="admission_id"] option', { hasText: name }).first().innerText()).trim() });
  await page.getByRole('button',{name:'Generate Final Bill',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('Final IPD draft invoice generated · ₹12000.00.');
  const ipdInvoiceRow = page.locator('tbody tr').filter({hasText:name}).first();
  await expect(ipdInvoiceRow).toContainText('IPD');
  await expect(ipdInvoiceRow).toContainText('DRAFT');
  await expect(ipdInvoiceRow).toContainText('₹12000.00');
  await ipdInvoiceRow.locator('input[type="radio"]').check();
  await page.getByRole('button',{name:'Finalize selected draft',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Finalized INV/');
  await expect(ipdInvoiceRow).toContainText('FINALIZED');
  await page.locator('input[name="cash"]').fill('12000.00');
  await page.getByRole('button',{name:'Record cash',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('Cash payment recorded · ₹12000.00.');
  await expect(ipdInvoiceRow).toContainText('PAID');

  await page.getByRole('link',{name:'IPD Desk',exact:true}).click();
  await expect(admissionCard).toContainText('DISCHARGED');
  await expect(icuRow).toContainText('CLEANING');
  await page.screenshot({path:'../tests/results/ipd-billing-desktop.png',fullPage:true});

  await page.getByRole('button',{name:'Sign out / switch branch'}).click();
  await page.getByLabel('Email',{exact:true}).fill('pharmacist@alpha.test');
  await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD!);
  await page.getByRole('button',{name:'Open workspace'}).click();
  await page.locator('aside').getByRole('link',{name:'Returns QA',exact:true}).click();

  const quarantineCard = page.locator('section.card').filter({has:page.getByRole('heading',{name:'Quarantine return'})});
  const returnPatientLabel = (await quarantineCard.locator('select[name="patient_id"] option',{hasText:name}).first().innerText()).trim();
  await quarantineCard.locator('select[name="patient_id"]').selectOption({label:returnPatientLabel});
  const returnBatchLabel = (await quarantineCard.locator('select[name="batch_id"] option',{hasText:'O05-API-A'}).first().innerText()).trim();
  await quarantineCard.locator('select[name="batch_id"]').selectOption({label:returnBatchLabel});
  await quarantineCard.locator('input[name="quantity"]').fill('1');
  const returnReason = `Damaged seal ${Date.now()}`;
  await quarantineCard.locator('input[name="reason"]').fill(returnReason);
  await quarantineCard.getByRole('button',{name:'Quarantine return',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('Quarantined 1 returned unit(s) for QA inspection.');

  const returnTable = page.locator('section.card').filter({has:page.getByRole('heading',{name:'Return inspections'})});
  const returnRow = returnTable.locator('tbody tr').filter({hasText:returnReason}).first();
  await expect(returnRow).toContainText('QUARANTINED');
  await returnRow.getByRole('button',{name:'Approve',exact:true}).click();
  await expect(page.getByRole('status')).toHaveText('Return approved.');
  await expect(returnRow).toContainText('APPROVED');
  await page.screenshot({path:'../tests/results/pharmacy-returns-desktop.png',fullPage:true});
});
