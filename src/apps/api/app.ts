import 'reflect-metadata';
import { Module, Controller, Get, Post, Put, Body, Req, Res, Query, Param, Headers, Inject, Catch, HttpException, type ExceptionFilter, type ArgumentsHost, BadRequestException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express, { type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import { getDisplayString } from '@medplum/core';
import { Store, type PatientScope, type Scope } from './store';
import { reportErrorToGlitchTip } from '../../packages/observability/glitchtip';
import { patientInput, patientUpdateInput, appointmentInput, rescheduleAppointmentInput, toFhirPatient } from '../../packages/contracts/registration';
import { addendumInput, checkInInput, draftInput, reassignInput, signInput, transitionInput } from '../../packages/contracts/consultation';
import { cashPaymentInput, finalizeInput, invoiceInput, orderInput } from '../../packages/contracts/billing';
import {
  emptyInput as labEmptyInput,
  labOrderInput,
  labResultDraftInput,
  labSampleInput,
  pharmacyDispenseInput,
  pharmacyItemInput,
  pharmacyStockReceiptInput,
  pharmacyReturnInput,
  pharmacyReturnInspectInput,
} from '../../packages/contracts/lab-pharmacy';
import {
  admitInput,
  bedCleanInput,
  clinicalDischargeInput,
  ipdBillInput,
  marInput,
  marUpdateInput,
  transferBedInput,
  wardIndentClearInput,
  wardIndentInput,
  wardIndentReturnInput,
} from '../../packages/contracts/ipd';
import { dischargeCompleteInput, tpaAdjudicateInput, tpaSettleInput, tpaSubmitInput } from '../../packages/contracts/nhcx';
import { branchModuleKeys } from '../../packages/contracts/enterprise-modules';
type ScopedRequest = Request & { scope: Scope; patientScope?: PatientScope; requestId: string };
type PatientRequest = Request & { patientScope: PatientScope; requestId: string };
function clientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  const raw = (forwarded ? forwarded.split(',')[0] : undefined) ?? req.ip ?? req.socket.remoteAddress ?? 'unknown';
  const trimmed = raw.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}
function key(req: Request) {
  const value = req.header('Idempotency-Key');
  if (!value || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new BadRequestException('Idempotency-Key required (1–100 letters, digits, underscores or hyphens)');
  return value;
}
const pageParams = (limit?: string,offset?: string) => z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).parse({ limit,offset });
function exposePage<T>(res: Response,page: {items:T[];total:number;limit:number;offset:number}) {
  res.setHeader('X-Total-Count',String(page.total));
  res.setHeader('X-Limit',String(page.limit));
  res.setHeader('X-Offset',String(page.offset));
  if (page.offset+page.items.length<page.total) res.setHeader('X-Next-Offset',String(page.offset+page.items.length));
  return page.items;
}
@Catch()
class SafeErrors implements ExceptionFilter {
  catch(error: unknown,host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<ScopedRequest>();
    const status = error instanceof ZodError ? 400 : error instanceof HttpException ? error.getStatus() : 500;
    if (status >= 500) {
      void reportErrorToGlitchTip(error, { service: 'clinic-api', platform: 'node', requestId: req.requestId, method: req.method, route: req.path });
    }
    res.status(status).json({ statusCode: status, message: error instanceof ZodError ? 'Invalid request fields' : error instanceof HttpException ? error.message : 'Request failed', requestId: req.requestId });
  }
}
@Controller()
class ClinicController {
  constructor(@Inject(Store) private readonly store: Store) {}
  @Get('health') health() { return this.store.health(); }
  @Post('auth/login') login(@Req() req: ScopedRequest,@Body() body: unknown) {
    const data = z.strictObject({ email:z.email().max(200), password:z.string().min(1).max(200), branchCode:z.string().min(1).max(20) }).parse(body);
    return this.store.login(data.email.toLowerCase(),data.password,data.branchCode,clientIp(req),req.requestId);
  }
  @Post('auth/refresh') refresh(@Req() req: ScopedRequest) {
    return this.store.refreshSession(req.scope,req.requestId,clientIp(req));
  }
  @Get('auth/session') session(@Req() req: ScopedRequest) {
    return this.store.sessionInfo(req.scope);
  }
  @Post('auth/logout') logout(@Req() req: ScopedRequest) { return this.store.logout(req.scope,req.requestId,clientIp(req)); }
  @Get('context') context(@Req() req: ScopedRequest) { return this.store.context(req.scope); }
  @Get('modules') branchModules(@Req() req: ScopedRequest) { return this.store.branchModules(req.scope); }
  @Post('admin/modules/:key') updateBranchModule(@Req() req: ScopedRequest,@Param('key') moduleKey: string,@Body() body: unknown) {
    return this.store.updateBranchModule(req.scope,z.enum(branchModuleKeys).parse(moduleKey),body,key(req),req.requestId);
  }
  @Get('patients') patients(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('q') q?: string,@Query('limit') limit?: string,@Query('offset') offset?: string) {
    const search = typeof q === 'string' && q.trim() ? q.trim().slice(0,80) : undefined;
    const page = pageParams(limit,offset);
    return this.store.patients(req.scope,search,page.limit,page.offset).then(result => exposePage(res,result));
  }
  @Post('patients') register(@Req() req: ScopedRequest,@Body() body: unknown) { return this.store.register(req.scope,patientInput.parse(body),key(req),req.requestId); }
  @Get('patients/:id') patient(@Req() req: ScopedRequest,@Param('id') id: string) { return this.store.patient(req.scope,z.uuid().parse(id)); }
  @Put('patients/:id') updatePatient(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.updatePatient(req.scope,z.uuid().parse(id),patientUpdateInput.parse(body),key(req),req.requestId);
  }
  @Get('patients/:id/timeline') patientTimeline(@Req() req: ScopedRequest,@Param('id') id: string) {
    return this.store.patientTimeline(req.scope,z.uuid().parse(id));
  }
  @Get('patients/:id/fhir') async fhir(@Req() req: ScopedRequest,@Param('id') id: string) {
    const p = await this.store.patient(req.scope,z.uuid().parse(id));
    const resource = toFhirPatient(p);
    // Medplum SDK handles human display consistently; no profile-conformance assertion.
    if (!getDisplayString(resource)) throw new BadRequestException('Patient display is missing');
    return resource;
  }
  @Get('doctors') doctors(@Req() req: ScopedRequest) { return this.store.doctors(req.scope); }
  @Get('appointments') appointments(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('limit') limit?: string,@Query('offset') offset?: string,@Query('doctor_id') doctorId?: string,@Query('status') status?: string,@Query('date') date?: string) {
    const page=pageParams(limit,offset);
    const parsedDoctor = doctorId ? z.uuid().parse(doctorId) : undefined;
    const parsedStatus = status ? z.enum(['BOOKED','CANCELLED']).parse(status) : undefined;
    const parsedDate = date ? z.iso.date().parse(date) : undefined;
    return this.store.appointments(req.scope,page.limit,page.offset,{ doctorId: parsedDoctor, status: parsedStatus, date: parsedDate }).then(result=>exposePage(res,result));
  }
  @Post('appointments') book(@Req() req: ScopedRequest,@Body() body: unknown) { return this.store.book(req.scope,appointmentInput.parse(body),key(req),req.requestId); }
  @Post('appointments/:id/reschedule') rescheduleAppointment(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.rescheduleAppointment(req.scope,z.uuid().parse(id),rescheduleAppointmentInput.parse(body),key(req),req.requestId);
  }
  @Post('appointments/:id/cancel') cancelAppointment(@Req() req: ScopedRequest,@Param('id') id: string) {
    return this.store.cancelAppointment(req.scope,z.uuid().parse(id),key(req),req.requestId);
  }
  @Get('audit') audit(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('limit') limit?: string,@Query('offset') offset?: string) {
    const page=pageParams(limit,offset); return this.store.audit(req.scope,page.limit,page.offset).then(result=>exposePage(res,result));
  }
  @Get('admin/security-audit') securityAudit(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('limit') limit?: string,@Query('offset') offset?: string) {
    const page=pageParams(limit,offset); return this.store.securityAudit(req.scope,page.limit,page.offset).then(result=>exposePage(res,result));
  }
  @Get('admin/staff') adminStaff(@Req() req: ScopedRequest) {
    return this.store.adminStaff(req.scope);
  }
  @Post('admin/staff') onboardStaff(@Req() req: ScopedRequest,@Body() body: unknown) {
    const data = z.strictObject({
      email: z.email().max(200),
      display_name: z.string().trim().min(2).max(160),
      password: z.string().min(8).max(200),
      role: z.enum(['reception','doctor','billing','lab_tech','pharmacist','nurse']),
      reg_no: z.string().trim().min(4).max(30).optional(),
    }).parse(body);
    if (data.role === 'doctor' && !data.reg_no) throw new BadRequestException('Doctor registration number is required');
    return this.store.onboardStaff(req.scope,data,key(req),req.requestId);
  }
  @Put('admin/staff/:id') updateStaff(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    const data = z.strictObject({ active: z.boolean() }).parse(body);
    return this.store.updateStaff(req.scope,z.uuid().parse(id),data,key(req),req.requestId);
  }
  @Post('admin/doctors') onboardDoctor(@Req() req: ScopedRequest,@Body() body: unknown) {
    const data = z.strictObject({
      email: z.email().max(200),
      display_name: z.string().trim().min(2).max(160),
      password: z.string().min(8).max(200),
      reg_no: z.string().trim().min(4).max(30),
    }).parse(body);
    return this.store.onboardDoctor(req.scope,data,key(req),req.requestId);
  }
  @Put('admin/doctors/:id') updateDoctor(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    const data = z.strictObject({
      display_name: z.string().trim().min(2).max(160).optional(),
      reg_no: z.string().trim().min(4).max(30).optional(),
      active: z.boolean().optional(),
    }).parse(body);
    return this.store.updateDoctor(req.scope,z.uuid().parse(id),data,key(req),req.requestId);
  }
  @Get('admin/clinic-config') getClinicConfig(@Req() req: ScopedRequest) {
    return this.store.clinicConfig(req.scope);
  }
  @Put('admin/clinic-config') updateClinicConfig(@Req() req: ScopedRequest,@Body() body: unknown) {
    const data = z.strictObject({
      legal_name: z.string().trim().min(2).max(160),
      gstin: z.string().trim().regex(/^[0-9A-Z]{15}$/, 'GSTIN must be 15 alphanumeric characters').nullable().optional(),
      address: z.string().trim().max(300).nullable().optional(),
      phone: z.string().trim().max(20).nullable().optional(),
      upi_vpa: z.string().trim().min(3).max(100),
      invoice_footer: z.string().trim().max(300).nullable().optional(),
      default_slot_minutes: z.number().int().min(5).max(120).default(15),
    }).parse(body);
    return this.store.updateClinicConfig(req.scope,data,key(req),req.requestId);
  }
  @Get('visits') visits(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('limit') limit?: string,@Query('offset') offset?: string,@Query('q') q?: string,@Query('state') state?: string,@Query('doctor_id') doctorId?: string) {
    const page=pageParams(limit,offset);
    const visitState=state === undefined ? undefined : z.enum(['CHECKED_IN','WAITING_DOCTOR','IN_CONSULT','COMPLETED','NO_SHOW']).parse(state);
    const doctor=z.uuid().optional().parse(doctorId);
    const search=q?.trim().slice(0,80);
    return this.store.visits(req.scope,page.limit,page.offset,search,visitState,doctor).then(result=>exposePage(res,result));
  }
  @Get('analytics/overview') analyticsOverview(@Req() req: ScopedRequest) { return this.store.analyticsOverview(req.scope); }
  @Get('visits/:id') visit(@Req() req: ScopedRequest,@Param('id') id: string) { return this.store.visitDetail(req.scope,z.uuid().parse(id)); }
  @Get('visits/:id/fhir') visitFhir(@Req() req: ScopedRequest,@Param('id') id: string) { return this.store.visitFhirBundle(req.scope,z.uuid().parse(id)); }
  @Post('visits/check-in') checkIn(@Req() req: ScopedRequest,@Body() body: unknown) { return this.store.checkIn(req.scope,checkInInput.parse(body),key(req),req.requestId); }
  @Post('visits/:id/transitions') transition(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.transition(req.scope,z.uuid().parse(id),transitionInput.parse(body),key(req),req.requestId);
  }
  @Post('visits/:id/reassign') reassign(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.reassign(req.scope,z.uuid().parse(id),reassignInput.parse(body),key(req),req.requestId);
  }
  @Put('visits/:id/draft') draft(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.saveDraft(req.scope,z.uuid().parse(id),draftInput.parse(body),key(req),req.requestId);
  }
  @Post('clinical-documents/:id/sign') sign(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.sign(req.scope,z.uuid().parse(id),signInput.parse(body),key(req),req.requestId);
  }
  @Post('clinical-documents/:id/addendum') addendum(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.addendum(req.scope,z.uuid().parse(id),addendumInput.parse(body),key(req),req.requestId);
  }
  @Get('clinical-documents/:id/versions/:version/download') async download(@Req() req: ScopedRequest,@Param('id') id: string,@Param('version') version: string,@Res() res: Response) {
    const documentId = z.uuid().parse(id);
    const versionNo = z.coerce.number().int().min(1).parse(version);
    const pdf = await this.store.downloadPdf(req.scope,documentId,versionNo);
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="prescription-${documentId}-v${versionNo}.pdf"`);
    res.send(pdf);
  }
  @Get('billing/services') services(@Req() req: ScopedRequest) { return this.store.services(req.scope); }
  @Get('invoices') invoices(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('limit') limit?: string,@Query('offset') offset?: string) {
    const page=pageParams(limit,offset); return this.store.invoices(req.scope,page.limit,page.offset).then(result=>exposePage(res,result));
  }
  @Get('invoices/:id') invoiceDetail(@Req() req: ScopedRequest,@Param('id') id: string) {
    return this.store.invoiceDetail(req.scope,z.uuid().parse(id));
  }
  @Get('invoices/:id/pdf') async invoicePdf(@Req() req: ScopedRequest,@Param('id') id: string,@Res() res: Response) {
    const invoiceId = z.uuid().parse(id);
    const pdf = await this.store.downloadInvoicePdf(req.scope,invoiceId);
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="invoice-${invoiceId}.pdf"`);
    res.send(pdf);
  }
  @Post('invoices') createInvoice(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.createInvoice(req.scope,invoiceInput.parse(body),key(req),req.requestId);
  }
  @Post('invoices/:id/finalize') finalize(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.finalizeInvoice(req.scope,z.uuid().parse(id),finalizeInput.parse(body),key(req),req.requestId);
  }
  @Post('payments/cash') cash(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.recordCash(req.scope,cashPaymentInput.parse(body),key(req),req.requestId);
  }
  @Post('payments/orders') order(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.createOrder(req.scope,orderInput.parse(body),key(req),req.requestId);
  }
  @Post('payments/webhook') webhook(@Req() req: Request & { rawBody?: Buffer },@Headers('x-payment-signature') signature?: string) {
    return this.store.paymentWebhook(req.rawBody ?? Buffer.from(''),signature,req.body);
  }
  @Get('exports/tally') async tally(@Req() req: ScopedRequest,@Query('date') date: string,@Res() res: Response) {
    const xml = await this.store.tallyExport(req.scope,z.iso.date().parse(date));
    res.setHeader('Content-Type','application/xml');
    res.setHeader('Content-Disposition',`attachment; filename="tally-${date}.xml"`);
    res.send(xml);
  }
  @Get('lab/catalog') labCatalog(@Req() req: ScopedRequest) { return this.store.labCatalog(req.scope); }
  @Get('lab/orders') labOrders(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('patient_id') patientId?: string,@Query('limit') limit?: string,@Query('offset') offset?: string) {
    const page=pageParams(limit,offset);
    return this.store.labOrders(req.scope,typeof patientId === 'string' ? z.uuid().parse(patientId) : undefined,page.limit,page.offset).then(result=>exposePage(res,result));
  }
  @Post('lab/orders') createLabOrder(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.createLabOrder(req.scope,labOrderInput.parse(body),key(req),req.requestId);
  }
  @Post('lab/orders/:id/sample') collectLabSample(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.collectLabSample(req.scope,z.uuid().parse(id),labSampleInput.parse(body),key(req),req.requestId);
  }
  @Post('lab/orders/:id/process') startLabProcess(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    labEmptyInput.parse(body);
    return this.store.startLabProcess(req.scope,z.uuid().parse(id),key(req),req.requestId);
  }
  @Post('lab/orders/:id/result') saveLabResult(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.saveLabResultDraft(req.scope,z.uuid().parse(id),labResultDraftInput.parse(body),key(req),req.requestId);
  }
  @Post('lab/orders/:id/verify') verifyLabResult(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    labEmptyInput.parse(body);
    return this.store.verifyLabResult(req.scope,z.uuid().parse(id),key(req),req.requestId);
  }
  @Get('lab/orders/:id/report') async downloadLabReport(@Req() req: ScopedRequest,@Param('id') id: string,@Res() res: Response) {
    const orderId = z.uuid().parse(id);
    const pdf = await this.store.downloadLabReportPdf(req.scope,orderId);
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="lab-report-${orderId}.pdf"`);
    res.send(pdf);
  }
  @Get('lab/critical-alerts') labCriticalAlerts(@Req() req: ScopedRequest,@Query('patient_id') patientId?: string) {
    return this.store.labCriticalAlerts(req.scope,typeof patientId === 'string' ? z.uuid().parse(patientId) : undefined);
  }
  @Post('lab/critical-alerts/:id/ack') acknowledgeCriticalAlert(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    labEmptyInput.parse(body);
    return this.store.acknowledgeCriticalAlert(req.scope,z.uuid().parse(id),key(req),req.requestId);
  }
  @Get('pharmacy/items') pharmacyItems(@Req() req: ScopedRequest) { return this.store.pharmacyItems(req.scope); }
  @Post('pharmacy/items') createPharmacyItem(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.createPharmacyItem(req.scope,pharmacyItemInput.parse(body),key(req),req.requestId);
  }
  @Get('pharmacy/ledger') pharmacyLedger(@Req() req: ScopedRequest,@Query('sku') sku?: string) {
    return this.store.pharmacyStockLedger(req.scope,typeof sku === 'string' && sku.trim() ? sku.trim().slice(0,60) : undefined);
  }
  @Get('pharmacy/prescriptions') pharmacyPrescriptions(@Req() req: ScopedRequest,@Query('visit_id') visitId: string) {
    return this.store.pharmacyPrescriptionForVisit(req.scope,z.uuid().parse(visitId));
  }
  @Get('pharmacy/batches') pharmacyBatches(@Req() req: ScopedRequest,@Query('sku') sku?: string) {
    return this.store.pharmacyBatches(req.scope,typeof sku === 'string' && sku.trim() ? sku.trim().slice(0,60) : undefined);
  }
  @Post('pharmacy/batches') receivePharmacyStock(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.receivePharmacyStock(req.scope,pharmacyStockReceiptInput.parse(body),key(req),req.requestId);
  }
  @Post('pharmacy/dispense') dispensePharmacy(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.dispensePharmacy(req.scope,pharmacyDispenseInput.parse(body),key(req),req.requestId);
  }
  @Get('pharmacy/returns') pharmacyReturns(@Req() req: ScopedRequest) {
    return this.store.pharmacyReturns(req.scope);
  }
  @Post('pharmacy/returns') createPharmacyReturn(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.createPharmacyReturn(req.scope,pharmacyReturnInput.parse(body),key(req),req.requestId);
  }
  @Post('pharmacy/returns/:id/inspect') inspectPharmacyReturn(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.inspectPharmacyReturn(req.scope,z.uuid().parse(id),pharmacyReturnInspectInput.parse(body),key(req),req.requestId);
  }
  @Get('pharmacy/schedule-h1') scheduleH1Register(@Req() req: ScopedRequest) {
    return this.store.scheduleH1Register(req.scope);
  }
  @Get('ipd/wards') ipdWards(@Req() req: ScopedRequest) {
    return this.store.ipdWards(req.scope);
  }
  @Get('ipd/beds') ipdBeds(@Req() req: ScopedRequest) {
    return this.store.ipdBeds(req.scope);
  }
  @Get('ipd/admissions') ipdAdmissions(@Req() req: ScopedRequest) {
    return this.store.ipdAdmissions(req.scope);
  }
  @Post('ipd/admissions') admitPatient(@Req() req: ScopedRequest,@Body() body: unknown) {
    return this.store.admitPatient(req.scope,admitInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/admissions/:id/transfer') transferBed(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.transferBed(req.scope,z.uuid().parse(id),transferBedInput.parse(body),key(req),req.requestId);
  }
  @Get('ipd/admissions/:id/mar') admissionMar(@Req() req: ScopedRequest,@Param('id') id: string) {
    return this.store.admissionMar(req.scope,z.uuid().parse(id));
  }
  @Post('ipd/admissions/:id/mar') createMar(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.createMar(req.scope,z.uuid().parse(id),marInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/mar/:id/administer') updateMar(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.updateMar(req.scope,z.uuid().parse(id),marUpdateInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/admissions/:id/clinical-discharge') clinicalDischarge(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.clinicalDischarge(req.scope,z.uuid().parse(id),clinicalDischargeInput.parse(body),key(req),req.requestId);
  }
  @Get('ipd/admissions/:id/indents') wardIndents(@Req() req: ScopedRequest,@Param('id') id: string) {
    return this.store.wardIndents(req.scope,z.uuid().parse(id));
  }
  @Post('ipd/admissions/:id/indents') issueWardIndent(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.issueWardIndent(req.scope,z.uuid().parse(id),wardIndentInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/indents/:id/return') returnWardIndent(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.returnWardIndent(req.scope,z.uuid().parse(id),wardIndentReturnInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/indents/:id/clear') clearWardIndent(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    wardIndentClearInput.parse(body);
    return this.store.clearWardIndent(req.scope,z.uuid().parse(id),key(req),req.requestId);
  }
  @Post('ipd/admissions/:id/bill') billAdmission(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.billAdmission(req.scope,z.uuid().parse(id),ipdBillInput.parse(body),key(req),req.requestId);
  }
  @Get('ipd/admissions/:id/claims') tpaClaims(@Req() req: ScopedRequest,@Param('id') id: string) {
    return this.store.tpaClaims(req.scope,z.uuid().parse(id));
  }
  @Post('ipd/admissions/:id/tpa-submit') submitTpaClaim(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.submitTpaClaim(req.scope,z.uuid().parse(id),tpaSubmitInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/claims/:id/adjudicate') adjudicateTpaClaim(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.adjudicateTpaClaim(req.scope,z.uuid().parse(id),tpaAdjudicateInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/claims/:id/settle') settleTpaClaim(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.settleTpaClaim(req.scope,z.uuid().parse(id),tpaSettleInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/admissions/:id/discharge-complete') completeDischarge(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.completeDischarge(req.scope,z.uuid().parse(id),dischargeCompleteInput.parse(body),key(req),req.requestId);
  }
  @Post('ipd/beds/:id/clean') cleanBed(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    return this.store.cleanBed(req.scope,z.uuid().parse(id),bedCleanInput.parse(body),key(req),req.requestId);
  }
  @Post('patient/auth/otp/request') async patientOtpRequest(@Req() req: Request,@Body() body: unknown) {
    const data = z.strictObject({ phone:z.string().regex(/^\+?[0-9]{10,15}$/), uhid:z.string().min(1).max(40) }).parse(body);
    const ip = clientIp(req);
    if (!await this.store.consumePatientOtpAttempt(ip,data.phone,'request',false)) throw new HttpException('Too many patient OTP attempts',429);
    await this.store.consumePatientOtpAttempt(ip,data.phone,'request',true);
    return this.store.requestPatientOtp(data);
  }
  @Post('patient/auth/otp/verify') async patientOtpVerify(@Req() req: Request,@Body() body: unknown) {
    const data = z.strictObject({ challenge_id:z.uuid(), otp:z.string().regex(/^\d{6}$/) }).parse(body);
    const ip = clientIp(req);
    const phone = await this.store.patientOtpPhone(data.challenge_id);
    if (phone && !await this.store.consumePatientOtpAttempt(ip,phone,'verify',false)) throw new HttpException('Too many patient OTP attempts',429);
    try {
      const verified = await this.store.verifyPatientOtp(data);
      if (phone) await this.store.clearPatientOtpAttempt(ip,phone,'verify');
      return verified;
    } catch (error: unknown) {
      if (phone) await this.store.consumePatientOtpAttempt(ip,phone,'verify',true);
      throw error;
    }
  }
  @Post('patient/auth/refresh') async patientRefresh(@Req() req: Request & { requestId: string }) {
    const scope = await this.store.authenticatePatient(req.header('Authorization'));
    return this.store.refreshPatientSession(scope);
  }
  @Post('patient/auth/logout') async patientLogout(@Req() req: Request & { requestId: string }) {
    const scope = await this.store.authenticatePatient(req.header('Authorization'));
    return this.store.logoutPatient(scope);
  }
  @Get('patient/profiles') patientProfiles(@Req() req: PatientRequest) { return this.store.patientProfiles(req.patientScope); }
  @Post('patient/context') patientContext(@Req() req: PatientRequest,@Body() body: unknown) {
    const data = z.strictObject({ patient_id:z.uuid() }).parse(body);
    return this.store.switchPatientContext(req.patientScope,data.patient_id);
  }
  @Get('patient/appointments') patientAppointments(@Req() req: PatientRequest) {
    return this.store.patientAppointments(req.patientScope);
  }
  @Get('patient/prescriptions') patientPrescriptions(@Req() req: PatientRequest) {
    return this.store.patientPrescriptions(req.patientScope);
  }
  @Get('patient/prescriptions/:id/versions/:version/download') async patientDownloadRx(@Req() req: PatientRequest,@Param('id') id: string,@Param('version') version: string,@Res() res: Response) {
    const docId = z.uuid().parse(id);
    const ver = z.coerce.number().int().min(1).parse(version);
    const pdf = await this.store.patientDownloadPrescriptionPdf(req.patientScope,docId,ver);
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="prescription-${docId}-v${ver}.pdf"`);
    res.send(pdf);
  }
  @Get('patient/lab-reports') patientLabReports(@Req() req: PatientRequest) {
    return this.store.patientLabReports(req.patientScope);
  }
  @Get('patient/lab-reports/:id/download') async patientDownloadLab(@Req() req: PatientRequest,@Param('id') id: string,@Res() res: Response) {
    const orderId = z.uuid().parse(id);
    const pdf = await this.store.patientDownloadLabReportPdf(req.patientScope,orderId);
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="lab-report-${orderId}.pdf"`);
    res.send(pdf);
  }
  @Get('patient/consents') patientConsents(@Req() req: PatientRequest) {
    return this.store.patientConsents(req.patientScope);
  }
  @Post('patient/consents') patientSaveConsent(@Req() req: PatientRequest,@Body() body: unknown) {
    const data = z.strictObject({
      purpose: z.enum(['ABDM_M2','RX_DELIVERY','APPOINTMENT_REMINDER']),
      channel: z.enum(['ABDM','WHATSAPP']),
      language: z.enum(['en','hi','mr']),
      active: z.boolean(),
      consent_artefact_id: z.string().min(1).max(120).optional(),
    }).parse(body);
    return this.store.recordPatientPortalConsent(req.patientScope,data);
  }
  @Post('patient/abha/verify') patientAbha(@Req() req: PatientRequest,@Body() body: unknown) {
    const data = z.strictObject({ abha_number:z.string().regex(/^[0-9]{14}$/) }).parse(body);
    return this.store.verifyAbha(req.patientScope,data.abha_number);
  }
  @Post('patient/abdm/bundles') patientAbdmBundle(@Req() req: PatientRequest,@Body() body: unknown) {
    const data = z.strictObject({ visit_id:z.uuid(), consent_artefact_id:z.string().min(1).max(120),
      requesterPublicKey:z.string().min(1).max(200).optional(), requesterNonce:z.string().min(1).max(200).optional() }).parse(body);
    return this.store.buildAbdmBundle(req.patientScope,data);
  }
  @Post('patient-consents') recordConsent(@Req() req: ScopedRequest,@Body() body: unknown) {
    const data = z.strictObject({ patient_id:z.uuid(), purpose:z.enum(['ABDM_M2','RX_DELIVERY','APPOINTMENT_REMINDER']), channel:z.enum(['ABDM','WHATSAPP']),
      language:z.enum(['en','hi','mr']), active:z.boolean(), consent_artefact_id:z.string().min(1).max(120).optional() }).parse(body);
    return this.store.recordConsent(req.scope,data,key(req),req.requestId);
  }
  @Post('patient-guardian-links') guardianLink(@Req() req: ScopedRequest,@Body() body: unknown) {
    const data = z.strictObject({ guardian_patient_id:z.uuid(), dependent_patient_id:z.uuid(), relation:z.string().min(1).max(40), vpc_verified:z.boolean() }).parse(body);
    return this.store.recordGuardianLink(req.scope,data,key(req),req.requestId);
  }
  @Post('outbox/whatsapp') enqueueWhatsapp(@Req() req: ScopedRequest,@Body() body: unknown) {
    const data = z.strictObject({ patient_id:z.uuid(), purpose:z.enum(['RX_DELIVERY','APPOINTMENT_REMINDER']),
      template:z.enum(['opd_rx','appointment_reminder']), language:z.enum(['en','hi','mr']),
      payload:z.record(z.string(),z.unknown()) }).parse(body);
    return this.store.enqueueWhatsapp(req.scope,data,key(req),req.requestId);
  }
}
@Module({ controllers:[ClinicController], providers:[Store] })
class AppModule {}
export async function createApp() {
  const app = await NestFactory.create(AppModule, { logger: false, bodyParser: false });
  // Preserve the raw bytes so provider webhook HMAC signatures can be verified.
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { (req as { rawBody?: Buffer }).rawBody = buf; } }));
  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3100,http://127.0.0.1:3100')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  app.enableCors({ origin: corsOrigins, allowedHeaders:['Content-Type','Authorization','Idempotency-Key','X-Payment-Signature'], exposedHeaders:['X-Total-Count','X-Limit','X-Offset','X-Next-Offset'], methods:['GET','POST','PUT','OPTIONS'] });
  app.useGlobalFilters(new SafeErrors());
  const store = app.get(Store);
  app.use(async (req: ScopedRequest,res: Response,next: NextFunction) => {
    req.requestId = randomUUID(); res.setHeader('Cache-Control','no-store'); res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method==='POST' && req.path==='/auth/login') {
      const ip = clientIp(req);
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0,200) : 'invalid';
      try {
        if (!await store.consumeLoginAttempt(ip,email)) { res.status(429).json({message:'Too many sign-in attempts'}); return; }
      } catch {
        res.status(503).json({message:'Sign-in is temporarily unavailable',requestId:req.requestId}); return;
      }
      next(); return;
    }
    if (req.method==='GET' && req.path==='/health') { next(); return; }
    if (req.method==='POST' && req.path==='/payments/webhook') { next(); return; }
    if (req.path.startsWith('/patient/auth/')) { next(); return; }
    if (req.path.startsWith('/patient/')) {
      try { req.patientScope = await store.authenticatePatient(req.header('Authorization')); next(); }
      catch { res.status(401).json({message:'Patient authentication required',requestId:req.requestId}); }
      return;
    }
    try { req.scope = await store.authenticate(req.header('Authorization')); next(); }
    catch { res.status(401).json({message:'Authentication required',requestId:req.requestId}); }
  });
  app.enableShutdownHooks();
  return app;
}
