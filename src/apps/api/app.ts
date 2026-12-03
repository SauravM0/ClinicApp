import 'reflect-metadata';
import { Module, Controller, Get, Post, Put, Body, Req, Res, Query, Param, Headers, Inject, Catch, HttpException, type ExceptionFilter, type ArgumentsHost, BadRequestException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express, { type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import { getDisplayString } from '@medplum/core';
import { Store, type PatientScope, type Scope } from './store';
import { reportErrorToGlitchTip } from '../../packages/observability/glitchtip';
import { patientInput, appointmentInput, toFhirPatient } from '../../packages/contracts/registration';
import { addendumInput, checkInInput, draftInput, reassignInput, signInput, transitionInput } from '../../packages/contracts/consultation';
import { cashPaymentInput, finalizeInput, invoiceInput, orderInput } from '../../packages/contracts/billing';
import {
  emptyInput as labEmptyInput,
  labOrderInput,
  labResultDraftInput,
  labSampleInput,
  pharmacyDispenseInput,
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
type PatientRateAction = 'request' | 'verify';
const patientRateLimits = new Map<string,{ count:number; until:number }>();
const patientRateKey = (ip: string, phone: string, action: PatientRateAction) => `${action}:${ip}:${phone}`;
function assertPatientRateLimit(ip: string, phone: string, action: PatientRateAction) {
  const now = Date.now();
  for (const [k,v] of patientRateLimits) if (v.until < now) patientRateLimits.delete(k);
  if (patientRateLimits.size > 10000) patientRateLimits.clear();
  const k = patientRateKey(ip,phone,action);
  const record = patientRateLimits.get(k) ?? { count: 0, until: now + 900000 };
  if (record.count >= 5) throw new HttpException('Too many patient OTP attempts',429);
  patientRateLimits.set(k,record);
}
function markPatientRateAttempt(ip: string, phone: string, action: PatientRateAction) {
  const k = patientRateKey(ip,phone,action);
  const record = patientRateLimits.get(k) ?? { count: 0, until: Date.now() + 900000 };
  record.count++;
  patientRateLimits.set(k,record);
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
  @Post('auth/login') login(@Body() body: unknown) {
    const data = z.strictObject({ email:z.email().max(200), password:z.string().min(1).max(200), branchCode:z.string().min(1).max(20) }).parse(body);
    return this.store.login(data.email.toLowerCase(),data.password,data.branchCode);
  }
  @Post('auth/logout') logout(@Req() req: ScopedRequest) { return this.store.logout(req.scope); }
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
  @Get('patients/:id/fhir') async fhir(@Req() req: ScopedRequest,@Param('id') id: string) {
    const p = await this.store.patient(req.scope,z.uuid().parse(id));
    const resource = toFhirPatient(p);
    // Medplum SDK handles human display consistently; no profile-conformance assertion.
    if (!getDisplayString(resource)) throw new BadRequestException('Patient display is missing');
    return resource;
  }
  @Get('doctors') doctors(@Req() req: ScopedRequest) { return this.store.doctors(req.scope); }
  @Get('appointments') appointments(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('limit') limit?: string,@Query('offset') offset?: string) {
    const page=pageParams(limit,offset); return this.store.appointments(req.scope,page.limit,page.offset).then(result=>exposePage(res,result));
  }
  @Post('appointments') book(@Req() req: ScopedRequest,@Body() body: unknown) { return this.store.book(req.scope,appointmentInput.parse(body),key(req),req.requestId); }
  @Get('audit') audit(@Req() req: ScopedRequest,@Res({passthrough:true}) res: Response,@Query('limit') limit?: string,@Query('offset') offset?: string) {
    const page=pageParams(limit,offset); return this.store.audit(req.scope,page.limit,page.offset).then(result=>exposePage(res,result));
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
  @Get('lab/critical-alerts') labCriticalAlerts(@Req() req: ScopedRequest,@Query('patient_id') patientId?: string) {
    return this.store.labCriticalAlerts(req.scope,typeof patientId === 'string' ? z.uuid().parse(patientId) : undefined);
  }
  @Post('lab/critical-alerts/:id/ack') acknowledgeCriticalAlert(@Req() req: ScopedRequest,@Param('id') id: string,@Body() body: unknown) {
    labEmptyInput.parse(body);
    return this.store.acknowledgeCriticalAlert(req.scope,z.uuid().parse(id),key(req),req.requestId);
  }
  @Get('pharmacy/items') pharmacyItems(@Req() req: ScopedRequest) { return this.store.pharmacyItems(req.scope); }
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
  @Post('patient/auth/otp/request') patientOtpRequest(@Req() req: Request,@Body() body: unknown) {
    const data = z.strictObject({ phone:z.string().regex(/^\+?[0-9]{10,15}$/), uhid:z.string().min(1).max(40) }).parse(body);
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    assertPatientRateLimit(ip,data.phone,'request');
    markPatientRateAttempt(ip,data.phone,'request');
    return this.store.requestPatientOtp(data);
  }
  @Post('patient/auth/otp/verify') async patientOtpVerify(@Req() req: Request,@Body() body: unknown) {
    const data = z.strictObject({ challenge_id:z.uuid(), otp:z.string().regex(/^\d{6}$/) }).parse(body);
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const phone = await this.store.patientOtpPhone(data.challenge_id);
    if (phone) assertPatientRateLimit(ip,phone,'verify');
    try { return await this.store.verifyPatientOtp(data); }
    catch (error: unknown) { if (phone) markPatientRateAttempt(ip,phone,'verify'); throw error; }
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
  const attempts = new Map<string,{ count:number; until:number }>();
  app.use(async (req: ScopedRequest,res: Response,next: NextFunction) => {
    req.requestId = randomUUID(); res.setHeader('Cache-Control','no-store'); res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method==='POST' && req.path==='/auth/login') {
      const ip = req.socket.remoteAddress ?? 'unknown'; const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0,200) : 'invalid'; const now = Date.now();
      for (const [k,v] of attempts) if (v.until < now) attempts.delete(k);
      const perAccountKey = `${ip}:account:${email}`;
      const ipKey = `${ip}:network`;
      const account = attempts.get(perAccountKey) ?? { count:0,until:now+900000 };
      const network = attempts.get(ipKey) ?? { count:0,until:now+900000 };
      account.count++; network.count++;
      attempts.set(perAccountKey,account); attempts.set(ipKey,network);
      if (account.count>30 || network.count>500 || attempts.size>10000) { res.status(429).json({message:'Too many sign-in attempts'}); return; }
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
