'use client';
import { useRef, useState, type FormEvent } from 'react';
import { toDataURL } from 'qrcode';
type Patient = { id:string; uhid:string; name:string; dob:string|null; gender:string; dob_precision?:string|null };
type Doctor = { id:string; display_name:string };
type Appointment = { id:string; patient_name:string; doctor_name:string; starts_at:string; ends_at:string; status:string };
type Audit = { id:string; action:string; entity_id:string; occurred_at:string };
type Visit = { id:string; patient_id:string; token_no:number; state:string; version:number; service_date:string; doctor_id:string|null; patient_name:string; uhid:string; doctor_name:string|null };
type DraftContent = Record<string, unknown>;
type Draft = { content: DraftContent; content_hash: string; version: number; signed: boolean };
type VisitDetail = Visit & { document: { id:string; status:string; current_version:number; signed_version_id:string|null } | null; draft: Draft | null };
type Context = { clinic:string; branch:string; branch_code:string; role:string; user_id:string };
type Service = { code:string; description:string; tax_rule_code:string; default_price_paise:number };
type Invoice = { id:string; visit_id:string|null; admission_id?:string|null; invoice_type?:string; status:string; invoice_no:string|null; subtotal_paise:number; tax_paise:number; total_paise:number; paid_paise:number; version:number; created_at:string; finalized_at:string|null; patient_name:string; uhid:string; token_no:number|null };
type PaymentOrder = { id:string; invoice_id:string; status:string; amount_paise:number; upi_uri:string; provider_order_id:string };
type LabTest = { id:string; code:string; name:string; tat_target_minutes:number; unit:string };
type LabOrder = { id:string; patient_id:string; test_code:string; test_name:string; status:string; sla:string|null; result_value:number|null; result_text:string|null; is_critical:boolean; patient_name:string };
type CriticalAlert = { id:string; order_id:string; test_name:string; created_at:string; closed_at:string|null; patient_name:string };
type PharmacyItem = { id:string; sku:string; brand_name:string; schedule_class:string };
type PharmacyBatch = { id:string; sku:string; batch_no:string; expiry_date:string; qty_on_hand:number; quarantined:boolean };
type PharmacyReturn = { id:string; patient_id:string; batch_id:string; quantity:number; reason:string; status:string; batch_no:string; sku:string; brand_name:string; patient_name:string; uhid:string; created_at:string; inspected_at:string|null };
type ScheduleH1Entry = { id:string; drug_name:string; batch_no:string; patient_name:string; patient_address:string; doctor_reg_no:string; quantity:number; created_at:string };
type IpdWard = { id:string; code:string; name:string; ward_type:string; daily_tariff_paise:number; total_beds:number; available_beds:number; occupied_beds:number; cleaning_beds:number };
type IpdBed = { id:string; ward_id:string; bed_code:string; status:string; version:number; ward_code:string; ward_name:string; ward_type:string; daily_tariff_paise:number; admission_id:string|null; admission_status:string|null; patient_name:string|null; uhid:string|null };
type IpdBedStay = { id:string; bed_id:string; ward_id:string; bed_code:string; ward_code:string; ward_name:string; ward_type:string; daily_tariff_paise:number; started_at:string; ended_at:string|null };
type IpdDischargeSummary = { final_diagnosis?:string; hospital_course?:string; discharge_advice?:string; follow_up_date?:string };
type IpdAdmission = { id:string; patient_id:string; doctor_id:string; visit_id:string|null; current_bed_id:string; status:string; admission_reason:string; is_mlc:boolean; admitted_at:string; clinically_discharged_at:string|null; discharged_at:string|null; discharge_summary:IpdDischargeSummary|null; version:number; patient_name:string; uhid:string; doctor_name:string; bed_code:string; bed_status:string; ward_code:string; ward_name:string; ward_type:string; daily_tariff_paise:number; bed_stays:IpdBedStay[] };
type NursingMar = { id:string; admission_id:string; medication_name:string; dose:string; route:string; scheduled_at:string; administered_at:string|null; status:string; notes:string|null; ordered_by_name?:string; nurse_name?:string|null };
const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';
const rupees = (paise:number) => `₹${(paise/100).toFixed(2)}`;
const lines = (value: string) => value.split('\n').map(v => v.trim()).filter(Boolean);
const parts = (line: string) => line.split('|').map(v => v.trim());
const arr = <T,>(value: unknown): T[] => Array.isArray(value) ? (value as T[]) : [];
function parseComplaints(value: string) {
  return lines(value).map(line => { const [text, duration] = parts(line); return duration ? { text, duration_text: duration } : { text }; });
}
function parseAllergies(value: string) {
  return lines(value).map(line => { const [substance, reaction, severity] = parts(line); return { substance, ...(reaction ? { reaction } : {}), ...(severity ? { severity } : {}) }; });
}
function parseObservations(value: string) {
  return lines(value).map(line => { const [val, unit, code] = parts(line); return { value: val, ...(unit ? { unit } : {}), ...(code ? { code } : {}) }; });
}
function parseMedications(value: string) {
  return lines(value).map(line => { const [display_name, dose, route, frequency, duration, instructions] = parts(line); return { display_name, dose, route, frequency, duration, ...(instructions ? { instructions } : {}) }; });
}
function joinComplaints(content: DraftContent) { return arr<{ text:string; duration_text?:string }>(content.complaints).map(c => c.duration_text ? `${c.text} | ${c.duration_text}` : c.text).join('\n'); }
function joinAllergies(content: DraftContent) { return arr<{ substance:string; reaction?:string; severity?:string }>(content.allergies).map(a => [a.substance, a.reaction, a.severity].filter(Boolean).join(' | ')).join('\n'); }
function joinObservations(content: DraftContent) { return arr<{ value:string; unit?:string; code?:string }>(content.observations).map(o => [o.value, o.unit, o.code].filter(Boolean).join(' | ')).join('\n'); }
function joinMedications(content: DraftContent) { return arr<{ display_name:string; dose:string; route:string; frequency:string; duration:string; instructions?:string }>(content.medications).map(m => [m.display_name, m.dose, m.route, m.frequency, m.duration, m.instructions].filter(Boolean).join(' | ')).join('\n'); }
export default function Home() {
  const [token,setToken] = useState(''); const [context,setContext] = useState<Context|null>(null);
  const [patients,setPatients] = useState<Patient[]>([]); const [doctors,setDoctors] = useState<Doctor[]>([]);
  const [appointments,setAppointments] = useState<Appointment[]>([]); const [audit,setAudit] = useState<Audit[]>([]);
  const [visits,setVisits] = useState<Visit[]>([]); const [activeVisit,setActiveVisit] = useState<VisitDetail|null>(null);
  const [services,setServices] = useState<Service[]>([]); const [invoices,setInvoices] = useState<Invoice[]>([]);
  const [labCatalog,setLabCatalog] = useState<LabTest[]>([]); const [labOrders,setLabOrders] = useState<LabOrder[]>([]); const [criticalAlerts,setCriticalAlerts] = useState<CriticalAlert[]>([]);
  const [pharmacyItems,setPharmacyItems] = useState<PharmacyItem[]>([]); const [pharmacyBatches,setPharmacyBatches] = useState<PharmacyBatch[]>([]);
  const [pharmacyReturns,setPharmacyReturns] = useState<PharmacyReturn[]>([]); const [scheduleH1,setScheduleH1] = useState<ScheduleH1Entry[]>([]);
  const [ipdWards,setIpdWards] = useState<IpdWard[]>([]); const [ipdBeds,setIpdBeds] = useState<IpdBed[]>([]); const [ipdAdmissions,setIpdAdmissions] = useState<IpdAdmission[]>([]);
  const [marAdmissionId,setMarAdmissionId] = useState(''); const [marEntries,setMarEntries] = useState<NursingMar[]>([]);
  const [labVisit,setLabVisit] = useState(''); const [labTest,setLabTest] = useState('GLU-FASTING');
  const [pharmacyVisit,setPharmacyVisit] = useState(''); const [pharmacySku,setPharmacySku] = useState('SYN-PARA'); const [pharmacyQty,setPharmacyQty] = useState('1');
  const [billVisit,setBillVisit] = useState(''); const [billService,setBillService] = useState('CONS_OPD'); const [billQty,setBillQty] = useState('1');
  const [selectedInvoice,setSelectedInvoice] = useState(''); const [upiOrder,setUpiOrder] = useState<PaymentOrder|null>(null); const [qr,setQr] = useState('');
  const [saved,setSaved] = useState<{ version:number; content_hash:string } | null>(null);
  const [selected,setSelected] = useState(''); const [tab,setTab] = useState('workspace');
  const [error,setError] = useState(''); const [notice,setNotice] = useState(''); const [busy,setBusy] = useState(false);
  const keys = useRef(new Map<string,string>());
  function idemKey(body: unknown) { const k = JSON.stringify(body); let v = keys.current.get(k); if (!v) { v = crypto.randomUUID(); keys.current.set(k,v); } return v; }
  function clearIdem(body: unknown) { keys.current.delete(JSON.stringify(body)); }
  async function request(path:string,session:string,body?:unknown,key?:string,method?:string) {
    const verb = method ?? (body === undefined ? 'GET' : 'POST');
    const response = await fetch(API+path,{ method:verb,
      headers:{ 'Content-Type':'application/json', ...(session?{Authorization:`Bearer ${session}`} : {}), ...(key?{'Idempotency-Key':key}:{}) },
      ...(body===undefined?{}:{body:JSON.stringify(body)}), cache:'no-store' });
    const type = response.headers.get('content-type') ?? '';
    let data: unknown;
    if (type.includes('application/json')) { try { data = await response.json(); } catch { data = null; } }
    else { const text = await response.text(); data = { message: text.slice(0,200) || `Request failed (${response.status})` }; }
    if (!response.ok) { const message = (data as {message?:string})?.message ?? `Request failed (${response.status})`; throw new Error(message); }
    return data;
  }
  async function refresh(session:string, role?:string) {
    const activeRole = role ?? context?.role;
    const [p,d,a,log,v,svc,inv,catalog,orders,alerts,items,batches] = await Promise.all(['/patients','/doctors','/appointments','/audit','/visits','/billing/services','/invoices','/lab/catalog','/lab/orders','/lab/critical-alerts','/pharmacy/items','/pharmacy/batches'].map(path=>request(path,session)));
    setPatients(p as Patient[]); setDoctors(d as Doctor[]); setAppointments(a as Appointment[]); setAudit(log as Audit[]); setVisits(v as Visit[]);
    setServices(svc as Service[]); setInvoices(inv as Invoice[]);
    setLabCatalog(catalog as LabTest[]); setLabOrders(orders as LabOrder[]); setCriticalAlerts(alerts as CriticalAlert[]);
    setPharmacyItems(items as PharmacyItem[]); setPharmacyBatches(batches as PharmacyBatch[]);
    if (activeRole === 'pharmacist' || activeRole === 'admin') {
      const [returnsData, h1Data] = await Promise.all([
        request('/pharmacy/returns',session).catch(()=>[]),
        request('/pharmacy/schedule-h1',session).catch(()=>[]),
      ]);
      setPharmacyReturns(returnsData as PharmacyReturn[]); setScheduleH1(h1Data as ScheduleH1Entry[]);
    } else {
      setPharmacyReturns([]); setScheduleH1([]);
    }
    const [wardsData, bedsData, admissionsData] = await Promise.all([
      request('/ipd/wards',session).catch(()=>[]),
      request('/ipd/beds',session).catch(()=>[]),
      request('/ipd/admissions',session).catch(()=>[]),
    ]);
    setIpdWards(wardsData as IpdWard[]); setIpdBeds(bedsData as IpdBed[]); setIpdAdmissions(admissionsData as IpdAdmission[]);
  }
  async function refreshBilling(session:string) {
    const [svc,inv,wardsData,bedsData,admissionsData] = await Promise.all([
      request('/billing/services',session),
      request('/invoices',session),
      request('/ipd/wards',session).catch(()=>[]),
      request('/ipd/beds',session).catch(()=>[]),
      request('/ipd/admissions',session).catch(()=>[]),
    ]);
    setServices(svc as Service[]); setInvoices(inv as Invoice[]);
    setIpdWards(wardsData as IpdWard[]); setIpdBeds(bedsData as IpdBed[]); setIpdAdmissions(admissionsData as IpdAdmission[]);
  }
  async function loadVisit(session:string,id:string) {
    const detail = await request(`/visits/${id}`,session) as VisitDetail;
    setActiveVisit(detail);
    setSaved(detail.draft && !detail.draft.signed ? { version: detail.draft.version, content_hash: detail.draft.content_hash } : null);
    return detail;
  }
  async function perform(action:()=>Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch(e) { setError(e instanceof Error?e.message:'Request failed'); } finally { setBusy(false); }
  }
  function login(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    void perform(async()=>{
      const result=await request('/auth/login','',{email:data.get('email'),password:data.get('password'),branchCode:data.get('branchCode')}) as { token:string };
      const current=await request('/context',result.token) as Context; await refresh(result.token, current.role); setContext(current); setToken(result.token);
    });
  }
  function searchPatients(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const q = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    void perform(async()=>{ setPatients(await request(q?`/patients?q=${encodeURIComponent(q)}`:'/patients',token) as Patient[]); });
  }
  function register(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const body:Record<string,unknown>={ name:data.get('name'), gender:data.get('gender') };
    for(const key of ['dob','phone','abha','dob_precision']) if(data.get(key)) body[key]=data.get(key);
    if(data.get('temporary')) body.temporary=true;
    void perform(async()=>{
      const p = await request('/patients',token,body,idemKey(body)) as Patient & { duplicate_hint?:{uhid:string;name:string}[] };
      clearIdem(body); await refresh(token); setSelected(p.id); form.reset();
      const hint = p.duplicate_hint?.length ? ` Possible duplicate: ${p.duplicate_hint.map(d=>`${d.name} (${d.uhid})`).join(', ')}.` : '';
      setNotice(`Registered ${p.name} · ${p.uhid}.${hint}`);
    });
  }
  function book(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data=new FormData(event.currentTarget);
    const start=new Date(String(data.get('start'))); const end=new Date(start.getTime()+Number(data.get('duration'))*60000);
    const body = { patientId:selected, doctorId:data.get('doctor'), startsAt:start.toISOString(), endsAt:end.toISOString() };
    void perform(async()=>{ await request('/appointments',token,body,idemKey(body)); clearIdem(body); await refresh(token); setNotice('Appointment confirmed.'); });
  }
  function checkIn(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const body:Record<string,unknown>={ patient_id:data.get('patient') };
    if(data.get('doctor')) body.assigned_doctor_id=data.get('doctor');
    if(data.get('appointment')) body.appointment_id=data.get('appointment');
    void perform(async()=>{
      const visit = await request('/visits/check-in',token,body,idemKey(body)) as Visit;
      clearIdem(body); await refresh(token); form.reset(); setNotice(`Checked in ${visit.patient_name} · token ${visit.token_no}.`);
    });
  }
  function move(visit:Visit,target:string) {
    const body={ expected_version:visit.version, target_state:target };
    void perform(async()=>{ await request(`/visits/${visit.id}/transitions`,token,body,idemKey({visit:visit.id,...body})); await refresh(token); setNotice(`Visit moved to ${target.replaceAll('_',' ')}.`); });
  }
  function openConsult(visit:Visit) {
    void perform(async()=>{ await loadVisit(token,visit.id); setTab('consult'); });
  }
  function saveDraft(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(!activeVisit) return; const data=new FormData(event.currentTarget);
    const content:Record<string,unknown> = {
      complaints: parseComplaints(String(data.get('complaints') ?? '')),
      observations: parseObservations(String(data.get('observations') ?? '')),
      allergy_status: String(data.get('allergy_status') ?? 'UNKNOWN'),
      allergies: parseAllergies(String(data.get('allergies') ?? '')),
      assessment: String(data.get('assessment') ?? '').trim() || undefined,
      medications: parseMedications(String(data.get('medications') ?? '')),
      follow_up: (String(data.get('follow_date') ?? '') || String(data.get('follow_instructions') ?? '').trim()) ? { ...(String(data.get('follow_date') ?? '') ? { date: String(data.get('follow_date')) } : {}), ...(String(data.get('follow_instructions') ?? '').trim() ? { instructions: String(data.get('follow_instructions')).trim() } : {}) } : undefined,
      language: String(data.get('language') ?? 'en'),
    };
    const expected = activeVisit.document?.current_version ?? 0;
    const body = { expected_version: expected, ...content };
    void perform(async()=>{
      const result = await request(`/visits/${activeVisit.id}/draft`,token,body,idemKey({visit:activeVisit.id,...body}),'PUT') as { document_id:string; version:number; content_hash:string };
      clearIdem({visit:activeVisit.id,...body}); setSaved({ version:result.version, content_hash:result.content_hash });
      await loadVisit(token,activeVisit.id); setNotice(`Draft v${result.version} saved.`);
    });
  }
  function signDocument() {
    const documentId = activeVisit?.document?.id;
    if(!documentId || !saved || !activeVisit) return;
    const body = { expected_version: saved.version, reviewed_content_hash: saved.content_hash };
    void perform(async()=>{
      await request(`/clinical-documents/${documentId}/sign`,token,body,idemKey({doc:documentId,...body}));
      await loadVisit(token,activeVisit.id); setNotice('Prescription signed and locked. PDF can now be generated.');
    });
  }
  function addAddendum(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const documentId = activeVisit?.document?.id; if(!documentId || !activeVisit) return; const data=new FormData(event.currentTarget);
    const body = { note: String(data.get('note') ?? '').trim(), ...(String(data.get('reason') ?? '').trim() ? { reason: String(data.get('reason')).trim() } : {}) };
    void perform(async()=>{
      await request(`/clinical-documents/${documentId}/addendum`,token,body,idemKey({doc:documentId,...body}));
      await loadVisit(token,activeVisit.id); setNotice('Addendum recorded.');
    });
  }
  async function downloadPdf(documentId:string|undefined,version:number) {
    if(!documentId) { setError('Save a draft before downloading.'); return; }
    await perform(async()=>{
      const response = await fetch(`${API}/clinical-documents/${documentId}/versions/${version}/download`,{ headers:{ Authorization:`Bearer ${token}` } });
      if(!response.ok) throw new Error(`Download failed (${response.status})`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement('a'); anchor.href=url; anchor.download=`prescription-${documentId}-v${version}.pdf`; anchor.click(); URL.revokeObjectURL(url);
      setNotice('Prescription PDF downloaded.');
    });
  }
  function createBill(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const body = { visit_id:String(data.get('visit') ?? billVisit), lines:[{ code:String(data.get('service') ?? billService), quantity:Number(data.get('quantity') ?? billQty) }] };
    void perform(async()=>{
      const invoice = await request('/invoices',token,body,idemKey(body)) as Invoice;
      clearIdem(body); await refreshBilling(token); setSelectedInvoice(invoice.id); setUpiOrder(null); setQr(''); form.reset();
      setNotice(`Invoice draft created · ${rupees(invoice.total_paise)} including tax.`);
    });
  }
  function finalizeSelected() {
    const invoice = invoices.find(i => i.id === selectedInvoice);
    if(!invoice || invoice.status !== 'DRAFT') return;
    const body = { expected_version:invoice.version };
    void perform(async()=>{
      const result = await request(`/invoices/${invoice.id}/finalize`,token,body,idemKey({invoice:invoice.id,...body})) as Invoice;
      await refreshBilling(token); setSelectedInvoice(result.id); setNotice(`Finalized ${result.invoice_no}.`);
    });
  }
  function cashPay(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(!selectedInvoice) return;
    const data = new FormData(event.currentTarget); const amount = Number(data.get('cash')); const amountPaise = Math.round(amount * 100);
    if(!Number.isSafeInteger(amountPaise) || amountPaise <= 0) { setError('Enter a valid cash amount.'); return; }
    const body = { invoice_id:selectedInvoice, amount_paise:amountPaise };
    void perform(async()=>{
      await request('/payments/cash',token,body,idemKey(body)); clearIdem(body); await refreshBilling(token);
      setNotice(`Cash payment recorded · ${rupees(amountPaise)}.`);
    });
  }
  function upiOrderSelected() {
    if(!selectedInvoice) return;
    const body = { invoice_id:selectedInvoice };
    void perform(async()=>{
      const order = await request('/payments/orders',token,body,idemKey(body)) as PaymentOrder;
      setUpiOrder(order); setQr(await toDataURL(order.upi_uri,{width:220,margin:1,errorCorrectionLevel:'M'}));
      await refreshBilling(token); setNotice(`Sandbox UPI order ${order.provider_order_id} created. Capture requires a signed provider webhook.`);
    });
  }
  async function downloadTally(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const date = String(new FormData(event.currentTarget).get('date') ?? '');
    if(!date) { setError('Select an export date.'); return; }
    await perform(async()=>{
      const response = await fetch(`${API}/exports/tally?date=${encodeURIComponent(date)}`,{ headers:{ Authorization:`Bearer ${token}` } });
      if(!response.ok) throw new Error(`Export failed (${response.status})`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement('a'); anchor.href=url; anchor.download=`tally-${date}.xml`; anchor.click(); URL.revokeObjectURL(url);
      setNotice(`Tally export downloaded for ${date}.`);
    });
  }
  function createLabOrder(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const visit=visits.find(v=>v.id===labVisit);
    if(!visit) { setError('Select a visit for this lab order.'); return; }
    const body={ patient_id:visit.patient_id,visit_id:visit.id,test_code:labTest };
    void perform(async()=>{ await request('/lab/orders',token,body,idemKey(body)); clearIdem(body); await refresh(token); form.reset(); setNotice(`Lab order created for ${visit.patient_name}.`); });
  }
  function labAction(order:LabOrder,action:'sample'|'process'|'verify') {
    const body=action==='sample' ? { sample_barcode:`LAB-${crypto.randomUUID().slice(0,8).toUpperCase()}` } : {};
    const path=`/lab/orders/${order.id}/${action}`;
    void perform(async()=>{ await request(path,token,body,idemKey({path,...body})); await refresh(token); setNotice(`${action==='sample'?'Sample collected':action==='process'?'Processing started':'Result verified'} for ${order.test_name}.`); });
  }
  function saveLabResult(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const value=String(data.get('value') ?? '').trim(); const text=String(data.get('text') ?? '').trim();
    const body:Record<string,unknown>={ unit:String(data.get('unit') ?? '').trim() || 'mg/dL', ...(value?{ result_value:Number(value) }:{}), ...(text?{ result_text:text }:{}) };
    if(body.result_value===undefined && !text) { setError('Enter a numeric result or a text result.'); return; }
    void perform(async()=>{ await request(`/lab/orders/${String(data.get('order'))}/result`,token,body,idemKey({result:data.get('order'),...body})); await refresh(token); form.reset(); setNotice('Lab result draft saved.'); });
  }
  function acknowledgeAlert(alert:CriticalAlert) {
    void perform(async()=>{ await request(`/lab/critical-alerts/${alert.id}/ack`,token,{},idemKey({alert:alert.id})); await refresh(token); setNotice(`Critical alert acknowledged for ${alert.patient_name}.`); });
  }
  function dispensePharmacy(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form); const visit=visits.find(v=>v.id===pharmacyVisit);
    if(!visit) { setError('Select a visit for this dispense.'); return; }
    const body={ patient_id:visit.patient_id,visit_id:visit.id,patient_address:String(data.get('address') ?? '').trim(),
      items:[{ sku:pharmacySku,quantity:Number(data.get('quantity') ?? 1) }] };
    void perform(async()=>{
      const result=await request('/pharmacy/dispense',token,body,idemKey({dispense:visit.id,...body})) as { picks:{batchId:string;quantity:number}[]; invoice_id:string };
      await refresh(token); form.reset(); setNotice(`FEFO dispense recorded · ${result.picks.reduce((sum,pick)=>sum+pick.quantity,0)} units · invoice ${result.invoice_id}.`);
    });
  }
  function createPharmacyReturn(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const body={ patient_id:String(data.get('patient_id') ?? ''), batch_id:String(data.get('batch_id') ?? ''),
      quantity:Number(data.get('quantity') ?? 1), reason:String(data.get('reason') ?? '').trim() };
    if(!body.patient_id || !body.batch_id || !body.reason) { setError('Select patient, batch, and enter a return reason.'); return; }
    void perform(async()=>{
      await request('/pharmacy/returns',token,body,idemKey({returnCreate:body}));
      clearIdem({returnCreate:body}); await refresh(token); form.reset();
      setNotice('Pharmacy return quarantined for inspection.');
    });
  }
  function inspectPharmacyReturn(ret:PharmacyReturn, decision:'APPROVED'|'REJECTED') {
    const body={ decision };
    void perform(async()=>{
      await request(`/pharmacy/returns/${ret.id}/inspect`,token,body,idemKey({inspect:ret.id,decision}));
      clearIdem({inspect:ret.id,decision}); await refresh(token);
      setNotice(`Return ${decision.toLowerCase()} for ${ret.batch_no}.`);
    });
  }
  function cleanBed(bed:IpdBed) {
    const body={ target_status:'AVAILABLE', expected_version:bed.version };
    void perform(async()=>{
      await request(`/ipd/beds/${bed.id}/clean`,token,body,idemKey({clean:bed.id,...body}));
      clearIdem({clean:bed.id,...body}); await refresh(token);
      setNotice(`Bed ${bed.bed_code} marked available.`);
    });
  }
  function admitPatient(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const body={ patient_id:String(data.get('patient_id') ?? ''), doctor_id:String(data.get('doctor_id') ?? ''),
      bed_id:String(data.get('bed_id') ?? ''), admission_reason:String(data.get('admission_reason') ?? '').trim(),
      is_mlc:Boolean(data.get('is_mlc')) };
    if(!body.patient_id || !body.doctor_id || !body.bed_id || !body.admission_reason) {
      setError('Select patient, doctor, bed, and enter an admission reason.'); return;
    }
    void perform(async()=>{
      await request('/ipd/admissions',token,body,idemKey({admit:body}));
      clearIdem({admit:body}); await refresh(token); form.reset();
      setNotice('Patient admitted.');
    });
  }
  function transferBed(event:FormEvent<HTMLFormElement>, admission:IpdAdmission) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const targetBedId=String(data.get('target_bed_id') ?? '');
    if(!targetBedId) { setError('Select a target bed.'); return; }
    const body={ target_bed_id:targetBedId, expected_version:admission.version };
    void perform(async()=>{
      await request(`/ipd/admissions/${admission.id}/transfer`,token,body,idemKey({transfer:admission.id,...body}));
      clearIdem({transfer:admission.id,...body}); await refresh(token); form.reset();
      setNotice(`Transferred ${admission.patient_name} to new bed.`);
    });
  }
  function openMar(admissionId:string) {
    void perform(async()=>{
      const entries=await request(`/ipd/admissions/${admissionId}/mar`,token) as NursingMar[];
      setMarAdmissionId(admissionId); setMarEntries(entries);
    });
  }
  function createMar(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(!marAdmissionId) return;
    const form=event.currentTarget; const data=new FormData(form);
    const parsedMs=Date.parse(String(data.get('scheduled_at') ?? ''));
    if(!Number.isFinite(parsedMs)) { setError('Enter a valid scheduled date and time.'); return; }
    const notes=String(data.get('notes') ?? '').trim();
    const body={ medication_name:String(data.get('medication_name') ?? '').trim(), dose:String(data.get('dose') ?? '').trim(),
      route:String(data.get('route') ?? '').trim(), scheduled_at:new Date(parsedMs).toISOString(), ...(notes?{notes}:{}) };
    void perform(async()=>{
      await request(`/ipd/admissions/${marAdmissionId}/mar`,token,body,idemKey({marCreate:marAdmissionId,...body}));
      clearIdem({marCreate:marAdmissionId,...body});
      const entries=await request(`/ipd/admissions/${marAdmissionId}/mar`,token) as NursingMar[];
      setMarEntries(entries); form.reset();
      setNotice('MAR order added.');
    });
  }
  function administerMar(mar:NursingMar) {
    const body={ status:'GIVEN' };
    void perform(async()=>{
      await request(`/ipd/mar/${mar.id}/administer`,token,body,idemKey({marAdmin:mar.id,...body}));
      clearIdem({marAdmin:mar.id,...body});
      if(marAdmissionId) {
        const entries=await request(`/ipd/admissions/${marAdmissionId}/mar`,token) as NursingMar[];
        setMarEntries(entries);
      }
      setNotice(`MAR ${mar.medication_name} marked given.`);
    });
  }
  function clinicalDischarge(event:FormEvent<HTMLFormElement>, admission:IpdAdmission) {
    event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
    const followUp=String(data.get('follow_up_date') ?? '').trim();
    const body={ expected_version:admission.version, discharge_summary:{
      final_diagnosis:String(data.get('final_diagnosis') ?? '').trim(),
      hospital_course:String(data.get('hospital_course') ?? '').trim(),
      discharge_advice:String(data.get('discharge_advice') ?? '').trim(),
      ...(followUp?{follow_up_date:followUp}:{}),
    } };
    void perform(async()=>{
      await request(`/ipd/admissions/${admission.id}/clinical-discharge`,token,body,idemKey({discharge:admission.id,...body}));
      clearIdem({discharge:admission.id,...body}); await refresh(token);
      setNotice(`Clinical discharge authorized for ${admission.patient_name}.`);
    });
  }
  function billAdmission(admission:IpdAdmission, mode:'PROVISIONAL'|'FINAL') {
    const body={ mode };
    void perform(async()=>{
      const invoice=await request(`/ipd/admissions/${admission.id}/bill`,token,body,idemKey({ipdBill:admission.id,mode})) as Invoice;
      clearIdem({ipdBill:admission.id,mode}); await refresh(token); setSelectedInvoice(invoice.id);
      setNotice(`${mode==='PROVISIONAL'?'Provisional IPD bill':'Final IPD draft invoice'} generated · ${rupees(invoice.total_paise)}.`);
    });
  }
  async function logout() {
    await perform(async()=>{ await request('/auth/logout',token,{}); setToken(''); setContext(null); setPatients([]); setAppointments([]); setAudit([]); setDoctors([]); setVisits([]); setActiveVisit(null); setSelected(''); setServices([]); setInvoices([]); setSelectedInvoice(''); setUpiOrder(null); setQr(''); setLabCatalog([]); setLabOrders([]); setCriticalAlerts([]); setPharmacyItems([]); setPharmacyBatches([]); setPharmacyReturns([]); setScheduleH1([]); setIpdWards([]); setIpdBeds([]); setIpdAdmissions([]); setMarAdmissionId(''); setMarEntries([]); setLabVisit(''); setPharmacyVisit(''); });
  }
  if(!token) return <main className="login-shell">
    <section className="intro"><div className="brand"><span className="brand-mark">+</span> clinic<span className="brand-suffix">workspace</span></div>
      <p className="eyebrow">CARE STARTS WITH CONNECTION</p><h1>A calmer start<br/>to every visit.</h1>
      <p className="intro-copy">One place for your front desk to register patients, coordinate appointments, and keep a clear record of the day.</p>
      <div className="intro-note"><strong>Built around your clinic</strong><span>Branch-scoped access · Clear patient identities · Traceable actions</span></div>
    </section>
    <section className="signin"><div className="demo-tag">LOCAL DEMO · SYNTHETIC DATA ONLY</div><h2>Welcome to your workspace</h2><p className="muted">Sign in with your clinic account and branch.</p>
      <form onSubmit={login}><label>Email<input name="email" type="email" defaultValue="reception@alpha.test" autoComplete="username" required/></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required/></label>
        <label>Branch code<input name="branchCode" defaultValue="A1" required maxLength={20}/></label>
        <button disabled={busy} type="submit">{busy?'Signing in…':'Open workspace'}</button></form>
      {error&&<p role="alert" className="error">{error}</p>}
      <p className="setup-note">Demo accounts and the generated local password are described in the project README. Do not enter real patient information.</p>
    </section></main>;
  const draft = activeVisit?.draft?.content;
  const selectedBill = invoices.find(i => i.id === selectedInvoice);
  const outstanding = selectedBill ? selectedBill.total_paise - selectedBill.paid_paise : 0;
  const availableBeds = ipdBeds.filter(b => b.status === 'AVAILABLE');
  const marAdmission = ipdAdmissions.find(a => a.id === marAdmissionId);
  const canInspectPharmacy = context?.role === 'pharmacist' || context?.role === 'admin';
  const tabs = [
    { id: 'workspace', label: 'Patient workspace' },
    { id: 'queue', label: "Today's queue" },
    { id: 'consult', label: 'Consultation' },
    { id: 'lab', label: 'Lab TAT' },
    { id: 'pharmacy', label: 'Pharmacy' },
    { id: 'ipd', label: 'IPD Wards' },
    { id: 'billing', label: 'Billing & UPI' },
    { id: 'audit', label: 'Activity record' },
  ] as const;
  return <div className="app-shell"><aside><div className="brand"><span className="brand-mark">+</span> clinic</div><p className="nav-caption">FRONT DESK</p>
    {tabs.map(t=><button key={t.id} className={tab===t.id?'nav active':'nav'} onClick={()=>setTab(t.id)}>{t.label}</button>)}
    <div className="aside-foot"><strong>{context?.clinic}</strong><span>{context?.branch}</span><button className="secondary" onClick={()=>void logout()} disabled={busy}>Sign out / switch branch</button></div>
  </aside><main className="workspace"><header><div><p className="eyebrow">{context?.branch_code} · {context?.role}</p><h1>{tab==='audit'?'Activity record':tab==='queue'?"Today's queue":tab==='consult'?'Consultation':tab==='lab'?'Lab TAT board':tab==='pharmacy'?'Pharmacy dispense':tab==='ipd'?'IPD Wards':tab==='billing'?'Billing & UPI':'Your patient workspace'}</h1><p className="muted">{tab==='workspace'?'Every visit starts with the right patient.':tab==='queue'?'Check patients in and move them through the OPD stations.':tab==='consult'?'Draft, sign and lock a prescription.':tab==='lab'?'Track turnaround time, critical results and doctor verification.':tab==='pharmacy'?'Server-side FEFO picks with schedule checks.':tab==='ipd'?'Manage ward beds, admissions, bed transfers, nursing MAR and IPD billing.':tab==='billing'?'Server-priced GST invoices, split tender and TallyPrime XML.':'A traceable record of clinical and front-desk actions.'}</p></div><span className="demo-tag">SYNTHETIC DEMO</span></header>
    {error&&<p role="alert" className="error">{error}</p>}{notice&&<p role="status" className="notice">{notice}</p>}
    {tab==='audit'?<section className="card"><h2>Recent activity</h2><p className="muted">This branch only. Clinical details are excluded from this log.</p>
      {audit.length===0?<p className="empty">No recorded activity yet.</p>:<div className="table-wrap"><table><thead><tr><th>Action</th><th>Recorded</th><th>Record reference</th></tr></thead><tbody>{audit.map(a=><tr key={a.id}><td>{a.action.replaceAll('_',' ')}</td><td>{new Date(a.occurred_at).toLocaleString()}</td><td className="reference">{a.entity_id}</td></tr>)}</tbody></table></div>}</section>:
    tab==='queue'?<>
      <div className="forms-grid"><section className="card"><div className="card-title"><h2>Check in a patient</h2><span className="pill">QUEUE</span></div><p className="muted">A daily token is issued per branch. Assigning a doctor sends the visit to their queue.</p>
        <form onSubmit={checkIn}>
          <label>Patient<select name="patient" required><option value="">Select a registered patient</option>{patients.map(p=><option key={p.id} value={p.id}>{p.name} · {p.uhid}</option>)}</select></label>
          <label>Appointment <span>(optional · links this token)</span><select name="appointment" defaultValue=""><option value="">Walk-in</option>{appointments.filter(a=>a.status==='BOOKED').map(a=><option key={a.id} value={a.id}>{a.patient_name} · {new Date(a.starts_at).toLocaleString()}</option>)}</select></label>
          <label>Doctor <span>(optional)</span><select name="doctor" defaultValue=""><option value="">Unassigned</option>{doctors.map(d=><option key={d.id} value={d.id}>{d.display_name}</option>)}</select></label>
          <button type="submit" disabled={busy||!patients.length}>Check in</button></form></section>
      <section className="card"><h2>Queue snapshot</h2><div className="stats"><div><strong>{visits.filter(v=>!['COMPLETED','NO_SHOW'].includes(v.state)).length}</strong><span>Active visits</span></div><div><strong>{visits.filter(v=>v.state==='IN_CONSULT').length}</strong><span>In consultation</span></div></div><p className="muted">Tokens are ordered per branch for today.</p></section></div>
      <section className="card bookings"><h2>Today&apos;s visits</h2>{visits.length===0?<p className="empty">No visits checked in yet.</p>:<div className="table-wrap"><table><thead><tr><th>Token</th><th>Patient</th><th>Doctor</th><th>State</th><th>Actions</th></tr></thead><tbody>{visits.map(v=><tr key={v.id}><td>{v.token_no}</td><td>{v.patient_name}<br/><span className="reference">{v.uhid}</span></td><td>{v.doctor_name ?? 'Unassigned'}</td><td><span className="pill">{v.state.replaceAll('_',' ')}</span></td><td>
        {v.state==='CHECKED_IN'&&<button className="secondary" disabled={busy} onClick={()=>move(v,'WAITING_DOCTOR')}>Send to doctor</button>}
        {v.state==='WAITING_DOCTOR'&&<button className="secondary" disabled={busy} onClick={()=>move(v,'IN_CONSULT')}>Start consult</button>}
        {v.state==='IN_CONSULT'&&<><button className="secondary" disabled={busy} onClick={()=>openConsult(v)}>Open</button> <button className="secondary" disabled={busy} onClick={()=>move(v,'COMPLETED')}>Complete</button></>}
        {!['COMPLETED','NO_SHOW'].includes(v.state)&&<button className="secondary" disabled={busy} onClick={()=>move(v,'NO_SHOW')}>No show</button>}
      </td></tr>)}</tbody></table></div>}</section></>:
    tab==='consult'?<>
      {!activeVisit?<section className="card"><h2>Open a consultation</h2><p className="empty">Choose a visit from the queue and select “Open” to start the consultation.</p></section>:
      <><section className="card"><div className="card-title"><h2>{activeVisit.patient_name}</h2><span className="pill">{activeVisit.uhid} · token {activeVisit.token_no}</span></div><p className="muted">Doctor: {activeVisit.doctor_name ?? 'Unassigned'} · State: {activeVisit.state.replaceAll('_',' ')} · Language drives the PDF.</p>
        {activeVisit.document?.status==='SIGNED'?<p className="notice">Signed · v{activeVisit.document.current_version}. Signed prescriptions are immutable; record an addendum for corrections.</p>:<p className="muted">Unsigned draft. Signing locks the exact saved version.</p>}
      </section>
      <section className="card"><h2>Consultation notes</h2>
        <form key={activeVisit.id} onSubmit={saveDraft}>
          <label>Complaints <span>(one per line: text | duration)</span><textarea name="complaints" rows={2} defaultValue={joinComplaints(draft ?? {})} placeholder="Fever | 3 days"/></label>
          <label>Observations <span>(value | unit | code)</span><textarea name="observations" rows={2} defaultValue={joinObservations(draft ?? {})} placeholder="37.8 | °C | 8310-5"/></label>
          <div className="field-row"><label>Allergy status<select name="allergy_status" defaultValue={String(draft?.allergy_status ?? 'UNKNOWN')}><option value="UNKNOWN">Unknown</option><option value="NONE_REPORTED">None reported</option><option value="KNOWN">Known</option></select></label><label>Language<select name="language" defaultValue={String(draft?.language ?? 'en')}><option value="en">English</option><option value="hi">हिन्दी</option><option value="mr">मराठी</option></select></label></div>
          <label>Allergies <span>(substance | reaction | severity)</span><textarea name="allergies" rows={2} defaultValue={joinAllergies(draft ?? {})} placeholder="Penicillin | rash | moderate"/></label>
          <label>Assessment<textarea name="assessment" rows={2} defaultValue={String(draft?.assessment ?? '')} placeholder="Clinical impression (clinician-authored)"/></label>
          <label>Medications <span>(name | dose | route | frequency | duration | instructions)</span><textarea name="medications" rows={3} defaultValue={joinMedications(draft ?? {})} placeholder="Paracetamol 500 mg | 1 tab | oral | twice daily | 3 days | after food"/></label>
          <div className="field-row"><label>Follow-up date <span>(optional)</span><input name="follow_date" type="date" defaultValue={String((draft?.follow_up as {date?:string}|undefined)?.date ?? '')}/></label><label>Follow-up note <span>(optional)</span><input name="follow_instructions" defaultValue={String((draft?.follow_up as {instructions?:string}|undefined)?.instructions ?? '')} placeholder="Review if fever persists"/></label></div>
          <button type="submit" disabled={busy||activeVisit.document?.status==='SIGNED'}>Save draft</button>
        </form>
      </section>
      <section className="card"><h2>Sign &amp; documents</h2>
        {activeVisit.document?.status==='SIGNED'
          ?<div><button type="button" disabled={busy} onClick={()=>void downloadPdf(activeVisit.document?.id,activeVisit.document?.current_version ?? 1)}>Download signed PDF</button>
            <form onSubmit={addAddendum}><label>Addendum note<textarea name="note" rows={2} required/></label><label>Reason <span>(optional)</span><input name="reason" maxLength={200}/></label><button type="submit" disabled={busy}>Record addendum</button></form></div>
          :<div><p className="muted">Save the draft first, then sign the exact reviewed version. Unsigned previews are available to the authoring doctor only.</p><button type="button" disabled={busy||!saved||context?.role!=='doctor'} onClick={signDocument}>Sign prescription</button>{saved&&context?.role==='doctor'&&<button type="button" className="secondary" disabled={busy} onClick={()=>void downloadPdf(activeVisit.document?.id,saved.version)}>Preview draft PDF</button>}</div>}
      </section></>}
    </>:
    tab==='lab'?<>
      <div className="forms-grid"><section className="card"><div className="card-title"><h2>Order a lab test</h2><span className="pill">TAT</span></div>
        <p className="muted">Sample collection starts the turnaround clock. Warning at 75% and breach at 90% of target.</p>
        <form onSubmit={createLabOrder}>
          <label>Visit<select name="visit" value={labVisit} onChange={e=>setLabVisit(e.target.value)} required><option value="">Select a visit</option>{visits.map(v=><option key={v.id} value={v.id}>Token {v.token_no} · {v.patient_name}</option>)}</select></label>
          <label>Test<select name="test" value={labTest} onChange={e=>setLabTest(e.target.value)} required>{labCatalog.map(t=><option key={t.id} value={t.code}>{t.name} · {t.tat_target_minutes} min · {t.unit}</option>)}</select></label>
          <button type="submit" disabled={busy||!visits.length||!labCatalog.length}>Create lab order</button></form></section>
      <section className="card"><h2>Enter a result draft</h2><p className="muted">Lab technicians draft results; only a registered doctor verifies them.</p>
        <form onSubmit={saveLabResult}>
          <label>Order<select name="order" defaultValue="" required><option value="">Select an active order</option>{labOrders.filter(o=>!['ORDERED','VERIFIED','CANCELLED'].includes(o.status)).map(o=><option key={o.id} value={o.id}>{o.patient_name} · {o.test_name}</option>)}</select></label>
          <div className="field-row"><label>Numeric result<input name="value" type="number" step="any" placeholder="130"/></label><label>Text result<input name="text" placeholder="Positive"/></label></div>
          <label>Unit<input name="unit" defaultValue="mg/dL" required/></label><button type="submit" disabled={busy}>Save result draft</button></form></section></div>
      <section className="card bookings"><div className="card-title"><h2>Lab TAT board</h2><span className="pill">100 MOST RECENT</span></div>
        {labOrders.length===0?<p className="empty">No lab orders yet.</p>:<div className="table-wrap"><table><thead><tr><th>Patient</th><th>Test</th><th>State</th><th>SLA</th><th>Result</th><th>Actions</th></tr></thead><tbody>
          {labOrders.map(o=><tr key={o.id}><td>{o.patient_name}</td><td>{o.test_name}</td><td><span className="pill">{o.status.replaceAll('_',' ')}</span></td>
            <td>{o.sla?<span className="pill">{o.sla.replaceAll('_',' ')}</span>:'—'}</td><td>{o.result_text ?? (o.result_value!==null?String(o.result_value):'—')}{o.is_critical&&<strong> · CRITICAL</strong>}</td><td>
              {o.status==='ORDERED'&&<button className="secondary" disabled={busy} onClick={()=>labAction(o,'sample')}>Collect sample</button>}
              {o.status==='SAMPLE_COLLECTED'&&<button className="secondary" disabled={busy} onClick={()=>labAction(o,'process')}>Start process</button>}
              {o.status==='RESULT_DRAFT'&&context?.role==='doctor'&&<button className="secondary" disabled={busy} onClick={()=>labAction(o,'verify')}>Verify result</button>}
            </td></tr>)}
        </tbody></table></div>}</section>
      <section className="card"><div className="card-title"><h2>Critical alerts</h2><span className="pill">DOCTOR ACK</span></div>
        {criticalAlerts.length===0?<p className="empty">No critical alerts.</p>:<div className="table-wrap"><table><thead><tr><th>Patient</th><th>Test</th><th>Raised</th><th>Actions</th></tr></thead><tbody>
          {criticalAlerts.map(a=><tr key={a.id}><td>{a.patient_name}</td><td>{a.test_name}</td><td>{new Date(a.created_at).toLocaleString()}</td><td>
            {a.closed_at?<span className="pill">ACKNOWLEDGED</span>:<button className="secondary" disabled={busy||context?.role!=='doctor'} onClick={()=>acknowledgeAlert(a)}>Acknowledge critical</button>}
          </td></tr>)}
        </tbody></table></div>}</section>
    </>:
    tab==='pharmacy'?<>
      <div className="forms-grid"><section className="card"><div className="card-title"><h2>Dispense stock</h2><span className="pill">FEFO</span></div>
        <p className="muted">The server picks the earliest non-quarantined, unexpired batch and enforces schedule rules.</p>
        <form onSubmit={dispensePharmacy}>
          <label>Visit<select name="visit" value={pharmacyVisit} onChange={e=>setPharmacyVisit(e.target.value)} required><option value="">Select a visit</option>{visits.map(v=><option key={v.id} value={v.id}>Token {v.token_no} · {v.patient_name}</option>)}</select></label>
          <label>Item<select name="sku" value={pharmacySku} onChange={e=>setPharmacySku(e.target.value)} required>{pharmacyItems.map(i=><option key={i.id} value={i.sku}>{i.sku} · {i.brand_name} · {i.schedule_class}</option>)}</select></label>
          <div className="field-row"><label>Quantity<input name="quantity" type="number" min={1} max={9999} value={pharmacyQty} onChange={e=>setPharmacyQty(e.target.value)} required/></label><label>Patient address<input name="address" defaultValue="Synthetic address · Test city" required/></label></div>
          <button type="submit" disabled={busy||!visits.length||!pharmacyItems.length}>Dispense FEFO stock</button></form></section>
      <section className="card"><h2>Batch snapshot</h2><div className="stats"><div><strong>{pharmacyItems.length}</strong><span>Active items</span></div><div><strong>{pharmacyBatches.filter(b=>!b.quarantined&&b.qty_on_hand>0).length}</strong><span>Sellable batches</span></div></div></section></div>
      <section className="card bookings"><h2>Pharmacy batches</h2>{pharmacyBatches.length===0?<p className="empty">No pharmacy stock yet.</p>:<div className="table-wrap"><table><thead><tr><th>SKU</th><th>Batch</th><th>Expiry</th><th>On hand</th><th>Status</th></tr></thead><tbody>
        {pharmacyBatches.map(b=><tr key={b.id}><td>{b.sku}</td><td className="reference">{b.batch_no}</td><td>{new Date(b.expiry_date).toLocaleDateString()}</td><td>{b.qty_on_hand}</td><td><span className="pill">{b.quarantined?'QUARANTINED':'SELLABLE'}</span></td></tr>)}
      </tbody></table></div>}</section>
      <div className="forms-grid bookings">
        <section className="card"><div className="card-title"><h2>Quarantine return</h2><span className="pill">RETURNS</span></div>
          <p className="muted">Returned stock is quarantined on receipt and inspected before returning to sellable stock.</p>
          <form onSubmit={createPharmacyReturn}>
            <label>Patient<select name="patient_id" defaultValue="" required><option value="">Select a patient</option>{patients.map(p=><option key={p.id} value={p.id}>{p.name} · {p.uhid}</option>)}</select></label>
            <label>Batch<select name="batch_id" defaultValue="" required><option value="">Select a batch</option>{pharmacyBatches.map(b=><option key={b.id} value={b.id}>{b.sku} · {b.batch_no} · qty {b.qty_on_hand}</option>)}</select></label>
            <div className="field-row"><label>Quantity<input name="quantity" type="number" min={1} max={9999} defaultValue="1" required/></label><label>Reason<input name="reason" maxLength={240} placeholder="Damaged seal / patient return" required/></label></div>
            <button type="submit" disabled={busy||!canInspectPharmacy||!patients.length||!pharmacyBatches.length}>Quarantine return</button>
          </form>
        </section>
        <section className="card"><div className="card-title"><h2>Return inspections</h2><span className="pill">QA</span></div>
          {!canInspectPharmacy?<p className="empty">Pharmacist or admin role required to view return quarantine records.</p>:
          pharmacyReturns.length===0?<p className="empty">No return quarantine entries yet.</p>:<div className="table-wrap"><table><thead><tr><th>Patient</th><th>Batch</th><th>Qty</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            {pharmacyReturns.map(r=><tr key={r.id}><td>{r.patient_name}<br/><span className="reference">{r.uhid}</span></td><td className="reference">{r.sku} · {r.batch_no}</td><td>{r.quantity}</td><td>{r.reason}</td><td><span className="pill">{r.status}</span></td><td>
              {r.status==='QUARANTINED'&&<><button type="button" className="secondary" disabled={busy} onClick={()=>inspectPharmacyReturn(r,'APPROVED')}>Approve</button> <button type="button" className="secondary" disabled={busy} onClick={()=>inspectPharmacyReturn(r,'REJECTED')}>Reject</button></>}
            </td></tr>)}
          </tbody></table></div>}
        </section>
      </div>
      <section className="card bookings"><div className="card-title"><h2>Schedule H1 register</h2><span className="pill">STATUTORY</span></div>
        {!canInspectPharmacy?<p className="empty">Pharmacist or admin role required to view the Schedule H1 register.</p>:
        scheduleH1.length===0?<p className="empty">No Schedule H1 dispenses recorded yet.</p>:<div className="table-wrap"><table><thead><tr><th>Drug</th><th>Batch</th><th>Patient</th><th>Doctor reg no</th><th>Qty</th><th>Recorded</th></tr></thead><tbody>
          {scheduleH1.map(entry=><tr key={entry.id}><td>{entry.drug_name}</td><td className="reference">{entry.batch_no}</td><td>{entry.patient_name}</td><td className="reference">{entry.doctor_reg_no}</td><td>{entry.quantity}</td><td>{new Date(entry.created_at).toLocaleString()}</td></tr>)}
        </tbody></table></div>}
      </section>
    </>:
    tab==='ipd'?<>
      <div className="stats"><div><strong>{ipdBeds.length}</strong><span>Total ward beds</span></div><div><strong>{availableBeds.length}</strong><span>Available beds</span></div><div><strong>{ipdAdmissions.filter(a=>['ADMITTED','CLINICALLY_DISCHARGED'].includes(a.status)).length}</strong><span>Active admissions</span></div></div>
      <div className="forms-grid">
        <section className="card"><div className="card-title"><h2>Admit patient</h2><span className="pill">IPD</span></div>
          <p className="muted">Assign an available bed and admitting doctor to start an inpatient stay.</p>
          <form onSubmit={admitPatient}>
            <label>Patient<select name="patient_id" defaultValue="" required><option value="">Select a registered patient</option>{patients.map(p=><option key={p.id} value={p.id}>{p.name} · {p.uhid}</option>)}</select></label>
            <label>Admitting doctor<select name="doctor_id" defaultValue="" required><option value="">Select a doctor</option>{doctors.map(d=><option key={d.id} value={d.id}>{d.display_name}</option>)}</select></label>
            <label>Bed<select name="bed_id" defaultValue="" required><option value="">Select an available bed</option>{availableBeds.map(b=><option key={b.id} value={b.id}>{b.ward_name} · {b.bed_code} · {rupees(b.daily_tariff_paise)}/day</option>)}</select></label>
            <label>Admission reason<input name="admission_reason" maxLength={500} placeholder="Inpatient observation / acute care" required/></label>
            <label className="checkbox"><input name="is_mlc" type="checkbox"/>Medico-legal case (MLC)</label>
            <button type="submit" disabled={busy||!['reception','admin','doctor','nurse'].includes(context?.role??'')||!patients.length||!doctors.length||!availableBeds.length}>Admit patient</button>
          </form>
        </section>
        <section className="card"><div className="card-title"><h2>Wards</h2><span className="pill">TARIFFS</span></div>
          {ipdWards.length===0?<p className="empty">No active wards configured.</p>:<div className="table-wrap"><table><thead><tr><th>Ward</th><th>Type</th><th>Daily tariff</th><th>Available</th></tr></thead><tbody>
            {ipdWards.map(w=><tr key={w.id}><td>{w.name}</td><td><span className="pill">{w.ward_type}</span></td><td>{rupees(w.daily_tariff_paise)}</td><td>{w.available_beds} / {w.total_beds}</td></tr>)}
          </tbody></table></div>}
        </section>
      </div>
      <section className="card bookings"><div className="card-title"><h2>Bed Board</h2><span className="pill">REAL-TIME</span></div>
        {ipdBeds.length===0?<p className="empty">No beds configured.</p>:<div className="table-wrap"><table><thead><tr><th>Ward</th><th>Type</th><th>Daily tariff</th><th>Bed</th><th>Status</th><th>Occupied patient</th><th>Actions</th></tr></thead><tbody>
          {ipdBeds.map(b=><tr key={b.id}><td>{b.ward_name}</td><td>{b.ward_type}</td><td>{rupees(b.daily_tariff_paise)}</td><td className="reference">{b.bed_code}</td><td><span className="pill">{b.status}</span></td>
            <td>{b.patient_name?<>{b.patient_name}<br/><span className="reference">{b.uhid}</span></>:'—'}</td>
            <td>{b.status==='CLEANING'&&['nurse','admin','reception'].includes(context?.role??'')&&<button type="button" className="secondary" disabled={busy} onClick={()=>cleanBed(b)}>Mark Clean / Available</button>}</td></tr>)}
        </tbody></table></div>}
      </section>
      <section className="card bookings"><div className="card-title"><h2>Admissions</h2><span className="pill">STAYS &amp; DISCHARGE</span></div>
        {ipdAdmissions.length===0?<p className="empty">No admissions recorded yet.</p>:<div style={{display:'grid',gap:'1rem'}}>
          {ipdAdmissions.map(a=><article key={a.id} className="card">
            <div className="card-title"><strong>{a.patient_name} · <span className="reference">{a.uhid}</span></strong><span><span className="pill">{a.status}</span>{a.is_mlc&&<> <span className="pill">MLC</span></>}</span></div>
            <p className="muted">Doctor: {a.doctor_name} · Bed: {a.ward_name} ({a.bed_code}, {rupees(a.daily_tariff_paise)}/day) · Reason: {a.admission_reason}</p>
            <p className="muted"><strong>Stay history:</strong> {a.bed_stays.map(s=>`${s.ward_name} (${s.bed_code}) ${new Date(s.started_at).toLocaleString()} → ${s.ended_at?new Date(s.ended_at).toLocaleString():'Active'}`).join(' | ')}</p>
            {a.discharge_summary&&<p className="notice">Discharge summary · Diagnosis: {a.discharge_summary.final_diagnosis} · Course: {a.discharge_summary.hospital_course} · Advice: {a.discharge_summary.discharge_advice}</p>}
            <div style={{display:'flex',flexWrap:'wrap',gap:'.6rem',marginBottom:'.8rem'}}>
              <button type="button" className="secondary" disabled={busy} onClick={()=>openMar(a.id)}>Open MAR</button>
              {['billing','admin'].includes(context?.role??'')&&a.status!=='CANCELLED'&&<>
                <button type="button" className="secondary" disabled={busy} onClick={()=>billAdmission(a,'PROVISIONAL')}>Generate Provisional Bill</button>
                <button type="button" disabled={busy} onClick={()=>billAdmission(a,'FINAL')}>Generate Final Bill</button>
              </>}
            </div>
            {a.status==='ADMITTED'&&['reception','admin','doctor','nurse'].includes(context?.role??'')&&
              <form onSubmit={e=>transferBed(e,a)} style={{marginBottom:'.8rem'}}><div className="field-row">
                <label>Transfer to bed<select name="target_bed_id" aria-label={`Transfer bed for ${a.patient_name}`} defaultValue="" required><option value="">Select target bed</option>{availableBeds.filter(b=>b.id!==a.current_bed_id).map(b=><option key={b.id} value={b.id}>{b.ward_name} · {b.bed_code}</option>)}</select></label>
                <button type="submit" className="secondary" disabled={busy||!availableBeds.some(b=>b.id!==a.current_bed_id)}>Transfer bed</button>
              </div></form>}
            {a.status==='ADMITTED'&&context?.role==='doctor'&&
              <form onSubmit={e=>clinicalDischarge(e,a)}>
                <label>Final diagnosis<input name="final_diagnosis" required maxLength={1000} placeholder="Resolved clinical diagnosis"/></label>
                <label>Hospital course<textarea name="hospital_course" rows={2} required maxLength={5000} placeholder="Clinical course during admission"/></label>
                <label>Discharge advice<textarea name="discharge_advice" rows={2} required maxLength={2000} placeholder="Medications and follow-up instructions"/></label>
                <button type="submit" disabled={busy}>Clinical discharge</button>
              </form>}
          </article>)}
        </div>}
      </section>
      {marAdmission&&<section className="card bookings"><div className="card-title"><h2>Nursing MAR · {marAdmission.patient_name}</h2><span className="pill">{marAdmission.bed_code}</span></div>
        {marEntries.length===0?<p className="empty">No MAR orders scheduled yet.</p>:<div className="table-wrap"><table><thead><tr><th>Medication</th><th>Dose</th><th>Route</th><th>Scheduled</th><th>Status</th><th>Administered</th><th>Actions</th></tr></thead><tbody>
          {marEntries.map(m=><tr key={m.id}><td>{m.medication_name}{m.notes&&<><br/><span className="muted">{m.notes}</span></>}</td><td>{m.dose}</td><td>{m.route}</td><td>{new Date(m.scheduled_at).toLocaleString()}</td><td><span className="pill">{m.status}</span></td>
            <td>{m.administered_at?`${m.nurse_name ?? 'Staff'} · ${new Date(m.administered_at).toLocaleString()}`:'—'}</td>
            <td>{m.status==='SCHEDULED'&&['nurse','doctor'].includes(context?.role??'')&&<button type="button" className="secondary" disabled={busy} onClick={()=>administerMar(m)}>Mark Given</button>}</td></tr>)}
        </tbody></table></div>}
        {['ADMITTED','CLINICALLY_DISCHARGED'].includes(marAdmission.status)&&['doctor','nurse'].includes(context?.role??'')&&
          <form onSubmit={createMar} style={{marginTop:'1rem'}}>
            <div className="field-row"><label>Medication<input name="medication_name" required maxLength={200} placeholder="Paracetamol 500mg"/></label><label>Dose<input name="dose" required maxLength={100} placeholder="500 mg"/></label></div>
            <div className="field-row"><label>Route<input name="route" required maxLength={50} placeholder="Oral"/></label><label>Scheduled at<input name="scheduled_at" type="datetime-local" step="1" required/></label></div>
            <label>Notes <span>(optional)</span><input name="notes" maxLength={500} placeholder="After food"/></label>
            <button type="submit" disabled={busy}>Add MAR order</button>
          </form>}
      </section>}
    </>:
    tab==='billing'?<>
      <div className="forms-grid"><section className="card"><div className="card-title"><h2>Create an invoice</h2><span className="pill">GST</span></div>
        <p className="muted">Service prices and effective-dated tax rates come from the server catalog. Client amounts are never trusted.</p>
        <form onSubmit={createBill}>
          <label>Visit<select name="visit" value={billVisit} onChange={e=>setBillVisit(e.target.value)} required><option value="">Select a checked-in visit</option>{visits.map(v=><option key={v.id} value={v.id}>Token {v.token_no} · {v.patient_name}</option>)}</select></label>
          <label>Service<select name="service" value={billService} onChange={e=>setBillService(e.target.value)} required>{services.map(s=><option key={s.code} value={s.code}>{s.description} · {rupees(s.default_price_paise)} · {s.tax_rule_code}</option>)}</select></label>
          <label>Quantity<input name="quantity" type="number" min={1} max={1000} value={billQty} onChange={e=>setBillQty(e.target.value)} required/></label>
          <button type="submit" disabled={busy||!visits.length||!services.length}>Create draft invoice</button>
        </form></section>
      <section className="card"><div className="card-title"><h2>Collect payment</h2>{selectedBill&&<span className="pill">{selectedBill.status==='PROVISIONAL'?'PROVISIONAL':selectedBill.invoice_type ?? 'OPD'}</span>}</div>
        <p className="muted">{selectedBill ? `${selectedBill.patient_name} · ${selectedBill.invoice_no ?? (selectedBill.status==='PROVISIONAL'?'provisional':'draft')} · outstanding ${rupees(outstanding)}` : 'Select an invoice below to collect cash or create a sandbox UPI order.'}</p>
        {selectedBill?.status==='DRAFT'&&<button className="secondary" type="button" disabled={busy} onClick={finalizeSelected}>Finalize selected draft</button>}
        {selectedBill?.status==='PROVISIONAL'&&<p className="muted">Provisional IPD estimate cannot be finalized or paid directly. Generate a Final IPD bill when ready.</p>}
        {selectedBill&&['FINALIZED','PARTIALLY_PAID'].includes(selectedBill.status)&&<>
          <form key={`${selectedBill.id}-${selectedBill.version}`} onSubmit={cashPay}><label>Cash amount (₹)<input name="cash" type="number" min="0.01" step="0.01" defaultValue={(outstanding/100).toFixed(2)}/></label>
            <button type="submit" disabled={busy||outstanding<=0}>Record cash</button></form>
          <button className="secondary" type="button" disabled={busy||outstanding<=0} onClick={upiOrderSelected}>Create UPI QR</button>
        </>}
        {upiOrder&&qr&&<div className="upi-qr"><img src={qr} alt="Sandbox UPI QR" width={220} height={220}/><p className="reference">{upiOrder.upi_uri}</p><p className="muted">Order {upiOrder.provider_order_id} · {rupees(upiOrder.amount_paise)} · {upiOrder.status}</p></div>}
      </section></div>
      <section className="card"><div className="card-title"><h2>Invoices</h2><span className="pill">INV/{context?.branch_code}/FY/SEQ</span></div>
        {invoices.length===0?<p className="empty">No invoices yet.</p>:<div className="table-wrap"><table><thead><tr><th>Select</th><th>Type</th><th>Invoice</th><th>Patient</th><th>Status</th><th>Total</th><th>Finalized</th></tr></thead><tbody>
          {invoices.map(inv=><tr key={inv.id}><td><input type="radio" name="selectedInvoice" aria-label={`Select invoice ${inv.invoice_no ?? inv.id}`} checked={selectedInvoice===inv.id} onChange={()=>setSelectedInvoice(inv.id)}/></td>
            <td><span className="pill">{inv.invoice_type ?? 'OPD'}</span></td>
            <td className="reference">{inv.invoice_no ?? (inv.status==='PROVISIONAL'?`Provisional v${inv.version}`:`Draft v${inv.version}`)}</td><td>{inv.patient_name}<br/><span className="reference">{inv.uhid}{inv.token_no!==null&&inv.token_no!==undefined?` · token ${inv.token_no}`:inv.admission_id?' · IPD':''}</span></td>
            <td><span className="pill">{inv.status==='PROVISIONAL'?'PROVISIONAL':inv.status.replaceAll('_',' ')}</span></td><td>{rupees(inv.total_paise)}<br/><span className="muted">Paid {rupees(inv.paid_paise)}</span></td>
            <td>{inv.finalized_at ? new Date(inv.finalized_at).toLocaleString() : '—'}</td></tr>)}
        </tbody></table></div>}
      </section>
      <section className="card"><div className="card-title"><h2>TallyPrime export</h2><span className="pill">XML</span></div>
        <p className="muted">Consolidated daily OPD Sales vouchers with balanced Debit/Credit entries.</p>
        <form onSubmit={downloadTally}><label>Export date<input name="date" type="date" defaultValue={new Date().toISOString().slice(0,10)} required/></label><button type="submit" disabled={busy||context?.role!=='billing'&&context?.role!=='admin'}>Download consolidated XML</button></form>
      </section>
    </>:
    <><div className="stats"><div><strong>{patients.length}</strong><span>Recent patients · up to 100</span></div><div><strong>{appointments.length}</strong><span>Recent bookings · up to 100</span></div><div><strong>{doctors.length}</strong><span>Available branch doctors</span></div></div>
    <div className="forms-grid"><section className="card"><div className="card-title"><h2>Register a patient</h2><span className="pill">REGISTRATION</span></div><p className="muted">Unknown details can be added later. ABHA is optional.</p>
      <form onSubmit={searchPatients}><label>Search patients <span>(name, phone or UHID)</span><input name="q" placeholder="Search existing patients"/></label><button className="secondary" type="submit" disabled={busy}>Search</button></form>
      <form onSubmit={register}><label>Patient name<input name="name" required maxLength={160} placeholder="Patient display name"/></label>
        <div className="field-row"><label>Date of birth <span>(optional)</span><input name="dob" type="date"/></label><label>Phone <span>(optional)</span><input name="phone" type="tel" placeholder="10–15 digits" pattern="\+?[0-9]{10,15}"/></label></div>
        <div className="field-row"><label>Gender<select name="gender" defaultValue="unknown"><option value="unknown">Unknown</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label><label>DOB precision <span>(optional)</span><select name="dob_precision" defaultValue=""><option value="">Exact (default)</option><option value="MONTH_YEAR">Month &amp; year</option><option value="ESTIMATED_YEAR">Estimated year</option></select></label></div>
        <label>ABHA number <span>(optional · unverified)</span><input name="abha" inputMode="numeric" pattern="[0-9]{14}" maxLength={14} placeholder="14 digits"/></label>
        <label className="checkbox"><input name="temporary" type="checkbox"/>Use a temporary patient identity</label><button type="submit" disabled={busy}>{busy?'Saving…':'Register patient'}</button></form></section>
    <section className="card"><div className="card-title"><h2>Book an appointment</h2><span className="pill">OPD</span></div><p className="muted">Bookings are checked against the doctor’s existing slots.</p><form onSubmit={book}>
      <label>Patient<select name="patient" value={selected} onChange={e=>setSelected(e.target.value)} required><option value="">Select a registered patient</option>{patients.map(p=><option key={p.id} value={p.id}>{p.name} · {p.uhid}</option>)}</select></label>
      <label>Doctor<select name="doctor" required><option value="">Select a doctor</option>{doctors.map(d=><option key={d.id} value={d.id}>{d.display_name}</option>)}</select></label>
      <div className="field-row"><label>Start time <span>(your local time)</span><input name="start" type="datetime-local" step="1" required/></label><label>Duration<select name="duration" defaultValue="30"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">60 minutes</option></select></label></div>
      <button type="submit" disabled={busy||!patients.length}>Confirm appointment</button></form></section></div>
    <section className="card bookings"><h2>Appointments</h2>{appointments.length===0?<p className="empty">Your first appointment will appear here. Register a patient to get started.</p>:<div className="table-wrap"><table><thead><tr><th>Patient</th><th>Doctor</th><th>Scheduled time</th><th>Status</th></tr></thead><tbody>{appointments.map(a=><tr key={a.id}><td>{a.patient_name}</td><td>{a.doctor_name}</td><td>{new Date(a.starts_at).toLocaleString()}</td><td><span className="pill">{a.status}</span></td></tr>)}</tbody></table></div>}</section></>}
    <footer>Local foundation prototype · ABHA verification and ABDM exchange are not connected.</footer>
  </main></div>;
}
