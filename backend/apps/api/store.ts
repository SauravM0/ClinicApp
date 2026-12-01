import { ConflictException, Injectable, NotFoundException, UnauthorizedException, ForbiddenException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { Pool, types, type PoolClient } from 'pg';
import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { z } from 'zod';
import { appointmentInput, patientInput } from '../../packages/contracts/registration';
import { addendumInput, checkInInput, draftInput, reassignInput, signInput, transitionInput } from '../../packages/contracts/consultation';
import { cashPaymentInput, creditNoteInput, finalizeInput, invoiceInput, lineTotals, orderInput, refundReconcileInput, refundRequestInput, webhookInput } from '../../packages/contracts/billing';
import { renderPrescriptionPdf } from './pdf';
import { likeContains } from './sql';
import { buildTallyXml } from './tally';
import { buildAbdmBundle, type AbdmMedication } from '../../packages/contracts/abdm';
import { fefoPickBatches, labSlaStatus, scheduleDispenseGuard, type FefoBatch } from '../../packages/contracts/lab-pharmacy';
import * as labOrderImport from '../../packages/contracts/lab-pharmacy';
import {
  admitInput,
  bedCleanInput,
  bedStayTaxRuleCode,
  calculateConsolidatedStayDays,
  clinicalDischargeInput,
  ipdBillInput,
  marInput,
  marUpdateInput,
  transferBedInput,
} from '../../packages/contracts/ipd';
import {
  buildNhcxClaimBundle,
  buildNhcxClaimResponse,
  buildNhcxPaymentNotice,
  calculateDoctorTds,
  dischargeCompleteInput,
  doctorPayoutInput,
  ipdAdvanceInput,
  tpaAdjudicateInput,
  tpaSettleInput,
  tpaSubmitInput,
  wardIndentInput,
  wardIndentReturnInput,
} from '../../packages/contracts/nhcx';
import { decryptPhi, encryptPhi, envelopeKeyVersion, hmacBlindIndex, openPhi, phiAad, sealPhi, unwrapTenantDek } from './dek';
import { sendWhatsApp, type WhatsAppLanguage, type WhatsAppTemplateBase } from './whatsapp';
import { signBoardTicket, type QueueBoardClaims } from './queue-board.mjs';
import { doctorSpecialtyAssignment } from '../../packages/contracts/doctor-specialty';


const SYSTEM_USER_ID = '00000000-0000-4000-8000-000000000000';
const WEBHOOK_FALLBACK_SECRET = 'local-sandbox-webhook-secret';
function webhookSecrets(): string[] {
  const configured = [process.env.PAYMENT_WEBHOOK_SECRET, process.env.PAYMENT_WEBHOOK_PREVIOUS_SECRET].filter((value): value is string => Boolean(value));
  if (configured.length) return configured;
  if (process.env.NODE_ENV === 'test' || process.env.ALLOW_SANDBOX_ADAPTERS === 'true') return [WEBHOOK_FALLBACK_SECRET];
  return [];
}
function signatureMatches(signature: string | undefined, raw: Buffer): boolean {
  if (!signature) return false;
  const provided = signature.trim().toLowerCase();
  return webhookSecrets().some(secret => {
    const expected = createHmac('sha256', secret).update(raw).digest('hex');
    return provided.length === expected.length && timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  });
}

// Reuse the admin credentials but point at whatever database DATABASE_URL names,
// so integration tests read/write the same isolated clinic_test database.
function adminConnectionString(): string | undefined {
  const admin = process.env.DATABASE_ADMIN_URL;
  const app = process.env.DATABASE_URL;
  if (!admin || !app) return undefined;
  const url = new URL(admin);
  url.pathname = new URL(app).pathname;
  return url.toString();
}

export interface Scope { tenant_id: string; branch_id: string; user_id: string; role: string; token_hash: string }
export interface PatientScope { tenant_id: string; branch_id: string; patient_id: string; active_patient_id: string; token_hash: string }
interface PatientOtpRequest { phone: string; uhid: string }
interface PatientOtpVerify { challenge_id: string; otp: string }
interface GuardianLinkInput { guardian_patient_id: string; dependent_patient_id: string; relation: string; vpc_verified: boolean }
interface ConsentInput { patient_id: string; purpose: 'ABDM_M2' | 'RX_DELIVERY' | 'APPOINTMENT_REMINDER'; channel: 'ABDM' | 'WHATSAPP'; language: 'en' | 'hi' | 'mr'; active: boolean; consent_artefact_id?: string }
interface WhatsappEnqueueInput { patient_id: string; purpose: 'RX_DELIVERY' | 'APPOINTMENT_REMINDER'; template: WhatsAppTemplateBase; language: WhatsAppLanguage; payload: Record<string, unknown> }
interface AbdmBundleRequest { visit_id: string; consent_artefact_id: string; requesterPublicKey?: string; requesterNonce?: string }
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const derive = promisify(scrypt);
// SQL DATE is a calendar date, never a local-midnight JavaScript instant.
types.setTypeParser(1082, value => value);

// Explicit operation -> allowed roles. Signing is reserved for the assigned doctor.
const PERMISSIONS: Record<string, readonly string[]> = {
  PATIENT_REGISTERED: ['reception', 'admin'],
  APPOINTMENT_BOOKED: ['reception', 'admin'],
  VISIT_CHECKED_IN: ['reception', 'admin', 'doctor'],
  VISIT_TRANSITIONED: ['reception', 'admin', 'doctor'],
  CONSULT_DRAFT_SAVED: ['doctor'],
  CLINICAL_DOCUMENT_SIGNED: ['doctor'],
  ADDENDUM_ADDED: ['doctor'],
  VISIT_REASSIGNED: ['reception', 'admin'],
  DOCTOR_SPECIALTIES_UPDATED: ['admin'],
  INVOICE_CREATED: ['billing', 'admin'],
  INVOICE_FINALIZED: ['billing', 'admin'],
  PAYMENT_RECORDED: ['billing', 'admin'],
  PAYMENT_ORDER_CREATED: ['billing', 'admin'],
  CREDIT_NOTE_ISSUED: ['billing','admin'],
  PAYMENT_REFUND_REQUESTED: ['billing','admin'],
  PAYMENT_REFUND_RECONCILED: ['admin'],
  PATIENT_GUARDIAN_LINKED: ['reception', 'admin'],
  CONSENT_RECORDED: ['reception', 'admin', 'billing', 'doctor'],
  WHATSAPP_ENQUEUED: ['reception', 'admin', 'billing', 'doctor'],
  LAB_ORDER_CREATED: ['reception', 'admin', 'doctor', 'lab_tech'],
  LAB_SAMPLE_COLLECTED: ['reception', 'admin', 'doctor', 'lab_tech'],
  LAB_PROCESS_STARTED: ['admin', 'doctor', 'lab_tech'],
  LAB_RESULT_DRAFTED: ['admin', 'doctor', 'lab_tech'],
  LAB_RESULT_VERIFIED: ['doctor'],
  LAB_CRITICAL_ACKNOWLEDGED: ['doctor'],
  PHARMACY_DISPENSED: ['admin', 'pharmacist'],
  PHARMACY_RETURN_CREATED: ['admin', 'pharmacist'],
  PHARMACY_RETURN_INSPECTED: ['admin', 'pharmacist'],
  IPD_ADMITTED: ['reception', 'admin', 'doctor', 'nurse'],
  IPD_BED_TRANSFERRED: ['reception', 'admin', 'doctor', 'nurse'],
  IPD_MAR_LOGGED: ['doctor', 'nurse'],
  IPD_MAR_ADMINISTERED: ['nurse', 'doctor'],
  IPD_CLINICAL_DISCHARGED: ['doctor'],
  IPD_BILLED: ['billing', 'admin'],
  IPD_BED_CLEANED: ['nurse', 'admin', 'reception'],
  IPD_WARD_INDENT_ISSUED: ['nurse', 'doctor', 'pharmacist', 'admin'],
  IPD_WARD_INDENT_RETURNED: ['nurse', 'pharmacist', 'admin'],
  IPD_WARD_INDENT_CLEARED: ['pharmacist', 'admin'],
  IPD_ADVANCE_RECORDED: ['reception', 'billing', 'admin'],
  TPA_ELIGIBILITY_CHECKED: ['billing', 'admin'],
  TPA_CLAIM_SUBMITTED: ['billing', 'admin'],
  TPA_CLAIM_ADJUDICATED: ['billing', 'admin'],
  TPA_CLAIM_SETTLED: ['billing', 'admin'],
  IPD_DISCHARGE_COMPLETED: ['billing', 'admin', 'reception'],
  DOCTOR_PAYOUT_RECORDED: ['billing', 'admin'],
};

const TRANSITIONS: Record<string, readonly string[]> = {
  CHECKED_IN: ['WAITING_DOCTOR', 'NO_SHOW'],
  WAITING_DOCTOR: ['IN_CONSULT', 'NO_SHOW'],
  IN_CONSULT: ['COMPLETED'],
  COMPLETED: [],
  NO_SHOW: [],
};

@Injectable()
export class Store {
  private readonly pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
  private readonly adminPool: Pool | null;
  constructor() {
    const admin = adminConnectionString();
    this.adminPool = admin ? new Pool({ connectionString: admin, max: 2 }) : null;
  }
  async onModuleDestroy() { await this.pool.end(); await this.adminPool?.end(); }
  async health() { await this.pool.query('SELECT 1'); return { status: 'ok', mode: 'local-synthetic-prototype' }; }
  async login(email: string, password: string, branchCode: string) {
    const result = await this.pool.query(`SELECT u.password_hash,u.id AS user_id,m.tenant_id,m.branch_id
      FROM staff_user u JOIN membership m ON m.user_id=u.id JOIN branch b ON b.id=m.branch_id
      WHERE u.email=$1 AND u.active AND b.code=$2`, [email,branchCode]);
    const row = result.rows[0];
    const [salt, expected] = (row?.password_hash ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':');
    const actual = await derive(password,salt,64) as Buffer;
    if (!row || !timingSafeEqual(actual,Buffer.from(expected,'hex'))) throw new UnauthorizedException('Invalid credentials or branch');
    const token = randomBytes(32).toString('base64url');
    await this.pool.query(`INSERT INTO staff_session(token_hash,user_id,tenant_id,branch_id,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '8 hours')`,[digest(token),row.user_id,row.tenant_id,row.branch_id]);
    return { token, expiresIn: 28800 };
  }
  async authenticate(header: string | undefined): Promise<Scope> {
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new UnauthorizedException();
    const result = await this.pool.query(`SELECT s.*,m.role FROM staff_session s
      JOIN membership m USING(tenant_id,branch_id,user_id) JOIN staff_user u ON u.id=s.user_id
      WHERE token_hash=$1 AND expires_at>now() AND u.active`,[digest(header.slice(7))]);
    if (!result.rowCount) throw new UnauthorizedException();
    return result.rows[0];
  }
  async logout(scope: Scope) { await this.pool.query('DELETE FROM staff_session WHERE token_hash=$1',[scope.token_hash]); return { loggedOut: true }; }
  async refreshStaffSession(scope: Scope,requestId: string) {
    const token=randomBytes(32).toString('base64url');
    const tokenHash=digest(token);
    return this.transaction(scope,async db => {
      const current=await db.query(`DELETE FROM staff_session WHERE token_hash=$1 AND tenant_id=$2
        AND branch_id=$3 AND user_id=$4 AND expires_at>now() RETURNING user_id`,
      [scope.token_hash,scope.tenant_id,scope.branch_id,scope.user_id]);
      if (!current.rowCount) throw new UnauthorizedException();
      await db.query(`INSERT INTO staff_session(token_hash,user_id,tenant_id,branch_id,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '8 hours')`,[tokenHash,scope.user_id,scope.tenant_id,scope.branch_id]);
      await db.query(`INSERT INTO audit_event(id,tenant_id,branch_id,actor_id,action,entity_id,request_id)
        VALUES($1,$2,$3,$4,'STAFF_SESSION_REFRESHED',$4,$5)`,
      [randomUUID(),scope.tenant_id,scope.branch_id,scope.user_id,requestId]);
      return { token,expiresIn:8*60*60 };
    });
  }
  async issueQueueTicket(scope: Scope) {
    const secret = process.env.QUEUE_WS_SECRET;
    if (!secret || secret.length < 32) throw new ServiceUnavailableException('Queue board is not configured');
    return this.transaction(scope, async db => {
      await db.query('DELETE FROM queue_ws_ticket WHERE expires_at<=now()');
      const claims: QueueBoardClaims = { tenant_id: scope.tenant_id, branch_id: scope.branch_id, user_id: scope.user_id,
        role: scope.role, exp: Math.floor(Date.now() / 1000) + 60, jti: randomUUID() };
      await db.query(`INSERT INTO queue_ws_ticket(jti,tenant_id,branch_id,user_id,session_token_hash,role,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7))`, [claims.jti, claims.tenant_id, claims.branch_id, claims.user_id, scope.token_hash, claims.role, claims.exp]);
      return { ticket: signBoardTicket(claims, secret), expires_at: new Date(claims.exp * 1000).toISOString() };
    });
  }
  async consumeQueueTicket(claims: QueueBoardClaims): Promise<Scope | null> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.branch_id',$2,true)", [claims.tenant_id, claims.branch_id]);
      const row = (await db.query(`SELECT t.tenant_id,t.branch_id,t.user_id,t.role,t.session_token_hash
        FROM queue_ws_ticket t JOIN staff_session s ON s.token_hash=t.session_token_hash
        JOIN staff_user u ON u.id=t.user_id JOIN membership m USING(tenant_id,branch_id,user_id)
        WHERE t.jti=$1 AND t.tenant_id=$2 AND t.branch_id=$3 AND t.user_id=$4 AND t.role=$5
          AND t.expires_at>now() AND s.expires_at>now() AND u.active AND m.role=t.role FOR UPDATE OF t`,
      [claims.jti, claims.tenant_id, claims.branch_id, claims.user_id, claims.role])).rows[0] as (Omit<Scope,'token_hash'> & { session_token_hash: string }) | undefined;
      if (!row) { await db.query('ROLLBACK'); return null; }
      await db.query('DELETE FROM queue_ws_ticket WHERE jti=$1', [claims.jti]);
      await db.query('COMMIT');
      return { ...row, token_hash: row.session_token_hash };
    } catch (error) { await db.query('ROLLBACK'); throw error; }
    finally { db.release(); }
  }
  async queueBoardSnapshot(scope: Scope) {
    return this.transaction(scope, async db => (await db.query(`SELECT v.token_no::text AS token_no,
      CASE WHEN v.state='IN_CONSULT' THEN 'Consultation' ELSE 'OPD' END AS station,
      v.state FROM visit v
      WHERE v.tenant_id=$1 AND v.branch_id=$2 AND v.service_date=(now() AT TIME ZONE 'Asia/Kolkata')::date
        AND v.state IN ('CHECKED_IN','WAITING_DOCTOR','IN_CONSULT','COMPLETED')
      ORDER BY CASE v.triage_priority WHEN 'EMERGENCY' THEN 0 WHEN 'STAT' THEN 1 ELSE 2 END,v.token_no`, [scope.tenant_id, scope.branch_id])).rows);
  }
  async transaction<T>(scope: Scope, fn: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.branch_id',$2,true)",[scope.tenant_id,scope.branch_id]);
      // Recheck membership/revocation on the mutation/read connection.
      const live = await db.query(`SELECT m.role FROM staff_session s JOIN staff_user u ON u.id=s.user_id
        JOIN membership m USING(tenant_id,branch_id,user_id)
        WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active`,[scope.token_hash]);
      if (!live.rowCount) throw new UnauthorizedException();
      scope = { ...scope, role: live.rows[0].role };
      const result = await fn(db); await db.query('COMMIT'); return result;
    } catch (e) {
      await db.query('ROLLBACK');
      const code = (e as {code?: string}).code ?? '';
      if (['23P01','23505'].includes(code)) throw new ConflictException('Conflicting booking, identifier or version');
      if (code === '42501') throw new ForbiddenException('Authorization policy denied this action');
      if (['23514','23503','22P02'].includes(code)) throw new UnprocessableEntityException('Invalid or disallowed value');
      throw e;
    } finally { db.release(); }
  }
  private async tenantDekInfo(db: PoolClient,tenantId: string,keyVersion?: number): Promise<{ dek: Buffer; keyVersion: number }> {
    const row = keyVersion !== undefined
      ? (await db.query('SELECT key_version,encrypted_dek FROM tenant_key WHERE tenant_id=$1 AND key_version=$2 LIMIT 1',[tenantId,keyVersion])).rows[0] as { key_version: number; encrypted_dek: string } | undefined
      : (await db.query('SELECT key_version,encrypted_dek FROM tenant_key WHERE tenant_id=$1 AND active=true ORDER BY key_version DESC LIMIT 1',[tenantId])).rows[0] as { key_version: number; encrypted_dek: string } | undefined;
    if (!row) throw new ServiceUnavailableException('Tenant DEK is unavailable');
    return { dek: unwrapTenantDek(tenantId,row.encrypted_dek), keyVersion: Number(row.key_version) };
  }
  private async tenantDek(db: PoolClient,tenantId: string,keyVersion?: number): Promise<Buffer> {
    return (await this.tenantDekInfo(db,tenantId,keyVersion)).dek;
  }
  private async openStoredPhi<T>(db: PoolClient,tenantId: string,table: string,rowId: string,field: string,value: unknown): Promise<T> {
    if (typeof value === 'object' && value !== null && 'phi' in value && typeof (value as { phi?: unknown }).phi === 'string') {
      const env = (value as { phi: string }).phi;
      const kv = envelopeKeyVersion(env);
      const dek = await this.tenantDek(db,tenantId,kv);
      const aad = env.startsWith('v2.') ? phiAad(tenantId,table,rowId,field,kv) : tenantId;
      return openPhi<T>(dek,tenantId,value,true,aad);
    }
    throw new ServiceUnavailableException('Stored clinical PHI is unsealed');
  }
  private async decryptStoredText(db: PoolClient,tenantId: string,table: string,rowId: string,field: string,value: unknown): Promise<string | null> {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string' || (!value.startsWith('v1.') && !value.startsWith('v2.'))) {
      throw new ServiceUnavailableException('Stored text PHI is unsealed');
    }
    const kv = envelopeKeyVersion(value);
    const dek = await this.tenantDek(db,tenantId,kv);
    const aad = value.startsWith('v2.') ? phiAad(tenantId,table,rowId,field,kv) : tenantId;
    return decryptPhi(dek,tenantId,value,aad);
  }
  private async decryptPatientPii<T extends Record<string,unknown>>(db: PoolClient,tenantId: string,row: T): Promise<T & { phone: string | null; abha: string | null }> {
    const id = String(row.id);
    const kv = typeof row.pii_key_version === 'number' ? row.pii_key_version : undefined;
    let phone: string | null = typeof row.phone === 'string' ? row.phone : null;
    let abha: string | null = typeof row.abha === 'string' ? row.abha : null;
    if (typeof row.phone_cipher === 'string') {
      const k = kv ?? envelopeKeyVersion(row.phone_cipher);
      const dek = await this.tenantDek(db,tenantId,k);
      const aad = row.phone_cipher.startsWith('v2.') ? phiAad(tenantId,'patient',id,'phone',k) : tenantId;
      phone = decryptPhi(dek,tenantId,row.phone_cipher,aad);
    }
    if (typeof row.abha_cipher === 'string') {
      const k = kv ?? envelopeKeyVersion(row.abha_cipher);
      const dek = await this.tenantDek(db,tenantId,k);
      const aad = row.abha_cipher.startsWith('v2.') ? phiAad(tenantId,'patient',id,'abha',k) : tenantId;
      abha = decryptPhi(dek,tenantId,row.abha_cipher,aad);
    }
    const clean = { ...row, phone, abha } as Record<string,unknown>;
    delete clean.phone_cipher;
    delete clean.phone_hmac;
    delete clean.abha_cipher;
    delete clean.abha_hmac;
    return clean as T & { phone: string | null; abha: string | null };
  }
  async context(scope: Scope) { return this.transaction(scope,async db => {
    const res = await db.query('SELECT t.name AS clinic,b.name AS branch,b.code AS branch_code FROM tenant t JOIN branch b ON b.tenant_id=t.id WHERE b.id=$1',[scope.branch_id]);
    return { ...res.rows[0], role: scope.role, user_id: scope.user_id };
  }); }
  async patients(scope: Scope,q?: string) { return this.transaction(scope,async db => {
    const cols = 'id,uhid,name,dob,dob_precision,gender,created_at';
    if (q) {
      let phoneHmacs: string[] | null = null;
      if (/^\+?[0-9]{10,15}$/.test(q)) {
        const keyRows = (await db.query('SELECT encrypted_dek FROM tenant_key WHERE tenant_id=$1 ORDER BY key_version',[scope.tenant_id])).rows as { encrypted_dek: string }[];
        if (!keyRows.length) throw new ServiceUnavailableException('Tenant DEK is unavailable');
        phoneHmacs = keyRows.map(k => hmacBlindIndex(unwrapTenantDek(scope.tenant_id,k.encrypted_dek),scope.tenant_id,'phone',q));
      }
      return (await db.query(`SELECT ${cols} FROM patient WHERE name ILIKE $1 ESCAPE '\\' OR uhid ILIKE $1 ESCAPE '\\' OR ($2::text[] IS NOT NULL AND phone_hmac = ANY($2::text[])) ORDER BY created_at DESC,id LIMIT 50`,[likeContains(q),phoneHmacs])).rows;
    }
    return (await db.query(`SELECT ${cols} FROM patient ORDER BY created_at DESC,id LIMIT 100`)).rows;
  }); }
  async patient(scope: Scope,id: string) { return this.transaction(scope,async db => {
    const r = await db.query('SELECT * FROM patient WHERE id=$1',[id]);
    if (!r.rowCount) throw new NotFoundException();
    return this.decryptPatientPii(db,scope.tenant_id,r.rows[0]);
  }); }
  async specialties(scope: Scope) { return this.transaction(scope, async db => (await db.query(`
    SELECT code,display_name,category FROM clinical_specialty WHERE active ORDER BY sort_order,display_name`)).rows); }
  async doctors(scope: Scope,specialtyCode?: string) { return this.transaction(scope,async db => (await db.query(`
    SELECT u.id,u.display_name,COALESCE(profile.specialties,'[]'::jsonb) AS specialties
    FROM membership m JOIN staff_user u ON u.id=m.user_id
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'code',c.code,'display_name',c.display_name,'category',c.category,
        'is_primary',ds.is_primary,'verification_status',ds.verification_status
      ) ORDER BY ds.is_primary DESC,c.sort_order,c.code) AS specialties
      FROM doctor_specialty ds JOIN clinical_specialty c ON c.code=ds.specialty_code AND c.active
      WHERE ds.tenant_id=m.tenant_id AND ds.branch_id=m.branch_id AND ds.doctor_id=m.user_id
    ) profile ON true
    WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.role='doctor' AND u.active
      AND ($3::text IS NULL OR EXISTS (
        SELECT 1 FROM doctor_specialty ds WHERE ds.tenant_id=m.tenant_id AND ds.branch_id=m.branch_id
          AND ds.doctor_id=m.user_id AND ds.specialty_code=$3
      ))
    ORDER BY u.display_name,u.id`,[scope.tenant_id,scope.branch_id,specialtyCode ?? null])).rows); }
  async updateDoctorSpecialties(scope: Scope,doctorId: string,input: z.infer<typeof doctorSpecialtyAssignment>,key: string,requestId: string) {
    return this.mutate(scope,'DOCTOR_SPECIALTIES_UPDATED',key,{doctorId,...input},requestId,async db => {
      const doctor = await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,
      [scope.tenant_id,scope.branch_id,doctorId]);
      if (!doctor.rowCount) throw new NotFoundException('Active branch doctor not found');
      const codes=input.specialties.map(item=>item.code);
      if (codes.length) {
        const available=await db.query('SELECT code FROM clinical_specialty WHERE active AND code=ANY($1::text[])',[codes]);
        if (available.rowCount !== codes.length) throw new UnprocessableEntityException('Unknown or inactive specialty code');
      }
      await db.query('DELETE FROM doctor_specialty WHERE tenant_id=$1 AND branch_id=$2 AND doctor_id=$3',
        [scope.tenant_id,scope.branch_id,doctorId]);
      for (const item of input.specialties) await db.query(`INSERT INTO doctor_specialty
        (tenant_id,branch_id,doctor_id,specialty_code,is_primary,verification_status,captured_by)
        VALUES($1,$2,$3,$4,$5,'LOCAL_CAPTURE',$6)`,
      [scope.tenant_id,scope.branch_id,doctorId,item.code,item.is_primary,scope.user_id]);
      const specialties=(await db.query(`SELECT c.code,c.display_name,c.category,ds.is_primary,ds.verification_status
        FROM doctor_specialty ds JOIN clinical_specialty c ON c.code=ds.specialty_code
        WHERE ds.tenant_id=$1 AND ds.branch_id=$2 AND ds.doctor_id=$3
        ORDER BY ds.is_primary DESC,c.sort_order,c.code`,[scope.tenant_id,scope.branch_id,doctorId])).rows;
      return { id:doctorId,specialties };
    });
  }
  async appointments(scope: Scope) { return this.transaction(scope,async db => (await db.query(`SELECT a.*,p.name AS patient_name,u.display_name AS doctor_name
    FROM appointment a JOIN patient p ON p.id=a.patient_id JOIN staff_user u ON u.id=a.doctor_id ORDER BY a.starts_at DESC,a.id LIMIT 100`)).rows); }
  async audit(scope: Scope) { return this.transaction(scope,async db => (await db.query('SELECT * FROM audit_event ORDER BY occurred_at DESC,id LIMIT 100')).rows); }
  private async mutate<T>(scope: Scope,operation: string,key: string,payload: unknown,requestId: string,fn: (db: PoolClient) => Promise<T & {id: string}>) {
    return this.transaction(scope,async db => {
      const current = (await db.query('SELECT role FROM membership WHERE tenant_id=$1 AND branch_id=$2 AND user_id=$3',[scope.tenant_id,scope.branch_id,scope.user_id])).rows[0];
      const role = current?.role ?? scope.role;
      const allowed = PERMISSIONS[operation];
      if (!allowed || !allowed.includes(role)) throw new ForbiddenException(`${operation} is not permitted for role ${role}`);
      const values = [scope.tenant_id,scope.branch_id,scope.user_id,operation,key];
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[values.join(':')]);
      const hash = digest(JSON.stringify(payload));
      const existing = await db.query('SELECT payload_hash,response FROM idempotency_result WHERE tenant_id=$1 AND branch_id=$2 AND actor_id=$3 AND operation=$4 AND key=$5',values);
      if (existing.rowCount) {
        if (existing.rows[0].payload_hash !== hash) throw new ConflictException('Idempotency key already used for another payload');
        return existing.rows[0].response;
      }
      const entity = await fn(db);
      await db.query('INSERT INTO audit_event(id,tenant_id,branch_id,actor_id,action,entity_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [randomUUID(),scope.tenant_id,scope.branch_id,scope.user_id,operation,entity.id,requestId]);
      await db.query('INSERT INTO idempotency_result(tenant_id,branch_id,actor_id,operation,key,payload_hash,response) VALUES($1,$2,$3,$4,$5,$6,$7)',[...values,hash,JSON.stringify(entity)]);
      return entity;
    });
  }
  async register(scope: Scope,input: z.infer<typeof patientInput>,key: string,requestId: string) {
    return this.mutate(scope,'PATIENT_REGISTERED',key,input,requestId,async db => {
      const counter = (await db.query('UPDATE tenant SET patient_sequence=patient_sequence+1 WHERE id=$1 RETURNING code,patient_sequence',[scope.tenant_id])).rows[0];
      const year = new Intl.DateTimeFormat('en',{timeZone:'Asia/Kolkata',year:'2-digit'}).format(new Date());
      const uhid = `${input.temporary ? 'TMP-' : ''}${counter.code}-${year}-${String(counter.patient_sequence).padStart(7,'0')}`;
      const dob = input.dob ?? null;
      const precision = dob ? (input.dob_precision ?? 'EXACT') : null;
      const patientId = randomUUID();
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const phoneCipher = input.phone ? encryptPhi(dek,scope.tenant_id,input.phone,phiAad(scope.tenant_id,'patient',patientId,'phone',keyVersion),keyVersion) : null;
      const phoneHmac = input.phone ? hmacBlindIndex(dek,scope.tenant_id,'phone',input.phone) : null;
      const abhaCipher = input.abha ? encryptPhi(dek,scope.tenant_id,input.abha,phiAad(scope.tenant_id,'patient',patientId,'abha',keyVersion),keyVersion) : null;
      const abhaHmac = input.abha ? hmacBlindIndex(dek,scope.tenant_id,'abha',input.abha) : null;
      const row = (await db.query(`INSERT INTO patient(id,tenant_id,uhid,name,dob,dob_precision,gender,phone,abha,phone_cipher,phone_hmac,abha_cipher,abha_hmac,pii_key_version)
        VALUES($1,$2,$3,$4,$5,$6,$7,NULL,NULL,$8,$9,$10,$11,$12) RETURNING *`,
        [patientId,scope.tenant_id,uhid,input.name,dob,precision,input.gender ?? 'unknown',phoneCipher,phoneHmac,abhaCipher,abhaHmac,keyVersion])).rows[0];
      const trimmed = input.name.trim();
      const namePattern = trimmed.length >= 3 ? likeContains(trimmed) : null;
      const duplicate = (await db.query(`SELECT id,uhid,name FROM patient WHERE id<>$1 AND (($2::text IS NOT NULL AND phone_hmac=$2) OR ($3::text IS NOT NULL AND name ILIKE $3 ESCAPE '\\')) ORDER BY created_at DESC LIMIT 5`,
        [row.id,phoneHmac,namePattern])).rows;
      const hydrated = await this.decryptPatientPii(db,scope.tenant_id,row);
      return { ...hydrated, duplicate_hint: duplicate };
    });
  }
  async book(scope: Scope,input: z.infer<typeof appointmentInput>,key: string,requestId: string) {
    return this.mutate(scope,'APPOINTMENT_BOOKED',key,input,requestId,async db => {
      if (!(await db.query('SELECT 1 FROM patient WHERE id=$1',[input.patientId])).rowCount) throw new NotFoundException();
      const member = await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,[scope.tenant_id,scope.branch_id,input.doctorId]);
      if (!member.rowCount) throw new NotFoundException();
      const primarySpecialty = input.specialtyCode ? null : (await db.query(`SELECT specialty_code FROM doctor_specialty
        WHERE tenant_id=$1 AND branch_id=$2 AND doctor_id=$3 AND is_primary`,
      [scope.tenant_id,scope.branch_id,input.doctorId])).rows[0]?.specialty_code as string | undefined;
      const specialtyCode=input.specialtyCode ?? primarySpecialty ?? null;
      if (specialtyCode) {
        const eligible=await db.query(`SELECT 1 FROM doctor_specialty ds JOIN clinical_specialty c ON c.code=ds.specialty_code
          WHERE ds.tenant_id=$1 AND ds.branch_id=$2 AND ds.doctor_id=$3 AND ds.specialty_code=$4 AND c.active`,
        [scope.tenant_id,scope.branch_id,input.doctorId,specialtyCode]);
        if (!eligible.rowCount) throw new UnprocessableEntityException('Selected doctor is not assigned to this specialty at the branch');
      }
      return (await db.query(`INSERT INTO appointment(id,tenant_id,branch_id,patient_id,doctor_id,specialty_code,starts_at,ends_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,input.patientId,input.doctorId,specialtyCode,input.startsAt,input.endsAt])).rows[0];
    });
  }
  async visits(scope: Scope) { return this.transaction(scope,async db => (await db.query(`SELECT v.id,v.patient_id,v.token_no,v.state,v.version,v.service_date,v.doctor_id,v.triage_priority,v.triage_reason,
    p.name AS patient_name,p.uhid,d.display_name AS doctor_name FROM visit v JOIN patient p ON p.id=v.patient_id
    LEFT JOIN staff_user d ON d.id=v.doctor_id WHERE v.service_date=(now() AT TIME ZONE 'Asia/Kolkata')::date
    ORDER BY CASE v.triage_priority WHEN 'EMERGENCY' THEN 0 WHEN 'STAT' THEN 1 ELSE 2 END,v.token_no,v.id`)).rows); }
  async visitDetail(scope: Scope,visitId: string) { return this.transaction(scope,async db => {
    const visit = (await db.query(`SELECT v.*,p.name AS patient_name,p.uhid,d.display_name AS doctor_name FROM visit v
      JOIN patient p ON p.id=v.patient_id LEFT JOIN staff_user d ON d.id=v.doctor_id WHERE v.id=$1`,[visitId])).rows[0];
    if (!visit) throw new NotFoundException();
    const doc = (await db.query('SELECT id,status,current_version,signed_version_id FROM clinical_document WHERE visit_id=$1',[visitId])).rows[0];
    let draft: unknown = null;
    if (doc && doc.current_version > 0) {
      const v = (await db.query('SELECT id,content,content_hash,version,signed FROM clinical_document_version WHERE document_id=$1 AND version=$2',[doc.id,doc.current_version])).rows[0];
      if (v) {
        draft = { content: await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',v.id,'content',v.content), content_hash: v.content_hash, version: v.version, signed: v.signed };
      }
    }
    return { ...visit, document: doc ?? null, draft };
  }); }
  async checkIn(scope: Scope,input: z.infer<typeof checkInInput>,key: string,requestId: string) {
    return this.mutate(scope,'VISIT_CHECKED_IN',key,input,requestId,async db => {
      if (!(await db.query('SELECT 1 FROM patient WHERE id=$1',[input.patient_id])).rowCount) throw new NotFoundException();
      if (input.assigned_doctor_id) {
        const member = await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id
          WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,[scope.tenant_id,scope.branch_id,input.assigned_doctor_id]);
        if (!member.rowCount) throw new NotFoundException('Doctor not available at this branch');
      }
      if (input.appointment_id) {
        const appointment = await db.query('SELECT 1 FROM appointment WHERE id=$1 AND patient_id=$2',[input.appointment_id,input.patient_id]);
        if (!appointment.rowCount) throw new NotFoundException('Appointment not found for this patient');
      }
      const serviceDate = (await db.query(`SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d`)).rows[0].d;
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`token:${scope.tenant_id}:${scope.branch_id}:${serviceDate}`]);
      const tokenNo = (await db.query('SELECT COALESCE(MAX(token_no),0)+1 AS n FROM visit WHERE tenant_id=$1 AND branch_id=$2 AND service_date=$3',
        [scope.tenant_id,scope.branch_id,serviceDate])).rows[0].n;
      const state = input.assigned_doctor_id ? 'WAITING_DOCTOR' : 'CHECKED_IN';
      const visitId = randomUUID();
      const visit = (await db.query(`INSERT INTO visit(id,tenant_id,branch_id,patient_id,doctor_id,appointment_id,service_date,token_no,state,triage_priority,triage_reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [visitId,scope.tenant_id,scope.branch_id,input.patient_id,input.assigned_doctor_id ?? null,input.appointment_id ?? null,serviceDate,tokenNo,state,input.triage_priority,input.triage_reason ?? null])).rows[0];
      if (input.triage_priority !== 'ROUTINE') await db.query(`INSERT INTO audit_event(id,tenant_id,branch_id,actor_id,action,entity_id,request_id)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[randomUUID(),scope.tenant_id,scope.branch_id,scope.user_id,`${input.triage_priority}_TRIAGE_BYPASS`,visitId,requestId]);
      return visit;
    });
  }
  async transition(scope: Scope,visitId: string,input: z.infer<typeof transitionInput>,key: string,requestId: string) {
    return this.mutate(scope,'VISIT_TRANSITIONED',key,{visitId,...input},requestId,async db => {
      const visit = (await db.query('SELECT * FROM visit WHERE id=$1 FOR UPDATE',[visitId])).rows[0];
      if (!visit) throw new NotFoundException();
      if (visit.version !== input.expected_version) throw new ConflictException('Stale visit version');
      const allowed = TRANSITIONS[visit.state] ?? [];
      if (!allowed.includes(input.target_state)) throw new ConflictException(`Cannot move ${visit.state} to ${input.target_state}`);
      if (['IN_CONSULT','COMPLETED'].includes(input.target_state)) {
        if (scope.role !== 'doctor' || visit.doctor_id !== scope.user_id) throw new ForbiddenException('Only the assigned doctor may advance a consultation');
      }
      return (await db.query('UPDATE visit SET state=$2,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[visitId,input.target_state])).rows[0];
    });
  }
  async reassign(scope: Scope,visitId: string,input: z.infer<typeof reassignInput>,key: string,requestId: string) {
    return this.mutate(scope,'VISIT_REASSIGNED',key,{visitId,...input},requestId,async db => {
      const visit = (await db.query('SELECT * FROM visit WHERE id=$1 FOR UPDATE',[visitId])).rows[0];
      if (!visit) throw new NotFoundException();
      if (visit.version !== input.expected_version) throw new ConflictException('Stale visit version');
      if (['COMPLETED','NO_SHOW'].includes(visit.state)) throw new ConflictException('Cannot reassign a closed visit');
      const member = await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,[scope.tenant_id,scope.branch_id,input.doctor_id]);
      if (!member.rowCount) throw new NotFoundException('Doctor not available at this branch');
      // An unsigned draft follows the newly assigned doctor; signed history never moves.
      await db.query(`UPDATE clinical_document SET doctor_id=$2,updated_at=now() WHERE visit_id=$1 AND status='DRAFT'`,[visitId,input.doctor_id]);
      return (await db.query('UPDATE visit SET doctor_id=$2,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[visitId,input.doctor_id])).rows[0];
    });
  }
  async saveDraft(scope: Scope,visitId: string,input: z.infer<typeof draftInput>,key: string,requestId: string) {
    return this.mutate(scope,'CONSULT_DRAFT_SAVED',key,{visitId,...input},requestId,async db => {
      const visit = (await db.query('SELECT * FROM visit WHERE id=$1 FOR UPDATE',[visitId])).rows[0];
      if (!visit) throw new NotFoundException();
      if (visit.doctor_id !== scope.user_id) throw new ForbiddenException('Only the assigned doctor may author this consultation');
      if (visit.state !== 'IN_CONSULT') throw new ConflictException('Consultation is not in progress');
      let doc = (await db.query('SELECT * FROM clinical_document WHERE visit_id=$1',[visitId])).rows[0];
      if (doc && doc.status === 'SIGNED') throw new ConflictException('Signed document is immutable; use an addendum');
      if (!doc) {
        doc = (await db.query(`INSERT INTO clinical_document(id,tenant_id,branch_id,visit_id,patient_id,doctor_id)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[randomUUID(),scope.tenant_id,scope.branch_id,visitId,visit.patient_id,scope.user_id])).rows[0];
      }
      if (doc.current_version !== input.expected_version) throw new ConflictException('Stale draft version');
      const { expected_version, ...content } = input;
      void expected_version;
      const version = doc.current_version + 1;
      const versionId = randomUUID();
      const hash = digest(JSON.stringify(content));
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const inserted = (await db.query(`INSERT INTO clinical_document_version(id,tenant_id,branch_id,document_id,version,content,content_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,version,content_hash,created_at`,
        [versionId,scope.tenant_id,scope.branch_id,doc.id,version,sealPhi(dek,scope.tenant_id,content,phiAad(scope.tenant_id,'clinical_document_version',versionId,'content',keyVersion),keyVersion),hash])).rows[0];
      await db.query('UPDATE clinical_document SET current_version=$2,updated_at=now() WHERE id=$1',[doc.id,version]);
      return { id: doc.id, document_id: doc.id, version: inserted.version, content_hash: inserted.content_hash, status: 'DRAFT', updated_at: inserted.created_at };
    });
  }
  async sign(scope: Scope,documentId: string,input: z.infer<typeof signInput>,key: string,requestId: string) {
    return this.mutate(scope,'CLINICAL_DOCUMENT_SIGNED',key,{documentId,...input},requestId,async db => {
      const doc = (await db.query('SELECT * FROM clinical_document WHERE id=$1 FOR UPDATE',[documentId])).rows[0];
      if (!doc) throw new NotFoundException();
      if (doc.status === 'SIGNED') throw new ConflictException('Document already signed');
      const visit = (await db.query('SELECT * FROM visit WHERE id=$1 FOR UPDATE',[doc.visit_id])).rows[0];
      if (visit.doctor_id !== scope.user_id || doc.doctor_id !== scope.user_id) throw new ForbiddenException('Only the currently assigned doctor may sign');
      const practitioner = (await db.query('SELECT reg_no FROM staff_user WHERE id=$1 AND active',[scope.user_id])).rows[0];
      if (!practitioner?.reg_no) throw new ForbiddenException('A practitioner registration number is required to sign');
      if (visit.state !== 'IN_CONSULT') throw new ConflictException('Consultation is not in progress');
      if (input.expected_version !== doc.current_version) throw new ConflictException('Stale draft version; review the latest saved draft');
      const draft = (await db.query('SELECT * FROM clinical_document_version WHERE document_id=$1 AND version=$2 AND signed=false',[documentId,input.expected_version])).rows[0];
      if (!draft) throw new ConflictException('No matching unsigned version');
      if (draft.content_hash !== input.reviewed_content_hash) throw new ConflictException('Reviewed content does not match the saved version');
      const version = doc.current_version + 1;
      const signedId = randomUUID();
      const decryptedDraft = await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',draft.id,'content',draft.content);
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const signed = (await db.query(`INSERT INTO clinical_document_version(id,tenant_id,branch_id,document_id,version,content,content_hash,signed,signed_by,signed_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,true,$8,now()) RETURNING id,version,content_hash,signed_at`,
        [signedId,scope.tenant_id,scope.branch_id,documentId,version,sealPhi(dek,scope.tenant_id,decryptedDraft,phiAad(scope.tenant_id,'clinical_document_version',signedId,'content',keyVersion),keyVersion),draft.content_hash,scope.user_id])).rows[0];
      await db.query(`UPDATE clinical_document SET status='SIGNED',current_version=$2,signed_version_id=$3,updated_at=now() WHERE id=$1`,[documentId,version,signed.id]);
      return { id: documentId, document_id: documentId, signed_version_id: signed.id, version: signed.version, signed_at: signed.signed_at, content_hash: signed.content_hash, status: 'SIGNED' };
    });
  }
  async addendum(scope: Scope,documentId: string,input: z.infer<typeof addendumInput>,key: string,requestId: string) {
    return this.mutate(scope,'ADDENDUM_ADDED',key,{documentId,...input},requestId,async db => {
      const doc = (await db.query('SELECT * FROM clinical_document WHERE id=$1',[documentId])).rows[0];
      if (!doc) throw new NotFoundException();
      if (doc.status !== 'SIGNED' || !doc.signed_version_id) throw new ConflictException('Only a signed document can receive an addendum');
      if (doc.doctor_id !== scope.user_id) throw new ForbiddenException('Only the authoring doctor may add an addendum');
      const content = { note: input.note, reason: input.reason ?? null };
      const hash = digest(JSON.stringify(content));
      const addendumId = randomUUID();
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const row = (await db.query(`INSERT INTO clinical_document_addendum(id,tenant_id,branch_id,document_id,version_id,content,content_hash,authored_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,created_at`,
        [addendumId,scope.tenant_id,scope.branch_id,documentId,doc.signed_version_id,sealPhi(dek,scope.tenant_id,content,phiAad(scope.tenant_id,'clinical_document_addendum',addendumId,'content',keyVersion),keyVersion),hash,scope.user_id])).rows[0];
      return { id: row.id, addendum_id: row.id, document_id: documentId, created_at: row.created_at };
    });
  }
  async downloadPdf(scope: Scope,documentId: string,version: number) {
    return this.transaction(scope,async db => {
      const doc = (await db.query(`SELECT d.id,d.status,d.doctor_id,p.name AS patient_name,p.uhid,p.gender,p.dob,u.display_name AS doctor_name,u.reg_no
        FROM clinical_document d JOIN patient p ON p.id=d.patient_id JOIN staff_user u ON u.id=d.doctor_id WHERE d.id=$1`,[documentId])).rows[0];
      if (!doc) throw new NotFoundException();
      const ver = (await db.query('SELECT id,version,content,content_hash,signed,signed_at FROM clinical_document_version WHERE document_id=$1 AND version=$2',[documentId,version])).rows[0];
      if (!ver) throw new NotFoundException();
      // S1C2-BUG-01: unsigned drafts are never released to front desk/billing; only the authoring doctor may preview.
      if (!ver.signed && (scope.role !== 'doctor' || doc.doctor_id !== scope.user_id)) {
        throw new ConflictException('Unsigned drafts are only available to the authoring doctor');
      }
      const clinic = (await db.query('SELECT t.name AS clinic,b.name AS branch FROM tenant t JOIN branch b ON b.tenant_id=t.id WHERE b.id=$1',[scope.branch_id])).rows[0];
      const addenda = (await db.query('SELECT id,content,created_at FROM clinical_document_addendum WHERE document_id=$1 ORDER BY created_at',[documentId])).rows;
      const decodedAddenda = [];
      for (const a of addenda) {
        decodedAddenda.push({
          content: await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_addendum',a.id,'content',a.content),
          created_at: new Date(a.created_at).toISOString(),
        });
      }
      return renderPrescriptionPdf({
        clinic: { clinic: clinic.clinic, branch: clinic.branch },
        patient: { name: doc.patient_name, uhid: doc.uhid, gender: doc.gender, dob: doc.dob },
        doctor: { name: doc.doctor_name, reg_no: doc.reg_no },
        version: ver.version,
        signed: ver.signed,
        draft: !ver.signed,
        signed_at: ver.signed_at ? new Date(ver.signed_at).toISOString() : null,
        content_hash: ver.content_hash,
        content: await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',ver.id,'content',ver.content),
        addenda: decodedAddenda,
      });
    });
  }
  private assertRole(scope: Scope, roles: readonly string[]) {
    if (!roles.includes(scope.role)) throw new ForbiddenException('This action is not permitted for your role');
  }
  private fyFor(date: Date): string {
    const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(date);
    const year = Number(parts.find(p => p.type === 'year')?.value);
    const month = Number(parts.find(p => p.type === 'month')?.value);
    const start = month >= 4 ? year : year - 1;
    return `${String(start % 100).padStart(2,'0')}-${String((start + 1) % 100).padStart(2,'0')}`;
  }
  private async nextNumber(db: PoolClient, scope: Scope, docType: string, fy: string): Promise<number> {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`seq:${scope.tenant_id}:${scope.branch_id}:${docType}:${fy}`]);
    return (await db.query(`INSERT INTO document_sequence(tenant_id,branch_id,doc_type,fy,next_no) VALUES($1,$2,$3,$4,1)
      ON CONFLICT(tenant_id,branch_id,doc_type,fy) DO UPDATE SET next_no=document_sequence.next_no+1 RETURNING next_no`,
      [scope.tenant_id,scope.branch_id,docType,fy])).rows[0].next_no;
  }
  async services(scope: Scope) { return this.transaction(scope,async db => (await db.query(
    'SELECT code,description,tax_rule_code,default_price_paise FROM service_catalog WHERE active ORDER BY code')).rows); }
  async invoices(scope: Scope) { return this.transaction(scope,async db => (await db.query(
    `SELECT i.id,i.visit_id,i.admission_id,i.invoice_type,i.status,i.invoice_no,i.subtotal_paise,i.tax_paise,i.total_paise,i.paid_paise,
       COALESCE(c.credited_paise,0)::int AS credited_paise,GREATEST(i.total_paise-i.paid_paise-COALESCE(c.credited_paise,0),0)::int AS balance_paise,
       i.version,i.created_at,i.finalized_at,p.name AS patient_name,p.uhid,v.token_no
     FROM invoice i JOIN patient p ON p.id=i.patient_id LEFT JOIN visit v ON v.id=i.visit_id
     LEFT JOIN LATERAL (SELECT sum(amount_paise) AS credited_paise FROM credit_note WHERE tenant_id=i.tenant_id AND invoice_id=i.id) c ON true
     ORDER BY i.created_at DESC,i.id LIMIT 100`)).rows); }
  async creditNotes(scope: Scope,invoiceId: string) { return this.transaction(scope,async db => {
    if (!(await db.query('SELECT 1 FROM invoice WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',[scope.tenant_id,scope.branch_id,invoiceId])).rowCount) throw new NotFoundException();
    return (await db.query(`SELECT c.*,COALESCE(jsonb_agg(l ORDER BY l.id) FILTER(WHERE l.id IS NOT NULL),'[]'::jsonb) AS lines
      FROM credit_note c LEFT JOIN credit_note_line l ON l.tenant_id=c.tenant_id AND l.credit_note_id=c.id
      WHERE c.tenant_id=$1 AND c.branch_id=$2 AND c.invoice_id=$3 GROUP BY c.id ORDER BY c.created_at,c.id`,
    [scope.tenant_id,scope.branch_id,invoiceId])).rows;
  }); }
  async createCreditNote(scope: Scope,invoiceId: string,input: z.infer<typeof creditNoteInput>,key: string,requestId: string) {
    return this.mutate(scope,'CREDIT_NOTE_ISSUED',key,{invoiceId,...input},requestId,async db => {
      const invoice=(await db.query(`SELECT * FROM invoice WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,invoiceId])).rows[0];
      if (!invoice) throw new NotFoundException();
      if (!['FINALIZED','PARTIALLY_PAID','PAID'].includes(invoice.status)) throw new ConflictException('Only a finalized invoice can receive a credit note');
      const fy=this.fyFor(new Date());
      const sequence=await this.nextNumber(db,scope,'CREDIT_NOTE',fy);
      const branch=(await db.query('SELECT code FROM branch WHERE id=$1',[scope.branch_id])).rows[0];
      const creditNoteId=randomUUID();
      const lines: { id:string; invoice_line_id:string; quantity:number; line_subtotal_paise:number; line_tax_paise:number; line_total_paise:number }[]=[];
      let amount=0;
      for (const adjustment of input.lines) {
        const source=(await db.query(`SELECT * FROM invoice_line WHERE tenant_id=$1 AND branch_id=$2 AND invoice_id=$3 AND id=$4 FOR UPDATE`,
          [scope.tenant_id,scope.branch_id,invoiceId,adjustment.invoice_line_id])).rows[0] as
          { id:string; quantity:number; unit_price_paise:number; line_tax_paise:number }|undefined;
        if (!source) throw new NotFoundException('Invoice line not found on this invoice');
        const prior=(await db.query(`SELECT COALESCE(sum(quantity),0)::int AS quantity,COALESCE(sum(line_tax_paise),0)::int AS tax_paise
          FROM credit_note_line WHERE tenant_id=$1 AND branch_id=$2 AND invoice_line_id=$3`,
        [scope.tenant_id,scope.branch_id,source.id])).rows[0] as { quantity:number; tax_paise:number };
        const remainingQuantity=source.quantity-prior.quantity;
        if (adjustment.quantity>remainingQuantity) throw new UnprocessableEntityException('Credit quantity exceeds the uncredited invoice quantity');
        const remainingTax=source.line_tax_paise-prior.tax_paise;
        const tax=adjustment.quantity===remainingQuantity?remainingTax:Math.floor(source.line_tax_paise*adjustment.quantity/source.quantity);
        const subtotal=source.unit_price_paise*adjustment.quantity;
        const line={id:randomUUID(),invoice_line_id:source.id,quantity:adjustment.quantity,line_subtotal_paise:subtotal,line_tax_paise:tax,line_total_paise:subtotal+tax};
        lines.push(line); amount+=line.line_total_paise;
      }
      const credited=(await db.query('SELECT COALESCE(sum(amount_paise),0)::int AS amount FROM credit_note WHERE tenant_id=$1 AND invoice_id=$2',
        [scope.tenant_id,invoiceId])).rows[0].amount as number;
      if (amount<=0 || credited+amount>invoice.total_paise) throw new UnprocessableEntityException('Credit exceeds the remaining invoice value');
      const creditNoteNo=`CN/${branch.code}/${fy}/${String(sequence).padStart(6,'0')}`;
      const note=(await db.query(`INSERT INTO credit_note(id,tenant_id,branch_id,invoice_id,credit_note_no,amount_paise,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [creditNoteId,scope.tenant_id,scope.branch_id,invoiceId,creditNoteNo,amount,input.reason])).rows[0];
      for (const line of lines) await db.query(`INSERT INTO credit_note_line(id,tenant_id,branch_id,credit_note_id,invoice_line_id,quantity,line_subtotal_paise,line_tax_paise,line_total_paise)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [line.id,scope.tenant_id,scope.branch_id,creditNoteId,line.invoice_line_id,line.quantity,line.line_subtotal_paise,line.line_tax_paise,line.line_total_paise]);
      return { ...note,lines };
    });
  }
  async refunds(scope: Scope,paymentId: string) { return this.transaction(scope,async db => {
    if (!(await db.query('SELECT 1 FROM payment WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',[scope.tenant_id,scope.branch_id,paymentId])).rowCount) throw new NotFoundException();
    return (await db.query(`SELECT r.*,c.credit_note_no,e.decision AS reconciled_decision,e.provider_reference,e.created_at AS reconciled_at
      FROM refund r JOIN credit_note c ON c.tenant_id=r.tenant_id AND c.id=r.credit_note_id
      LEFT JOIN LATERAL (SELECT decision,provider_reference,created_at FROM refund_event WHERE tenant_id=r.tenant_id AND refund_id=r.id ORDER BY created_at DESC,id DESC LIMIT 1) e ON true
      WHERE r.tenant_id=$1 AND r.branch_id=$2 AND r.payment_id=$3 ORDER BY r.created_at,r.id`,
    [scope.tenant_id,scope.branch_id,paymentId])).rows;
  }); }
  async requestRefund(scope: Scope,paymentId: string,input: z.infer<typeof refundRequestInput>,key: string,requestId: string) {
    return this.mutate(scope,'PAYMENT_REFUND_REQUESTED',key,{paymentId,...input},requestId,async db => {
      const payment=(await db.query(`SELECT * FROM payment WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,paymentId])).rows[0];
      if (!payment) throw new NotFoundException();
      if (!['CASH','UPI','CARD'].includes(payment.method) || !['CAPTURED','PARTIALLY_REFUNDED'].includes(payment.status))
        throw new ConflictException('Only a captured patient tender can be refunded');
      const credit=(await db.query(`SELECT * FROM credit_note WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 AND invoice_id=$4 FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,input.credit_note_id,payment.invoice_id])).rows[0];
      if (!credit) throw new UnprocessableEntityException('Refund must reference a credit note for this invoice');
      const reservedForCredit=(await db.query(`SELECT COALESCE(sum(r.amount_paise) FILTER(WHERE latest.decision IS NULL OR latest.decision='SUCCEEDED'),0)::int AS amount
        FROM refund r LEFT JOIN LATERAL (SELECT decision FROM refund_event e WHERE e.tenant_id=r.tenant_id AND e.refund_id=r.id ORDER BY e.created_at DESC,e.id DESC LIMIT 1) latest ON true
        WHERE r.tenant_id=$1 AND r.credit_note_id=$2`,[scope.tenant_id,input.credit_note_id])).rows[0].amount as number;
      const reservedForPayment=(await db.query(`SELECT COALESCE(sum(r.amount_paise) FILTER(WHERE latest.decision IS NULL OR latest.decision='SUCCEEDED'),0)::int AS amount
        FROM refund r LEFT JOIN LATERAL (SELECT decision FROM refund_event e WHERE e.tenant_id=r.tenant_id AND e.refund_id=r.id ORDER BY e.created_at DESC,e.id DESC LIMIT 1) latest ON true
        WHERE r.tenant_id=$1 AND r.payment_id=$2`,[scope.tenant_id,paymentId])).rows[0].amount as number;
      if (input.amount_paise>credit.amount_paise-reservedForCredit || input.amount_paise>payment.amount_paise-reservedForPayment)
        throw new UnprocessableEntityException('Refund exceeds the available credit note or captured tender balance');
      return (await db.query(`INSERT INTO refund(id,tenant_id,branch_id,payment_id,credit_note_id,amount_paise,status)
        VALUES($1,$2,$3,$4,$5,$6,'PENDING') RETURNING *`,
      [randomUUID(),scope.tenant_id,scope.branch_id,paymentId,input.credit_note_id,input.amount_paise])).rows[0];
    });
  }
  async reconcileRefund(scope: Scope,refundId: string,input: z.infer<typeof refundReconcileInput>,key: string,requestId: string) {
    return this.mutate(scope,'PAYMENT_REFUND_RECONCILED',key,{refundId,...input},requestId,async db => {
      const refund=(await db.query('SELECT * FROM refund WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',
        [scope.tenant_id,scope.branch_id,refundId])).rows[0];
      if (!refund) throw new NotFoundException();
      const payment=(await db.query('SELECT * FROM payment WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,refund.payment_id])).rows[0];
      const invoice=(await db.query('SELECT * FROM invoice WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,payment.invoice_id])).rows[0];
      const latest=(await db.query(`SELECT id FROM refund_event WHERE tenant_id=$1 AND branch_id=$2 AND refund_id=$3
        ORDER BY created_at DESC,id DESC LIMIT 1`,[scope.tenant_id,scope.branch_id,refundId])).rows[0];
      if (latest) throw new ConflictException('Refund request has already been reconciled');
      const event=(await db.query(`INSERT INTO refund_event(id,tenant_id,branch_id,refund_id,decision,provider_reference,actor_id,request_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [randomUUID(),scope.tenant_id,scope.branch_id,refundId,input.decision,input.provider_reference ?? null,scope.user_id,requestId])).rows[0];
      if (input.decision==='SUCCEEDED') {
        const succeeded=(await db.query(`SELECT COALESCE(sum(r.amount_paise),0)::int AS amount FROM refund r
          JOIN LATERAL (SELECT decision FROM refund_event e WHERE e.tenant_id=r.tenant_id AND e.refund_id=r.id ORDER BY e.created_at DESC,e.id DESC LIMIT 1) e ON true
          WHERE r.tenant_id=$1 AND r.payment_id=$2 AND e.decision='SUCCEEDED'`,
        [scope.tenant_id,payment.id])).rows[0].amount as number;
        await db.query('UPDATE payment SET status=$2 WHERE tenant_id=$1 AND id=$3',
          [scope.tenant_id,succeeded>=payment.amount_paise?'REFUNDED':'PARTIALLY_REFUNDED',payment.id]);
        const paid=Math.max(0,invoice.paid_paise-refund.amount_paise);
        const credited=(await db.query('SELECT COALESCE(sum(amount_paise),0)::int AS amount FROM credit_note WHERE tenant_id=$1 AND invoice_id=$2',
          [scope.tenant_id,invoice.id])).rows[0].amount as number;
        const balance=Math.max(0,invoice.total_paise-paid-credited);
        const status=balance===0?'PAID':paid>0?'PARTIALLY_PAID':'FINALIZED';
        await db.query('UPDATE invoice SET paid_paise=$2,status=$3,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$4',
          [scope.tenant_id,paid,status,invoice.id]);
      }
      return { id:refundId,decision:event.decision,provider_reference:event.provider_reference,refund_amount_paise:refund.amount_paise };
    });
  }
  private async settleAdmissionIfPaid(db: PoolClient,tenantId: string,invoice: { admission_id?: string | null; invoice_type?: string },nextStatus: string) {
    if (nextStatus !== 'PAID' || !invoice.admission_id || invoice.invoice_type !== 'IPD') return;
    const adm = (await db.query(`SELECT id,current_bed_id,status,clinically_discharged_at FROM admission
      WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenantId,invoice.admission_id])).rows[0] as
      { id: string; current_bed_id: string; status: string; clinically_discharged_at: Date | null } | undefined;
    if (!adm || !['CLINICALLY_DISCHARGED','TPA_PENDING'].includes(adm.status)) return;
    await db.query(`UPDATE admission SET status='BILL_SETTLED',version=version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2`,[tenantId,adm.id]);
  }
  async createInvoice(scope: Scope,input: z.infer<typeof invoiceInput>,key: string,requestId: string) {
    return this.mutate(scope,'INVOICE_CREATED',key,input,requestId,async db => {
      const visit = (await db.query('SELECT * FROM visit WHERE id=$1 FOR UPDATE',[input.visit_id])).rows[0];
      if (!visit) throw new NotFoundException();
      const existing = (await db.query("SELECT 1 FROM invoice WHERE visit_id=$1 AND invoice_type='OPD' AND status<>'VOIDED'",[input.visit_id])).rows[0];
      if (existing) throw new ConflictException('An invoice already exists for this visit');
      const today = (await db.query(`SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d`)).rows[0].d;
      const invoiceId = randomUUID();
      let subtotal = 0, tax = 0;
      const lines: { id:string; service_code:string; description:string; sac_hsn:string; quantity:number; unit_price_paise:number; tax_rate_bps:number; subtotal:number; tax:number; total:number }[] = [];
      for (const line of input.lines) {
        const service = (await db.query('SELECT code,description,tax_rule_code,default_price_paise FROM service_catalog WHERE code=$1 AND active',[line.code])).rows[0];
        if (!service) throw new UnprocessableEntityException(`Unknown service code: ${line.code}`);
        const rule = (await db.query(`SELECT sac_hsn,rate_bps FROM tax_rule WHERE code=$1 AND effective_from<=$2 AND (effective_to IS NULL OR effective_to>=$2) ORDER BY effective_from DESC LIMIT 1`,[service.tax_rule_code,today])).rows[0];
        if (!rule) throw new UnprocessableEntityException(`Missing approved tax configuration for ${line.code}`);
        const totals = lineTotals(line.quantity,service.default_price_paise,rule.rate_bps);
        subtotal += totals.subtotal; tax += totals.tax;
        lines.push({ id: randomUUID(), service_code: service.code, description: service.description, sac_hsn: rule.sac_hsn, quantity: line.quantity, unit_price_paise: service.default_price_paise, tax_rate_bps: rule.rate_bps, ...totals });
      }
      const total = subtotal + tax;
      const invoice = (await db.query(`INSERT INTO invoice(id,tenant_id,branch_id,visit_id,patient_id,subtotal_paise,tax_paise,total_paise)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[invoiceId,scope.tenant_id,scope.branch_id,input.visit_id,visit.patient_id,subtotal,tax,total])).rows[0];
      for (const line of lines) {
        await db.query(`INSERT INTO invoice_line(id,tenant_id,branch_id,invoice_id,service_code,description,sac_hsn,quantity,unit_price_paise,tax_rate_bps,line_subtotal_paise,line_tax_paise,line_total_paise)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [line.id,scope.tenant_id,scope.branch_id,invoiceId,line.service_code,line.description,line.sac_hsn,line.quantity,line.unit_price_paise,line.tax_rate_bps,line.subtotal,line.tax,line.total]);
      }
      return { ...invoice, lines };
    });
  }
  async finalizeInvoice(scope: Scope,invoiceId: string,input: z.infer<typeof finalizeInput>,key: string,requestId: string) {
    return this.mutate(scope,'INVOICE_FINALIZED',key,{invoiceId,...input},requestId,async db => {
      const invoice = (await db.query('SELECT * FROM invoice WHERE id=$1 FOR UPDATE',[invoiceId])).rows[0];
      if (!invoice) throw new NotFoundException();
      if (invoice.status !== 'DRAFT') throw new ConflictException('Only a draft invoice can be finalized');
      if (invoice.version !== input.expected_version) throw new ConflictException('Stale invoice version');
      const fy = this.fyFor(new Date());
      const sequence = await this.nextNumber(db,scope,'INVOICE',fy);
      const branch = (await db.query('SELECT code FROM branch WHERE id=$1',[scope.branch_id])).rows[0];
      const invoiceNo = `INV/${branch.code}/${fy}/${String(sequence).padStart(6,'0')}`;
      let paid = Number(invoice.paid_paise ?? 0);
      if (invoice.admission_id && invoice.invoice_type === 'IPD' && paid < invoice.total_paise) {
        const advances = (await db.query(`SELECT id,amount_paise,applied_paise FROM ipd_advance
          WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3 AND applied_paise < amount_paise
          ORDER BY created_at,id FOR UPDATE`,[scope.tenant_id,scope.branch_id,invoice.admission_id])).rows as
          { id: string; amount_paise: number; applied_paise: number }[];
        let advanceTotal = 0;
        for (const adv of advances) {
          const remaining = invoice.total_paise - paid - advanceTotal;
          if (remaining <= 0) break;
          const avail = adv.amount_paise - adv.applied_paise;
          const take = Math.min(avail,remaining);
          if (take > 0) {
            await db.query('UPDATE ipd_advance SET applied_invoice_id=$2,applied_paise=applied_paise+$3 WHERE tenant_id=$1 AND id=$4',
              [scope.tenant_id,invoiceId,take,adv.id]);
            advanceTotal += take;
          }
        }
        if (advanceTotal > 0) {
          const payId = randomUUID();
          await db.query(`INSERT INTO payment(id,tenant_id,branch_id,invoice_id,method,status,amount_paise,captured_at)
            VALUES($1,$2,$3,$4,'ADVANCE','CAPTURED',$5,now())`,[payId,scope.tenant_id,scope.branch_id,invoiceId,advanceTotal]);
          await db.query('INSERT INTO payment_allocation(id,tenant_id,branch_id,payment_id,invoice_id,amount_paise) VALUES($1,$2,$3,$4,$5,$6)',
            [randomUUID(),scope.tenant_id,scope.branch_id,payId,invoiceId,advanceTotal]);
          paid += advanceTotal;
        }
      }
      const nextStatus = paid >= invoice.total_paise ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'FINALIZED';
      const updated = (await db.query(`UPDATE invoice SET status=$2,paid_paise=$3,invoice_no=$4,fy=$5,finalized_at=now(),version=version+1,updated_at=now()
        WHERE id=$1 RETURNING *`,[invoiceId,nextStatus,paid,invoiceNo,fy])).rows[0];
      await this.settleAdmissionIfPaid(db,scope.tenant_id,updated,nextStatus);
      return updated;
    });
  }
  async recordCash(scope: Scope,input: z.infer<typeof cashPaymentInput>,key: string,requestId: string) {
    return this.mutate(scope,'PAYMENT_RECORDED',key,input,requestId,async db => {
      const invoice = (await db.query('SELECT * FROM invoice WHERE id=$1 FOR UPDATE',[input.invoice_id])).rows[0];
      if (!invoice) throw new NotFoundException();
      if (!['FINALIZED','PARTIALLY_PAID'].includes(invoice.status)) throw new ConflictException('Invoice is not payable');
      const balance = invoice.total_paise - invoice.paid_paise;
      if (input.amount_paise > balance) throw new UnprocessableEntityException('Amount exceeds the outstanding balance');
      const paymentId = randomUUID();
      const payment = (await db.query(`INSERT INTO payment(id,tenant_id,branch_id,invoice_id,method,status,amount_paise,captured_at)
        VALUES($1,$2,$3,$4,'CASH','CAPTURED',$5,now()) RETURNING *`,[paymentId,scope.tenant_id,scope.branch_id,invoice.id,input.amount_paise])).rows[0];
      await db.query('INSERT INTO payment_allocation(id,tenant_id,branch_id,payment_id,invoice_id,amount_paise) VALUES($1,$2,$3,$4,$5,$6)',
        [randomUUID(),scope.tenant_id,scope.branch_id,paymentId,invoice.id,input.amount_paise]);
      const paid = invoice.paid_paise + input.amount_paise;
      const nextStatus = paid >= invoice.total_paise ? 'PAID' : 'PARTIALLY_PAID';
      const updated = (await db.query('UPDATE invoice SET paid_paise=$2,status=$3,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',
        [invoice.id,paid,nextStatus])).rows[0];
      await this.settleAdmissionIfPaid(db,scope.tenant_id,updated,nextStatus);
      return { ...payment, invoice: updated, balance_paise: updated.total_paise - updated.paid_paise };
    });
  }
  async createOrder(scope: Scope,input: z.infer<typeof orderInput>,key: string,requestId: string) {
    return this.mutate(scope,'PAYMENT_ORDER_CREATED',key,input,requestId,async db => {
      const invoice = (await db.query('SELECT * FROM invoice WHERE id=$1 FOR UPDATE',[input.invoice_id])).rows[0];
      if (!invoice) throw new NotFoundException();
      if (!['FINALIZED','PARTIALLY_PAID'].includes(invoice.status)) throw new ConflictException('Invoice is not payable');
      const balance = invoice.total_paise - invoice.paid_paise;
      if (balance <= 0) throw new ConflictException('Invoice is already paid');
      const active = await db.query(`SELECT 1 FROM payment WHERE tenant_id=$1 AND invoice_id=$2 AND method='UPI' AND status IN ('CREATED','PENDING','AUTHORIZED') LIMIT 1`,
        [scope.tenant_id,invoice.id]);
      if (active.rowCount) throw new ConflictException('Invoice already has an active UPI order');
      const paymentId = randomUUID();
      const orderId = `order_${paymentId}`;
      const vpa = process.env.UPI_VPA ?? 'sandbox@upi';
      const upi = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent('Clinic (sandbox)')}&am=${(balance / 100).toFixed(2)}&cu=INR&tr=${encodeURIComponent(orderId)}`;
      const payment = (await db.query(`INSERT INTO payment(id,tenant_id,branch_id,invoice_id,method,status,amount_paise,provider,provider_order_id,upi_uri)
        VALUES($1,$2,$3,$4,'UPI','PENDING',$5,'sandbox',$6,$7) RETURNING *`,[paymentId,scope.tenant_id,scope.branch_id,invoice.id,balance,orderId,upi])).rows[0];
      return { ...payment, sandbox: true, amount_paise: balance };
    });
  }
  async paymentWebhook(raw: Buffer,signature: string | undefined,body: unknown) {
    if (!webhookSecrets().length) throw new UnauthorizedException('Webhook secret is not configured');
    if (!signatureMatches(signature,raw)) throw new UnauthorizedException(signature ? 'Invalid webhook signature' : 'Missing webhook signature');
    const event = webhookInput.parse(body);
    const admin = this.adminPool;
    if (!admin) throw new ServiceUnavailableException('Webhook processing is not configured');
    const db = await admin.connect();
    try {
      await db.query('BEGIN');
      const inbox = await db.query(`INSERT INTO webhook_inbox(id,provider,provider_event_id,payload) VALUES($1,$2,$3,$4)
        ON CONFLICT(provider,provider_event_id) DO NOTHING RETURNING id`,[randomUUID(),event.provider,event.provider_event_id,JSON.stringify(event)]);
      if (!inbox.rowCount) { await db.query('COMMIT'); return { received: true, duplicate: true }; }
      const payment = (await db.query('SELECT * FROM payment WHERE provider=$1 AND provider_order_id=$2 FOR UPDATE',[event.provider,event.order_id])).rows[0];
      if (!payment) {
        await db.query(`UPDATE webhook_inbox SET processed_at=now(),outcome='UNKNOWN_ORDER' WHERE provider=$1 AND provider_event_id=$2`,[event.provider,event.provider_event_id]);
        await db.query('COMMIT');
        return { received: true, duplicate: false, outcome: 'UNKNOWN_ORDER' };
      }
      const rank: Record<string, number> = { CREATED:0, PENDING:1, AUTHORIZED:2, CAPTURED:3, PARTIALLY_REFUNDED:4, REFUNDED:5 };
      const current = rank[payment.status] ?? 0;
      const target = rank[event.status] ?? -1;
      let outcome = 'NOOP';
      if (event.status === 'FAILED') {
        if (payment.status === 'CREATED' || payment.status === 'PENDING') {
          await db.query(`UPDATE payment SET status='FAILED' WHERE id=$1`,[payment.id]);
          outcome = 'FAILED';
        }
      } else if (event.status === 'CAPTURED') {
        if (event.amount_paise !== payment.amount_paise) {
          outcome = 'AMOUNT_MISMATCH';
        } else if (payment.status !== 'CAPTURED' && !payment.captured_at) {
          await db.query(`UPDATE payment SET status='CAPTURED',provider_payment_id=COALESCE($2,provider_payment_id),captured_at=now() WHERE id=$1`,[payment.id,event.payment_id ?? null]);
          const invoice = (await db.query('SELECT * FROM invoice WHERE id=$1 FOR UPDATE',[payment.invoice_id])).rows[0];
          const applied = Math.max(0,Math.min(payment.amount_paise,invoice.total_paise - invoice.paid_paise));
          const paid = invoice.paid_paise + applied;
          const nextStatus = paid >= invoice.total_paise ? 'PAID' : 'PARTIALLY_PAID';
          await db.query('UPDATE invoice SET paid_paise=$2,status=$3,version=version+1,updated_at=now() WHERE id=$1',
            [invoice.id,paid,nextStatus]);
          await this.settleAdmissionIfPaid(db,payment.tenant_id,invoice,nextStatus);
          if (applied > 0) await db.query('INSERT INTO payment_allocation(id,tenant_id,branch_id,payment_id,invoice_id,amount_paise) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(payment_id,invoice_id) DO NOTHING',
            [randomUUID(),payment.tenant_id,payment.branch_id,payment.id,payment.invoice_id,applied]);
          outcome = 'CAPTURED';
        }
      } else if (target > current && payment.status !== 'FAILED' && event.status !== 'REFUNDED') {
        await db.query('UPDATE payment SET status=$2 WHERE id=$1',[payment.id,event.status]);
        outcome = event.status;
      }
      await db.query(`UPDATE webhook_inbox SET processed_at=now(),outcome=$3 WHERE provider=$1 AND provider_event_id=$2`,[event.provider,event.provider_event_id,outcome]);
      await db.query(`INSERT INTO audit_event(id,tenant_id,branch_id,actor_id,action,entity_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [randomUUID(),payment.tenant_id,payment.branch_id,SYSTEM_USER_ID,`PAYMENT_WEBHOOK_${outcome}`,payment.id,randomUUID()]);
      await db.query('COMMIT');
      return { received: true, duplicate: false, outcome };
    } catch (e) { await db.query('ROLLBACK'); throw e; } finally { db.release(); }
  }
  async labCatalog(scope: Scope) {
    return this.transaction(scope,async db => (await db.query(`SELECT id,code,loinc_code,name,sample_type,tat_target_minutes,critical_low,critical_high,unit,ref_range_text
      FROM lab_test_catalog WHERE active ORDER BY code`)).rows);
  }
  async labOrders(scope: Scope,patientId?: string) {
    return this.transaction(scope,async db => {
      const rows = (await db.query(`SELECT o.*,c.name AS test_name,c.unit,c.tat_target_minutes,c.critical_low,c.critical_high,p.name AS patient_name,
          r.id AS result_id,r.status AS result_status,r.result_value,r.result_text,r.is_critical
        FROM lab_order o JOIN lab_test_catalog c ON c.tenant_id=o.tenant_id AND c.code=o.test_code
        JOIN patient p ON p.tenant_id=o.tenant_id AND p.id=o.patient_id
        LEFT JOIN lab_result r ON r.tenant_id=o.tenant_id AND r.order_id=o.id
        WHERE ($1::uuid IS NULL OR o.patient_id=$1) ORDER BY o.created_at DESC,o.id LIMIT 100`,[patientId ?? null])).rows;
      const current = (await db.query('SELECT now() AS moment')).rows[0].moment as Date;
      const out = [];
      for (const row of rows) {
        out.push({
          ...row,
          result_text: row.result_id ? await this.decryptStoredText(db,scope.tenant_id,'lab_result',row.result_id,'result_text',row.result_text) : null,
          sla: row.status === 'ORDERED' || !row.collected_at ? null
            : labSlaStatus(new Date(row.collected_at).toISOString(),row.tat_target_minutes,new Date(current).toISOString()),
        });
      }
      return out;
    });
  }
  async createLabOrder(scope: Scope,input: z.infer<typeof labOrderImport.labOrderInput>,key: string,requestId: string) {
    return this.mutate(scope,'LAB_ORDER_CREATED',key,input,requestId,async db => {
      const visit = (await db.query('SELECT id FROM visit WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 AND patient_id=$4',
        [scope.tenant_id,scope.branch_id,input.visit_id,input.patient_id])).rows[0];
      if (!visit) throw new NotFoundException('Visit not found for this patient');
      const test = (await db.query('SELECT code FROM lab_test_catalog WHERE tenant_id=$1 AND code=$2 AND active',
        [scope.tenant_id,input.test_code])).rows[0];
      if (!test) throw new UnprocessableEntityException('Unknown lab test code');
      return (await db.query(`INSERT INTO lab_order(id,tenant_id,branch_id,patient_id,visit_id,test_code,ordered_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,input.patient_id,input.visit_id,input.test_code,scope.user_id])).rows[0];
    });
  }
  async collectLabSample(scope: Scope,orderId: string,input: z.infer<typeof labOrderImport.labSampleInput>,key: string,requestId: string) {
    return this.mutate(scope,'LAB_SAMPLE_COLLECTED',key,{orderId,...input},requestId,async db => {
      const order = (await db.query('SELECT * FROM lab_order WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,orderId])).rows[0] as { status: string; test_code: string } | undefined;
      if (!order) throw new NotFoundException('Lab order not found');
      if (order.status !== 'ORDERED') throw new ConflictException('Sample can only be collected for a new order');
      const catalog = (await db.query('SELECT tat_target_minutes FROM lab_test_catalog WHERE tenant_id=$1 AND code=$2',
        [scope.tenant_id,order.test_code])).rows[0] as { tat_target_minutes: number } | undefined;
      if (!catalog) throw new UnprocessableEntityException('Missing lab test configuration');
      return (await db.query(`UPDATE lab_order SET status='SAMPLE_COLLECTED',sample_barcode=$2,collected_at=now(),
        tat_due_at=now()+($3 * interval '1 minute') WHERE tenant_id=$1 AND branch_id=$4 AND id=$5 RETURNING *`,
        [scope.tenant_id,input.sample_barcode,catalog.tat_target_minutes,scope.branch_id,orderId])).rows[0];
    });
  }
  async startLabProcess(scope: Scope,orderId: string,key: string,requestId: string) {
    return this.mutate(scope,'LAB_PROCESS_STARTED',key,{orderId},requestId,async db => {
      const order = (await db.query('SELECT status FROM lab_order WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,orderId])).rows[0] as { status: string } | undefined;
      if (!order) throw new NotFoundException('Lab order not found');
      if (order.status !== 'SAMPLE_COLLECTED') throw new ConflictException('Sample must be collected before processing');
      return (await db.query("UPDATE lab_order SET status='IN_PROCESS' WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 RETURNING *",
        [scope.tenant_id,scope.branch_id,orderId])).rows[0];
    });
  }
  async saveLabResultDraft(scope: Scope,orderId: string,input: z.infer<typeof labOrderImport.labResultDraftInput>,key: string,requestId: string) {
    return this.mutate(scope,'LAB_RESULT_DRAFTED',key,{orderId,...input},requestId,async db => {
      const order = (await db.query('SELECT * FROM lab_order WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,orderId])).rows[0] as { status: string } | undefined;
      if (!order) throw new NotFoundException('Lab order not found');
      if (!['SAMPLE_COLLECTED','IN_PROCESS','RESULT_DRAFT'].includes(order.status)) throw new ConflictException('Lab order cannot accept a draft result');
      const existing = (await db.query(`SELECT * FROM lab_result WHERE tenant_id=$1 AND branch_id=$2 AND order_id=$3
        ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`,[scope.tenant_id,scope.branch_id,orderId])).rows[0] as { id: string; status: string } | undefined;
      if (existing?.status === 'VERIFIED') throw new ConflictException('Verified lab result is immutable');
      const resultId = existing?.id ?? randomUUID();
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const resultText = input.result_text
        ? encryptPhi(dek,scope.tenant_id,input.result_text,phiAad(scope.tenant_id,'lab_result',resultId,'result_text',keyVersion),keyVersion)
        : null;
      const result = existing
        ? (await db.query(`UPDATE lab_result SET result_value=$2,result_text=$3,unit=$4 WHERE tenant_id=$1 AND id=$5 RETURNING *`,
          [scope.tenant_id,input.result_value ?? null,resultText,input.unit,existing.id])).rows[0]
        : (await db.query(`INSERT INTO lab_result(id,tenant_id,branch_id,order_id,result_value,result_text,unit,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [resultId,scope.tenant_id,scope.branch_id,orderId,input.result_value ?? null,resultText,input.unit,scope.user_id])).rows[0];
      await db.query("UPDATE lab_order SET status='RESULT_DRAFT' WHERE tenant_id=$1 AND branch_id=$2 AND id=$3",[scope.tenant_id,scope.branch_id,orderId]);
      return result;
    });
  }
  async verifyLabResult(scope: Scope,orderId: string,key: string,requestId: string) {
    return this.mutate(scope,'LAB_RESULT_VERIFIED',key,{orderId},requestId,async db => {
      const order = (await db.query('SELECT status FROM lab_order WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,orderId])).rows[0] as { status: string } | undefined;
      if (!order) throw new NotFoundException('Lab order not found');
      if (order.status !== 'RESULT_DRAFT') throw new ConflictException('Only a draft result can be verified');
      const doctor = (await db.query(`SELECT s.reg_no FROM membership m JOIN staff_user s ON s.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor'`,
        [scope.tenant_id,scope.branch_id,scope.user_id])).rows[0] as { reg_no: string | null } | undefined;
      if (!doctor?.reg_no?.trim()) throw new ForbiddenException('Only a registered doctor may verify a lab result');
      const result = (await db.query(`UPDATE lab_result SET status='VERIFIED',verified_by=$2,verified_at=now()
        WHERE tenant_id=$1 AND branch_id=$3 AND order_id=$4 AND status='DRAFT' RETURNING *`,
        [scope.tenant_id,scope.user_id,scope.branch_id,orderId])).rows[0];
      if (!result) throw new ConflictException('No draft lab result is available for verification');
      await db.query("UPDATE lab_order SET status='VERIFIED' WHERE tenant_id=$1 AND branch_id=$2 AND id=$3",[scope.tenant_id,scope.branch_id,orderId]);
      return { ...result, result_text: await this.decryptStoredText(db,scope.tenant_id,'lab_result',result.id,'result_text',result.result_text) };
    });
  }
  async labCriticalAlerts(scope: Scope,patientId?: string) {
    return this.transaction(scope,async db => (await db.query(`SELECT a.*,o.patient_id,o.visit_id,o.test_code,c.name AS test_name,p.name AS patient_name
      FROM lab_critical_alert a JOIN lab_order o ON o.tenant_id=a.tenant_id AND o.id=a.order_id
      JOIN lab_test_catalog c ON c.tenant_id=o.tenant_id AND c.code=o.test_code
      JOIN patient p ON p.tenant_id=o.tenant_id AND p.id=o.patient_id
      WHERE ($1::uuid IS NULL OR o.patient_id=$1) ORDER BY a.created_at DESC,a.id LIMIT 100`,[patientId ?? null])).rows);
  }
  async acknowledgeCriticalAlert(scope: Scope,alertId: string,key: string,requestId: string) {
    return this.mutate(scope,'LAB_CRITICAL_ACKNOWLEDGED',key,{alertId},requestId,async db => {
      const alert = (await db.query('SELECT * FROM lab_critical_alert WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,alertId])).rows[0] as { closed_at: Date | null } | undefined;
      if (!alert) throw new NotFoundException('Critical alert not found');
      if (alert.closed_at) throw new ConflictException('Critical alert is already acknowledged');
      const doctor = (await db.query(`SELECT s.reg_no FROM membership m JOIN staff_user s ON s.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor'`,
        [scope.tenant_id,scope.branch_id,scope.user_id])).rows[0] as { reg_no: string | null } | undefined;
      if (!doctor?.reg_no?.trim()) throw new ForbiddenException('Only a registered doctor may acknowledge a critical alert');
      return (await db.query(`UPDATE lab_critical_alert SET acknowledged_by_doctor_id=$2,acknowledged_at=now(),closed_at=now()
        WHERE tenant_id=$1 AND id=$3 RETURNING *`,[scope.tenant_id,scope.user_id,alertId])).rows[0];
    });
  }
  async pharmacyItems(scope: Scope) {
    return this.transaction(scope,async db => (await db.query(`SELECT id,sku,generic_name,brand_name,hsn_code,tax_rule_code,schedule_class,reorder_level
      FROM pharmacy_item WHERE active ORDER BY sku`)).rows);
  }
  async pharmacyBatches(scope: Scope,sku?: string) {
    return this.transaction(scope,async db => (await db.query(`SELECT b.id,b.batch_no,b.expiry_date,b.mrp_paise,b.purchase_paise,b.qty_on_hand,b.quarantined,i.sku,i.brand_name
      FROM pharmacy_batch b JOIN pharmacy_item i ON i.tenant_id=b.tenant_id AND i.id=b.item_id
      WHERE ($1::text IS NULL OR i.sku=$1) ORDER BY i.sku,b.expiry_date,b.id`,[sku ?? null])).rows);
  }
  async dispensePharmacy(scope: Scope,input: z.infer<typeof labOrderImport.pharmacyDispenseInput>,key: string,requestId: string) {
    return this.mutate(scope,'PHARMACY_DISPENSED',key,input,requestId,async db => {
      const visit = (await db.query('SELECT * FROM visit WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 AND patient_id=$4 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,input.visit_id,input.patient_id])).rows[0] as { id: string; teleconsult: boolean; doctor_id: string | null } | undefined;
      if (!visit) throw new NotFoundException('Visit not found for this patient');
      const dispense = (await db.query(`INSERT INTO dispense(id,tenant_id,branch_id,patient_id,visit_id,patient_address,dispensed_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,input.patient_id,input.visit_id,input.patient_address,scope.user_id])).rows[0] as { id: string };
      const today = (await db.query(`SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d`)).rows[0].d as string;
      const billing: { service_code: string; description: string; sac_hsn: string; quantity: number; unit_price_paise: number; tax_rate_bps: number; subtotal: number; tax: number; total: number }[] = [];
      const picks: { sku: string; batchId: string; quantity: number }[] = [];
      for (const line of input.items) {
        const item = (await db.query(`SELECT id,sku,brand_name,schedule_class,tax_rule_code FROM pharmacy_item
          WHERE tenant_id=$1 AND sku=$2 AND active`,[scope.tenant_id,line.sku])).rows[0] as { id: string; sku: string; brand_name: string; schedule_class: string; tax_rule_code: string } | undefined;
        if (!item) throw new UnprocessableEntityException(`Unknown pharmacy item: ${line.sku}`);
        const decision = scheduleDispenseGuard(item.schedule_class as 'OTC' | 'H' | 'H1' | 'X',visit.teleconsult);
        if (decision === 'TELECONSULT_SCHEDULE_X_BLOCKED') throw new UnprocessableEntityException('Schedule X drugs cannot be dispensed on teleconsult');
        if (decision === 'H1_REGISTER_REQUIRED') {
          const prescriber = (await db.query(`SELECT s.reg_no FROM visit v LEFT JOIN staff_user s ON s.id=v.doctor_id
            WHERE v.tenant_id=$1 AND v.id=$2`,[scope.tenant_id,input.visit_id])).rows[0] as { reg_no: string | null } | undefined;
          if (!prescriber?.reg_no?.trim()) throw new ForbiddenException('Schedule H1 requires a registered prescriber');
        }
        const batchRows = (await db.query(`SELECT id,expiry_date::text AS expiry_date,qty_on_hand,quarantined,mrp_paise
          FROM pharmacy_batch WHERE tenant_id=$1 AND branch_id=$2 AND item_id=$3 ORDER BY expiry_date,id FOR UPDATE`,
          [scope.tenant_id,scope.branch_id,item.id])).rows as { id: string; expiry_date: string; qty_on_hand: number; quarantined: boolean; mrp_paise: number }[];
        const batches: FefoBatch[] = batchRows.map(row => ({ id: row.id,expiryDate: row.expiry_date,qtyOnHand: row.qty_on_hand,quarantined: row.quarantined }));
        let selected: ReturnType<typeof fefoPickBatches>;
        try { selected = fefoPickBatches(batches,line.quantity,today); }
        catch (error: unknown) { throw new UnprocessableEntityException((error as Error).message); }
        const rule = (await db.query(`SELECT sac_hsn,rate_bps FROM tax_rule WHERE tenant_id=$1 AND code=$2
          AND effective_from<=$3 AND (effective_to IS NULL OR effective_to>=$3) ORDER BY effective_from DESC LIMIT 1`,
          [scope.tenant_id,item.tax_rule_code,today])).rows[0] as { sac_hsn: string; rate_bps: number } | undefined;
        if (!rule) throw new UnprocessableEntityException(`Missing approved tax configuration for ${line.sku}`);
        for (const pick of selected) {
          const batch = batchRows.find(row => row.id === pick.batchId);
          if (!batch) throw new UnprocessableEntityException('Selected batch is unavailable');
          await db.query(`INSERT INTO dispense_line(id,tenant_id,branch_id,dispense_id,item_id,batch_id,quantity,unit_price_paise)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
            [randomUUID(),scope.tenant_id,scope.branch_id,dispense.id,item.id,pick.batchId,pick.quantity,batch.mrp_paise]);
          picks.push({ sku: item.sku,batchId: pick.batchId,quantity: pick.quantity });
          const totals = lineTotals(pick.quantity,batch.mrp_paise,rule.rate_bps);
          billing.push({ service_code: item.tax_rule_code,description: item.brand_name,sac_hsn: rule.sac_hsn,
            quantity: pick.quantity,unit_price_paise: batch.mrp_paise,tax_rate_bps: rule.rate_bps,...totals });
        }
      }
      const subtotal = billing.reduce((sum,line) => sum + line.subtotal,0);
      const tax = billing.reduce((sum,line) => sum + line.tax,0);
      const invoiceRow = (await db.query(`SELECT * FROM invoice WHERE tenant_id=$1 AND branch_id=$2 AND visit_id=$3 AND invoice_type='PHARMACY' AND status='DRAFT'
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,[scope.tenant_id,scope.branch_id,input.visit_id])).rows[0] as { id: string; status: string } | undefined;
      const invoice = invoiceRow
        ? (await db.query(`UPDATE invoice SET subtotal_paise=subtotal_paise+$2,tax_paise=tax_paise+$3,total_paise=total_paise+$4,version=version+1,updated_at=now()
          WHERE tenant_id=$1 AND id=$5 RETURNING *`,[scope.tenant_id,subtotal,tax,subtotal + tax,invoiceRow.id])).rows[0]
        : (await db.query(`INSERT INTO invoice(id,tenant_id,branch_id,visit_id,patient_id,invoice_type,subtotal_paise,tax_paise,total_paise)
          VALUES($1,$2,$3,$4,$5,'PHARMACY',$6,$7,$8) RETURNING *`,
          [randomUUID(),scope.tenant_id,scope.branch_id,input.visit_id,input.patient_id,subtotal,tax,subtotal + tax])).rows[0] as { id: string };
      for (const line of billing) {
        await db.query(`INSERT INTO invoice_line(id,tenant_id,branch_id,invoice_id,service_code,description,sac_hsn,quantity,unit_price_paise,tax_rate_bps,line_subtotal_paise,line_tax_paise,line_total_paise)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [randomUUID(),scope.tenant_id,scope.branch_id,invoice.id,line.service_code,line.description,line.sac_hsn,line.quantity,
            line.unit_price_paise,line.tax_rate_bps,line.subtotal,line.tax,line.total]);
      }
      return { ...dispense, picks, invoice_id: invoice.id, invoice_type: 'PHARMACY' };
    });
  }
  async pharmacyReturns(scope: Scope) {
    this.assertRole(scope,['admin','pharmacist']);
    return this.transaction(scope,async db => (await db.query(`SELECT r.*,b.batch_no,i.sku,i.brand_name,p.name AS patient_name,p.uhid
      FROM return_quarantine r
      JOIN pharmacy_batch b ON b.tenant_id=r.tenant_id AND b.id=r.batch_id
      JOIN pharmacy_item i ON i.tenant_id=b.tenant_id AND i.id=b.item_id
      JOIN patient p ON p.tenant_id=r.tenant_id AND p.id=r.patient_id
      ORDER BY r.created_at DESC,r.id LIMIT 100`)).rows);
  }
  async createPharmacyReturn(scope: Scope,input: z.infer<typeof labOrderImport.pharmacyReturnInput>,key: string,requestId: string) {
    return this.mutate(scope,'PHARMACY_RETURN_CREATED',key,input,requestId,async db => {
      const patient = (await db.query('SELECT id FROM patient WHERE tenant_id=$1 AND id=$2',[scope.tenant_id,input.patient_id])).rows[0];
      if (!patient) throw new NotFoundException('Patient not found');
      const batch = (await db.query('SELECT id FROM pharmacy_batch WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',[scope.tenant_id,scope.branch_id,input.batch_id])).rows[0];
      if (!batch) throw new NotFoundException('Pharmacy batch not found at this branch');
      return (await db.query(`INSERT INTO return_quarantine(id,tenant_id,branch_id,batch_id,quantity,patient_id,returned_by,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,input.batch_id,input.quantity,input.patient_id,scope.user_id,input.reason])).rows[0];
    });
  }
  async inspectPharmacyReturn(scope: Scope,returnId: string,input: z.infer<typeof labOrderImport.pharmacyReturnInspectInput>,key: string,requestId: string) {
    return this.mutate(scope,'PHARMACY_RETURN_INSPECTED',key,{returnId,...input},requestId,async db => {
      const row = (await db.query('SELECT * FROM return_quarantine WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,returnId])).rows[0] as { id: string; status: string } | undefined;
      if (!row) throw new NotFoundException('Return quarantine record not found');
      if (row.status !== 'QUARANTINED') throw new ConflictException('Return has already been inspected');
      return (await db.query(`UPDATE return_quarantine SET status=$2,inspected_by=$3,inspected_at=now()
        WHERE tenant_id=$1 AND branch_id=$4 AND id=$5 RETURNING *`,
        [scope.tenant_id,input.decision,scope.user_id,scope.branch_id,returnId])).rows[0];
    });
  }
  async scheduleH1Register(scope: Scope) {
    this.assertRole(scope,['admin','pharmacist']);
    return this.transaction(scope,async db => (await db.query(`SELECT * FROM schedule_h1_register ORDER BY created_at DESC,id LIMIT 100`)).rows);
  }
  async tallyExport(scope: Scope,date: string) {
    this.assertRole(scope,['billing','admin']);
    return this.transaction(scope,async db => {
      const sales = (await db.query(`SELECT l.tax_rate_bps,l.line_subtotal_paise,l.line_tax_paise
        FROM invoice i JOIN invoice_line l ON l.invoice_id=i.id
        WHERE i.status NOT IN ('DRAFT','PROVISIONAL','VOIDED') AND i.invoice_type='OPD'
          AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date=$1`,[date])).rows.map(r => ({ rateBps: r.tax_rate_bps, subtotalPaise: r.line_subtotal_paise, taxPaise: r.line_tax_paise }));
      const payments = (await db.query(`SELECT p.method,COALESCE(SUM(p.amount_paise),0)::int AS total FROM payment p
        JOIN invoice i ON i.id=p.invoice_id
        WHERE p.status='CAPTURED' AND (p.captured_at AT TIME ZONE 'Asia/Kolkata')::date=$1
          AND i.invoice_type='OPD' AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date=$1 GROUP BY p.method`,[date])).rows.map(r => ({ method: r.method, totalPaise: r.total }));
      const receipts = (await db.query(`SELECT i.invoice_no,p.method,COALESCE(SUM(p.amount_paise),0)::int AS total FROM payment p
        JOIN invoice i ON i.id=p.invoice_id
        WHERE p.status='CAPTURED' AND (p.captured_at AT TIME ZONE 'Asia/Kolkata')::date=$1
          AND p.method<>'TPA_CREDIT' AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date<$1
          AND i.status NOT IN ('DRAFT','PROVISIONAL','VOIDED') GROUP BY i.invoice_no,p.method`,[date])).rows.map(r => ({ invoiceNo: r.invoice_no, method: r.method, totalPaise: r.total }));
      const ipdRows=(await db.query(`SELECT i.id,i.invoice_no,i.patient_id,i.total_paise,p.name AS patient_name
        FROM invoice i JOIN patient p ON p.tenant_id=i.tenant_id AND p.id=i.patient_id
        WHERE i.tenant_id=$1 AND i.branch_id=$2 AND i.invoice_type='IPD'
          AND i.status NOT IN ('DRAFT','PROVISIONAL','VOIDED')
          AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date=$3 ORDER BY i.invoice_no`,[scope.tenant_id,scope.branch_id,date])).rows;
      const ipdSales=[];
      for (const invoice of ipdRows) {
        const lines=(await db.query(`SELECT tax_rate_bps,line_subtotal_paise,line_tax_paise FROM invoice_line WHERE tenant_id=$1 AND branch_id=$2 AND invoice_id=$3`,[scope.tenant_id,scope.branch_id,invoice.id])).rows.map(r=>({rateBps:Number(r.tax_rate_bps),subtotalPaise:Number(r.line_subtotal_paise),taxPaise:Number(r.line_tax_paise)}));
        const payments=(await db.query(`SELECT p.method,COALESCE(SUM(a.amount_paise),0)::int AS total FROM payment_allocation a JOIN payment p ON p.tenant_id=a.tenant_id AND p.id=a.payment_id
          WHERE a.tenant_id=$1 AND a.branch_id=$2 AND a.invoice_id=$3 AND p.status='CAPTURED' AND p.method NOT IN ('ADVANCE','TPA_CREDIT')
            AND (p.captured_at AT TIME ZONE 'Asia/Kolkata')::date=$4 GROUP BY p.method`,[scope.tenant_id,scope.branch_id,invoice.id,date])).rows.map(r=>({method:r.method,totalPaise:Number(r.total)}));
        const advanceApplied=Number((await db.query(`SELECT COALESCE(SUM(applied_paise),0)::int AS total FROM ipd_advance WHERE tenant_id=$1 AND branch_id=$2 AND applied_invoice_id=$3`,[scope.tenant_id,scope.branch_id,invoice.id])).rows[0].total);
        const claim=(await db.query(`SELECT claimed_paise,approved_paise,disallowed_paise FROM tpa_claim_ledger WHERE tenant_id=$1 AND branch_id=$2 AND invoice_id=$3 AND status<>'REJECTED' ORDER BY created_at DESC LIMIT 1`,[scope.tenant_id,scope.branch_id,invoice.id])).rows[0];
        const invoiceTotal=Number(invoice.total_paise); const paymentTotal=payments.reduce((sum,p)=>sum+p.totalPaise,0);
        const candidateReceivable=claim?Number(claim.approved_paise)>0?Number(claim.approved_paise)+Number(claim.disallowed_paise):Number(claim.claimed_paise):0;
        const tpaReceivablePaise=Math.max(0,Math.min(candidateReceivable,invoiceTotal-advanceApplied-paymentTotal));
        ipdSales.push({invoiceNo:invoice.invoice_no,partyLedgerName:'TPA Receivable',date, tpaReceivablePaise,
          advanceAppliedPaise:advanceApplied,payments,patientSelfPayPaise:invoiceTotal-tpaReceivablePaise-advanceApplied-paymentTotal,lines});
      }
      const tpaSettlements=(await db.query(`SELECT i.invoice_no,c.insurer_name,c.net_settled_paise,c.tds_194j_paise,c.disallowed_paise,c.utr_no
        FROM tpa_claim_ledger c JOIN invoice i ON i.tenant_id=c.tenant_id AND i.id=c.invoice_id
        WHERE c.tenant_id=$1 AND c.branch_id=$2 AND c.status='SETTLED'
          AND (c.updated_at AT TIME ZONE 'Asia/Kolkata')::date=$3 ORDER BY c.updated_at,c.id`,[scope.tenant_id,scope.branch_id,date])).rows.map(r=>({invoiceNo:r.invoice_no,partyLedgerName:r.insurer_name,netSettledPaise:Number(r.net_settled_paise),tds194jPaise:Number(r.tds_194j_paise),disallowedPaise:Number(r.disallowed_paise),utrNo:r.utr_no??undefined}));
      const advances=(await db.query(`SELECT a.id,a.method,a.amount_paise,p.name AS patient_name
        FROM ipd_advance a JOIN patient p ON p.tenant_id=a.tenant_id AND p.id=a.patient_id
        WHERE a.tenant_id=$1 AND a.branch_id=$2 AND (a.created_at AT TIME ZONE 'Asia/Kolkata')::date=$3 ORDER BY a.created_at,a.id`,[scope.tenant_id,scope.branch_id,date])).rows.map(r=>({advanceId:r.id,patientName:r.patient_name,method:r.method,amountPaise:Number(r.amount_paise),date}));
      const tdsJournals=(await db.query(`SELECT p.base_fee_paise,p.tds_rate_bps,p.tds_paise,i.invoice_no,u.display_name AS doctor_name
        FROM doctor_payout p JOIN staff_user u ON u.id=p.doctor_id LEFT JOIN invoice i ON i.tenant_id=p.tenant_id AND i.id=p.invoice_id
        WHERE p.tenant_id=$1 AND p.branch_id=$2 AND (p.created_at AT TIME ZONE 'Asia/Kolkata')::date=$3 ORDER BY p.created_at,p.id`,[scope.tenant_id,scope.branch_id,date])).rows.map(r=>({doctorName:r.doctor_name,baseFeePaise:Number(r.base_fee_paise),tdsRateBps:Number(r.tds_rate_bps),tdsPaise:Number(r.tds_paise),invoiceNo:r.invoice_no??undefined,date}));
      const branch = (await db.query('SELECT code FROM branch WHERE id=$1',[scope.branch_id])).rows[0];
      return buildTallyXml({ branchCode: branch.code, date, sales, payments, receipts, ipdSales, tpaSettlements, advances, tdsJournals });
    });
  }
  private adminDb(): Pool {
    if (!this.adminPool) throw new ServiceUnavailableException('Administrative database connection unavailable');
    return this.adminPool;
  }
  private async patientTransaction<T>(scope: PatientScope, fn: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.branch_id',$2,true),set_config('app.patient_id',$3,true),set_config('app.patient_token_hash',$4,true)",
        [scope.tenant_id,scope.branch_id,scope.active_patient_id ?? scope.patient_id,scope.token_hash]);
      const session = await db.query(`SELECT 1 FROM patient_session
        WHERE token_hash=$1 AND tenant_id=$2 AND branch_id=$3 AND patient_id=$4 AND active_patient_id=$5 AND expires_at>now()`,
        [scope.token_hash,scope.tenant_id,scope.branch_id,scope.patient_id,scope.active_patient_id ?? scope.patient_id]);
      if (!session.rowCount) throw new UnauthorizedException();
      const result = await fn(db); await db.query('COMMIT'); return result;
    } catch (e) {
      await db.query('ROLLBACK');
      if ((e as {code?: string}).code === '23505') throw new ConflictException('Conflicting patient portal state');
      throw e;
    } finally { db.release(); }
  }
  private sandboxEnabled(): boolean {
    return process.env.NODE_ENV === 'test' || process.env.ALLOW_SANDBOX_ADAPTERS === 'true';
  }
  async requestPatientOtp(input: PatientOtpRequest) {
    if (!this.sandboxEnabled()) throw new ServiceUnavailableException('Patient OTP delivery is sandbox-only');
    const pool = this.adminDb();
    const patient = (await pool.query('SELECT id,tenant_id,phone,phone_hmac,pii_key_version FROM patient WHERE uhid=$1',[input.uhid])).rows[0] as
      { id: string; tenant_id: string; phone: string | null; phone_hmac: string | null; pii_key_version: number | null } | undefined;
    if (!patient) throw new UnauthorizedException('Unknown patient challenge');
    let phoneMatches = false;
    if (patient.phone_hmac) {
      const keyRow = (await pool.query('SELECT encrypted_dek FROM tenant_key WHERE tenant_id=$1 AND key_version=$2 LIMIT 1',
        [patient.tenant_id,patient.pii_key_version ?? 1])).rows[0] as { encrypted_dek: string } | undefined;
      if (!keyRow) throw new ServiceUnavailableException('Tenant DEK is unavailable');
      const dek = unwrapTenantDek(patient.tenant_id,keyRow.encrypted_dek);
      const expected = Buffer.from(hmacBlindIndex(dek,patient.tenant_id,'phone',input.phone),'hex');
      const stored = Buffer.from(patient.phone_hmac,'hex');
      phoneMatches = expected.length === stored.length && timingSafeEqual(expected,stored);
    } else if (patient.phone) {
      phoneMatches = patient.phone === input.phone;
    }
    if (!phoneMatches) throw new UnauthorizedException('Unknown patient challenge');
    const id = randomUUID(); const otp = String(randomInt(100000,1000000));
    const row = (await pool.query(`INSERT INTO patient_otp_challenge(id,tenant_id,patient_id,phone,code_hash,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes') RETURNING id,expires_at`,
      [id,patient.tenant_id,patient.id,input.phone,digest(`${id}:${otp}`)])).rows[0];
    return process.env.NODE_ENV === 'test' ? { ...row, dev_otp: otp } : { ...row };
  }
  async patientOtpPhone(challengeId: string) {
    const row = (await this.adminDb().query('SELECT phone FROM patient_otp_challenge WHERE id=$1',[challengeId])).rows[0];
    return typeof row?.phone === 'string' ? row.phone : null;
  }
  async verifyPatientOtp(input: PatientOtpVerify) {
    const pool = this.adminDb();
    const challenge = (await pool.query(`SELECT * FROM patient_otp_challenge
      WHERE id=$1 AND consumed_at IS NULL AND expires_at>now() AND attempts<5`,[input.challenge_id])).rows[0];
    if (!challenge || digest(`${challenge.id}:${input.otp}`) !== challenge.code_hash) {
      if (challenge) await pool.query('UPDATE patient_otp_challenge SET attempts=attempts+1 WHERE id=$1',[challenge.id]);
      throw new UnauthorizedException('Invalid patient OTP');
    }
    const consumed = (await pool.query('UPDATE patient_otp_challenge SET consumed_at=now() WHERE id=$1 AND consumed_at IS NULL RETURNING *',[challenge.id])).rows[0];
    if (!consumed) throw new UnauthorizedException('Invalid patient OTP');
    const branch = (await pool.query('SELECT branch_id FROM visit WHERE tenant_id=$1 AND patient_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',[consumed.tenant_id,consumed.patient_id])).rows[0]
      ?? (await pool.query('SELECT id AS branch_id FROM branch WHERE tenant_id=$1 ORDER BY code LIMIT 1',[consumed.tenant_id])).rows[0];
    if (!branch) throw new ServiceUnavailableException('Patient has no accessible branch');
    const token = randomBytes(32).toString('base64url');
    await pool.query('INSERT INTO patient_session(token_hash,tenant_id,branch_id,patient_id,active_patient_id,expires_at) VALUES($1,$2,$3,$4,$4,now()+interval \'8 hours\')',
      [digest(token),consumed.tenant_id,branch.branch_id,consumed.patient_id]);
    const scope: PatientScope = { tenant_id: consumed.tenant_id, branch_id: branch.branch_id, patient_id: consumed.patient_id, active_patient_id: consumed.patient_id, token_hash: digest(token) };
    return { token, expiresIn: 28800, patients: await this.patientProfiles(scope) };
  }
  async authenticatePatient(header: string | undefined): Promise<PatientScope> {
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new UnauthorizedException();
    const row = (await this.adminDb().query(`SELECT tenant_id,branch_id,patient_id,active_patient_id,token_hash FROM patient_session
      WHERE token_hash=$1 AND expires_at>now()`,[digest(header.slice(7))])).rows[0];
    if (!row) throw new UnauthorizedException();
    return row;
  }
  async logoutPatient(scope: PatientScope) {
    await this.adminDb().query('DELETE FROM patient_session WHERE token_hash=$1',[scope.token_hash]);
    return { loggedOut: true };
  }
  async patientProfiles(scope: PatientScope) {
    return this.patientTransaction(scope,async db => (await db.query(`SELECT p.id,p.uhid,p.name,p.dob,p.gender,
      CASE WHEN p.id=$2 THEN 'self' ELSE 'dependent' END AS relationship,
      EXISTS(SELECT 1 FROM patient_guardian_link g WHERE g.tenant_id=p.tenant_id AND g.guardian_patient_id=$2
        AND g.dependent_patient_id=p.id AND g.active AND g.vpc_verified) AS guardian_verified
      FROM patient p WHERE p.tenant_id=$1 AND (p.id=$2 OR EXISTS(SELECT 1 FROM patient_guardian_link g
        WHERE g.tenant_id=p.tenant_id AND g.guardian_patient_id=$2 AND g.dependent_patient_id=p.id
        AND g.active AND g.vpc_verified))
      ORDER BY (p.id<>$2),p.name`,[scope.tenant_id,scope.patient_id])).rows);
  }
  async switchPatientContext(scope: PatientScope,patientId: string) {
    const patients = await this.patientProfiles(scope);
    if (!patients.some((p: { id: string }) => p.id === patientId)) throw new ForbiddenException('Patient is outside the verified portal scope');
    await this.adminDb().query('UPDATE patient_session SET active_patient_id=$1 WHERE token_hash=$2 AND tenant_id=$3',
      [patientId,scope.token_hash,scope.tenant_id]);
    return { patient_id: patientId, active_patient_id: patientId, patients };
  }
  async recordGuardianLink(scope: Scope,input: GuardianLinkInput,key: string,requestId: string) {
    return this.mutate(scope,'PATIENT_GUARDIAN_LINKED',key,input,requestId,async db => {
      if (!(await db.query('SELECT 1 FROM patient WHERE id=$1',[input.dependent_patient_id])).rowCount) throw new NotFoundException();
      return (await db.query(`INSERT INTO patient_guardian_link(id,tenant_id,guardian_patient_id,dependent_patient_id,relation,vpc_verified,vpc_verified_at)
        VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $6 THEN now() ELSE NULL END) RETURNING *`,
        [randomUUID(),scope.tenant_id,input.guardian_patient_id,input.dependent_patient_id,input.relation,input.vpc_verified])).rows[0];
    });
  }
  async recordConsent(scope: Scope,input: ConsentInput,key: string,requestId: string) {
    return this.mutate(scope,'CONSENT_RECORDED',key,input,requestId,async db => {
      if (!(await db.query('SELECT 1 FROM patient WHERE id=$1',[input.patient_id])).rowCount) throw new NotFoundException();
      return (await db.query(`INSERT INTO consent_event(id,tenant_id,branch_id,patient_id,purpose,channel,language,active,consent_artefact_id,withdrawn_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $8 THEN NULL ELSE now() END) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,input.patient_id,input.purpose,input.channel,input.language,input.active,input.consent_artefact_id ?? null])).rows[0];
    });
  }
  async verifyAbha(scope: PatientScope,abhaNumber: string) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => {
      const verified = (await db.query(`INSERT INTO abha_verification
        (id,tenant_id,patient_id,abha_number,verification_source) VALUES($1,$2,$3,$4,'ABHA_SCAN_SHARE_SANDBOX')
        ON CONFLICT(tenant_id,patient_id,abha_number) DO UPDATE SET verified_at=now(),verification_source=EXCLUDED.verification_source
        RETURNING id,patient_id,abha_number,verified_at,verification_source`,
        [randomUUID(),scope.tenant_id,patientId,abhaNumber])).rows[0];
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const abhaCipher = encryptPhi(dek,scope.tenant_id,abhaNumber,phiAad(scope.tenant_id,'patient',patientId,'abha',keyVersion),keyVersion);
      const abhaHmac = hmacBlindIndex(dek,scope.tenant_id,'abha',abhaNumber);
      await db.query('UPDATE patient SET abha=NULL,abha_verified=true,abha_cipher=$2,abha_hmac=$3,pii_key_version=$4 WHERE tenant_id=$1 AND id=$5',
        [scope.tenant_id,abhaCipher,abhaHmac,keyVersion,patientId]);
      return { ...verified, patient_id: patientId };
    });
  }
  async enqueueWhatsapp(scope: Scope,input: WhatsappEnqueueInput,key: string,requestId: string) {
    return this.mutate(scope,'WHATSAPP_ENQUEUED',key,input,requestId,async db => {
      if (!(await db.query('SELECT 1 FROM patient WHERE id=$1',[input.patient_id])).rowCount) throw new NotFoundException();
      return (await db.query(`INSERT INTO outbox_event(id,tenant_id,branch_id,patient_id,event_type,purpose,template,language,payload)
        VALUES($1,$2,$3,$4,'WHATSAPP_UTILITY',$5,$6,$7,$8) RETURNING id,status,created_at`,
        [randomUUID(),scope.tenant_id,scope.branch_id,input.patient_id,input.purpose,input.template,input.language,JSON.stringify(input.payload)])).rows[0];
    });
  }
  async buildAbdmBundle(scope: PatientScope,input: AbdmBundleRequest) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => {
      const row = (await db.query(`SELECT v.id,v.branch_id,v.token_no,v.state,p.name AS patient_name,p.uhid AS patient_uhid,
        p.dob,p.gender,p.abha,p.abha_cipher,p.pii_key_version,u.id AS practitioner_id,u.display_name AS practitioner_name,u.reg_no,
        t.code AS tenant_code,t.name AS tenant_name,b.name AS branch_name
        FROM visit v JOIN patient p ON p.id=v.patient_id JOIN tenant t ON t.id=v.tenant_id
        JOIN branch b ON b.id=v.branch_id LEFT JOIN staff_user u ON u.id=v.doctor_id
        WHERE v.id=$1 AND v.tenant_id=$2 AND p.id=$3`,[input.visit_id,scope.tenant_id,patientId])).rows[0];
      if (!row) throw new NotFoundException();
      const consent = (await db.query(`SELECT language,consent_artefact_id FROM consent_event WHERE tenant_id=$1 AND branch_id=$2 AND patient_id=$3
        AND purpose='ABDM_M2' AND consent_artefact_id=$4 AND active AND withdrawn_at IS NULL AND (expires_at IS NULL OR expires_at>now())`,
        [scope.tenant_id,scope.branch_id,patientId,input.consent_artefact_id])).rows[0];
      if (!consent) throw new ForbiddenException('Valid ABDM M2 consent artefact required');
      const signed = (await db.query(`SELECT v.id AS version_id,v.content
        FROM clinical_document d JOIN clinical_document_version v ON v.document_id=d.id AND v.tenant_id=d.tenant_id
        WHERE d.tenant_id=$1 AND d.visit_id=$2 AND v.signed=true ORDER BY v.version DESC LIMIT 1`,
        [scope.tenant_id,input.visit_id])).rows[0];
      const signedContent = signed ? await this.openStoredPhi<{ medications?: unknown }>(db,scope.tenant_id,'clinical_document_version',signed.version_id,'content',signed.content) : null;
      const medications = Array.isArray(signedContent?.medications)
        ? (signedContent.medications as unknown[]).filter((item): item is AbdmMedication => Boolean(item && typeof item === 'object' && typeof (item as { display_name?: unknown }).display_name === 'string'))
        : undefined;
      const contextId = `ctx-${row.id}`;
      const wantsEncryption = Boolean(input.requesterPublicKey && input.requesterNonce);
      const keyRow = wantsEncryption
        ? (await db.query(`SELECT key_version,fidelius_private_key_encrypted,fidelius_public_key,fidelius_nonce FROM tenant_key
          WHERE tenant_id=$1 AND active=true ORDER BY key_version DESC LIMIT 1`,[scope.tenant_id])).rows[0] as {
            key_version: number; fidelius_private_key_encrypted: string | null; fidelius_public_key: string; fidelius_nonce: string;
          } | undefined
        : undefined;
      if (wantsEncryption && (!keyRow || !keyRow.fidelius_private_key_encrypted)) {
        throw new ServiceUnavailableException('Tenant Fidelius key material is unavailable');
      }
      const senderPrivateKey = keyRow?.fidelius_private_key_encrypted
        ? await this.decryptStoredText(db,scope.tenant_id,'tenant_key',String(keyRow.key_version),'fidelius_private_key',keyRow.fidelius_private_key_encrypted) ?? undefined
        : undefined;
      const abhaNumber = typeof row.abha_cipher === 'string'
        ? await this.decryptStoredText(db,scope.tenant_id,'patient',patientId,'abha',row.abha_cipher)
        : row.abha ? String(row.abha) : null;
      const gender = ['male','female','other','unknown'].includes(String(row.gender))
        ? row.gender as 'male' | 'female' | 'other' | 'unknown' : 'unknown';
      const dob = row.dob ? (row.dob instanceof Date ? row.dob.toISOString().slice(0,10) : String(row.dob)) : null;
      const result = buildAbdmBundle({ tenantCode: String(row.tenant_code), patientId, visitId: String(row.id),
        careContextId: contextId, consentArtefactId: consent.consent_artefact_id,
        language: consent.language as 'en' | 'hi' | 'mr', assessment: `Synthetic OPD visit ${row.state}`,
        medications,
        patientName: String(row.patient_name), patientUhId: String(row.patient_uhid), patientDob: dob, patientGender: gender,
        abhaNumber, practitionerId: row.practitioner_id ? String(row.practitioner_id) : String(row.id),
        practitionerName: row.practitioner_name ? String(row.practitioner_name) : 'Synthetic practitioner',
        regNo: row.reg_no ? String(row.reg_no) : null,
        organizationName: `${String(row.tenant_name)} ${String(row.branch_name)}`.trim(), tokenNo: Number(row.token_no),
        requesterPublicKey: input.requesterPublicKey, requesterNonce: input.requesterNonce,
        senderPrivateKey, senderPublicKey: keyRow?.fidelius_public_key, senderNonce: keyRow?.fidelius_nonce });
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      await db.query(`INSERT INTO abdm_care_context(id,tenant_id,branch_id,patient_id,visit_id,context_id,display_text,payload_encrypted)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(tenant_id,context_id) DO UPDATE SET payload_encrypted=EXCLUDED.payload_encrypted`,
        [randomUUID(),scope.tenant_id,row.branch_id,patientId,row.id,contextId,`OPD token ${row.token_no}`,
          sealPhi(dek,scope.tenant_id,{ bundle: result.bundle, careContext: result.careContext },phiAad(scope.tenant_id,'abdm_care_context',contextId,'payload_encrypted',keyVersion),keyVersion)]);
      return result;
    });
  }
  async ipdWards(scope: Scope) {
    return this.transaction(scope,async db => (await db.query(`SELECT w.*,
      COUNT(b.id)::int AS total_beds,
      COUNT(b.id) FILTER (WHERE b.status='AVAILABLE')::int AS available_beds,
      COUNT(b.id) FILTER (WHERE b.status='OCCUPIED')::int AS occupied_beds,
      COUNT(b.id) FILTER (WHERE b.status='CLEANING')::int AS cleaning_beds
      FROM ward w LEFT JOIN bed b ON b.tenant_id=w.tenant_id AND b.branch_id=w.branch_id AND b.ward_id=w.id
      WHERE w.active GROUP BY w.id ORDER BY w.code`)).rows);
  }
  async ipdBeds(scope: Scope) {
    return this.transaction(scope,async db => (await db.query(`SELECT b.*,w.code AS ward_code,w.name AS ward_name,w.ward_type,w.daily_tariff_paise,
      a.id AS admission_id,a.status AS admission_status,p.name AS patient_name,p.uhid
      FROM bed b JOIN ward w ON w.tenant_id=b.tenant_id AND w.branch_id=b.branch_id AND w.id=b.ward_id
      LEFT JOIN admission a ON a.tenant_id=b.tenant_id AND a.branch_id=b.branch_id AND a.current_bed_id=b.id AND a.status IN ('ADMITTED','CLINICALLY_DISCHARGED')
      LEFT JOIN patient p ON p.tenant_id=a.tenant_id AND p.id=a.patient_id
      ORDER BY w.code,b.bed_code`)).rows);
  }
  async ipdAdmissions(scope: Scope) {
    return this.transaction(scope,async db => {
      const rows = (await db.query(`SELECT a.*,p.name AS patient_name,p.uhid,d.display_name AS doctor_name,
        b.bed_code,b.status AS bed_status,w.code AS ward_code,w.name AS ward_name,w.ward_type,w.daily_tariff_paise
        FROM admission a JOIN patient p ON p.tenant_id=a.tenant_id AND p.id=a.patient_id
        JOIN staff_user d ON d.id=a.doctor_id
        JOIN bed b ON b.tenant_id=a.tenant_id AND b.branch_id=a.branch_id AND b.id=a.current_bed_id
        JOIN ward w ON w.tenant_id=b.tenant_id AND w.branch_id=b.branch_id AND w.id=b.ward_id
        ORDER BY a.admitted_at DESC,a.id LIMIT 100`)).rows;
      const out = [];
      for (const row of rows) {
        const stays = (await db.query(`SELECT s.*,b.bed_code,w.code AS ward_code,w.name AS ward_name
          FROM admission_bed_stay s JOIN bed b ON b.tenant_id=s.tenant_id AND b.id=s.bed_id
          JOIN ward w ON w.tenant_id=s.tenant_id AND w.id=s.ward_id
          WHERE s.admission_id=$1 ORDER BY s.started_at,s.id`,[row.id])).rows;
        const summary = row.discharge_summary
          ? await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'admission',row.id,'discharge_summary',row.discharge_summary)
          : null;
        out.push({ ...row, discharge_summary: summary, bed_stays: stays });
      }
      return out;
    });
  }
  async ipdIndents(scope: Scope, admissionId: string) {
    return this.transaction(scope, async db => (await db.query(`SELECT w.*,i.sku,i.generic_name,
      COALESCE(jsonb_agg(jsonb_build_object('id',l.id,'batch_id',l.batch_id,'quantity',l.quantity,
        'returned_qty',l.returned_qty,'unit_price_paise',l.unit_price_paise) ORDER BY l.created_at,l.id)
        FILTER(WHERE l.id IS NOT NULL),'[]') AS lines
      FROM ward_indent w JOIN pharmacy_item i ON i.tenant_id=w.tenant_id AND i.id=w.item_id
      LEFT JOIN ward_indent_line l ON l.tenant_id=w.tenant_id AND l.branch_id=w.branch_id AND l.indent_id=w.id
      WHERE w.tenant_id=$1 AND w.branch_id=$2 AND w.admission_id=$3
      GROUP BY w.id,i.sku,i.generic_name ORDER BY w.created_at DESC,w.id`, [scope.tenant_id,scope.branch_id,admissionId])).rows);
  }
  async issueWardIndent(scope: Scope, admissionId: string, input: z.infer<typeof wardIndentInput>, key: string, requestId: string) {
    return this.mutate(scope,'IPD_WARD_INDENT_ISSUED',key,{admissionId,...input},requestId,async db => {
      const admission=(await db.query(`SELECT id,patient_id,status FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE`,[scope.tenant_id,scope.branch_id,admissionId])).rows[0];
      if (!admission || !['ADMITTED','CLINICALLY_DISCHARGED','TPA_PENDING'].includes(admission.status)) throw new NotFoundException('Active admission not found');
      const item=(await db.query(`SELECT id,sku,schedule_class FROM pharmacy_item WHERE tenant_id=$1 AND active AND (($2::uuid IS NOT NULL AND id=$2) OR ($3::text IS NOT NULL AND sku=$3))`,[scope.tenant_id,input.item_id??null,input.sku??null])).rows[0];
      if (!item) throw new NotFoundException('Active pharmacy item not found');
      if (['H','H1','X'].includes(item.schedule_class)) {
        const prescriber=(await db.query(`SELECT u.reg_no FROM membership m JOIN staff_user u ON u.id=m.user_id
          WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,[scope.tenant_id,scope.branch_id,scope.user_id])).rows[0];
        if (!prescriber?.reg_no?.trim()) throw new ForbiddenException('Schedule H/H1/X ward stock requires a registered prescriber');
      }
      const indentId=randomUUID();
      await db.query(`INSERT INTO ward_indent(id,tenant_id,branch_id,admission_id,patient_id,item_id,quantity,requested_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[indentId,scope.tenant_id,scope.branch_id,admissionId,admission.patient_id,item.id,input.quantity,scope.user_id]);
      const batches=(await db.query(`SELECT id,expiry_date,qty_on_hand,mrp_paise FROM pharmacy_batch
        WHERE tenant_id=$1 AND branch_id=$2 AND item_id=$3 AND expiry_date>(now() AT TIME ZONE 'Asia/Kolkata')::date
          AND qty_on_hand>0 AND NOT quarantined ORDER BY expiry_date,id FOR UPDATE`,[scope.tenant_id,scope.branch_id,item.id])).rows as {id:string;expiry_date:string;qty_on_hand:number;mrp_paise:number}[];
      let remaining=input.quantity;
      for (const batch of batches) {
        if (remaining===0) break;
        const quantity=Math.min(remaining,Number(batch.qty_on_hand));
        await db.query(`INSERT INTO ward_indent_line(id,tenant_id,branch_id,indent_id,item_id,batch_id,quantity,unit_price_paise)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[randomUUID(),scope.tenant_id,scope.branch_id,indentId,item.id,batch.id,quantity,batch.mrp_paise]);
        remaining-=quantity;
      }
      if (remaining>0) throw new UnprocessableEntityException('Insufficient unexpired, non-quarantined ward stock');
      return (await db.query(`UPDATE ward_indent SET status='ISSUED',issued_by=$2,updated_at=now() WHERE tenant_id=$1 AND id=$3 RETURNING *`,[scope.tenant_id,scope.user_id,indentId])).rows[0];
    });
  }
  async returnWardIndentLine(scope: Scope, lineId: string, input: z.infer<typeof wardIndentReturnInput>, key: string, requestId: string) {
    return this.mutate(scope,'IPD_WARD_INDENT_RETURNED',key,{lineId,...input},requestId,async db => {
      const line=(await db.query(`SELECT l.*,w.status AS indent_status FROM ward_indent_line l JOIN ward_indent w
        ON w.tenant_id=l.tenant_id AND w.branch_id=l.branch_id AND w.id=l.indent_id
        WHERE l.tenant_id=$1 AND l.branch_id=$2 AND l.id=$3 FOR UPDATE OF l,w`,[scope.tenant_id,scope.branch_id,lineId])).rows[0];
      if (!line) throw new NotFoundException('Ward indent line not found');
      if (!['ISSUED','RETURNED'].includes(line.indent_status)) throw new ConflictException('Only an open ward indent can accept returns');
      if (Number(line.returned_qty)+input.returned_qty>Number(line.quantity)) throw new UnprocessableEntityException('Return exceeds the issued quantity');
      const updated=(await db.query(`UPDATE ward_indent_line SET returned_qty=returned_qty+$1 WHERE tenant_id=$2 AND branch_id=$3 AND id=$4 RETURNING *`,[input.returned_qty,scope.tenant_id,scope.branch_id,lineId])).rows[0];
      await db.query(`INSERT INTO ward_indent_return_event(id,tenant_id,branch_id,indent_line_id,returned_qty,reason,actor_id,request_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[randomUUID(),scope.tenant_id,scope.branch_id,lineId,input.returned_qty,input.reason??null,scope.user_id,requestId]);
      await db.query(`UPDATE ward_indent SET returned_qty=(SELECT COALESCE(SUM(returned_qty),0) FROM ward_indent_line WHERE tenant_id=$1 AND branch_id=$2 AND indent_id=$3),status='RETURNED',updated_at=now()
        WHERE tenant_id=$1 AND branch_id=$2 AND id=$3`,[scope.tenant_id,scope.branch_id,line.indent_id]);
      return { ...updated, indent_id: line.indent_id };
    });
  }
  async clearWardIndent(scope: Scope, indentId: string, key: string, requestId: string) {
    return this.mutate(scope,'IPD_WARD_INDENT_CLEARED',key,{indentId},requestId,async db => {
      const indent=(await db.query(`SELECT * FROM ward_indent WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE`,[scope.tenant_id,scope.branch_id,indentId])).rows[0];
      if (!indent) throw new NotFoundException('Ward indent not found');
      if (!['ISSUED','RETURNED'].includes(indent.status)) throw new ConflictException('Only an issued ward indent can be cleared');
      return (await db.query(`UPDATE ward_indent SET status='CLEARED',cleared_by=$1,updated_at=now() WHERE tenant_id=$2 AND branch_id=$3 AND id=$4 RETURNING *`,[scope.user_id,scope.tenant_id,scope.branch_id,indentId])).rows[0];
    });
  }
  async admitPatient(scope: Scope,input: z.infer<typeof admitInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_ADMITTED',key,input,requestId,async db => {
      const patient = (await db.query('SELECT id FROM patient WHERE tenant_id=$1 AND id=$2',[scope.tenant_id,input.patient_id])).rows[0];
      if (!patient) throw new NotFoundException('Patient not found');
      const doctor = (await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,
        [scope.tenant_id,scope.branch_id,input.doctor_id])).rows[0];
      if (!doctor) throw new NotFoundException('Doctor not available at this branch');
      if (input.visit_id) {
        const visit = (await db.query('SELECT id FROM visit WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 AND patient_id=$4',
          [scope.tenant_id,scope.branch_id,input.visit_id,input.patient_id])).rows[0];
        if (!visit) throw new NotFoundException('Visit not found for this patient');
      }
      const bed = (await db.query(`SELECT b.*,w.ward_type,w.daily_tariff_paise FROM bed b
        JOIN ward w ON w.tenant_id=b.tenant_id AND w.branch_id=b.branch_id AND w.id=b.ward_id
        WHERE b.tenant_id=$1 AND b.branch_id=$2 AND b.id=$3 FOR UPDATE OF b`,
        [scope.tenant_id,scope.branch_id,input.bed_id])).rows[0] as { id: string; ward_id: string; status: string; ward_type: string; daily_tariff_paise: number } | undefined;
      if (!bed) throw new NotFoundException('Bed not found');
      if (bed.status !== 'AVAILABLE') throw new ConflictException('Selected bed is not available');
      const nowRow = (await db.query('SELECT now() AS moment')).rows[0] as { moment: Date };
      const admittedAt = nowRow.moment.toISOString();
      await db.query("UPDATE bed SET status='OCCUPIED',version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",[scope.tenant_id,bed.id]);
      const admissionId = randomUUID();
      const admission = (await db.query(`INSERT INTO admission(id,tenant_id,branch_id,patient_id,doctor_id,visit_id,current_bed_id,admission_reason,is_mlc,admitted_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [admissionId,scope.tenant_id,scope.branch_id,input.patient_id,input.doctor_id,input.visit_id ?? null,bed.id,input.admission_reason,input.is_mlc,admittedAt])).rows[0];
      const stay = (await db.query(`INSERT INTO admission_bed_stay(id,tenant_id,branch_id,admission_id,bed_id,ward_id,ward_type,daily_tariff_paise,started_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,admissionId,bed.id,bed.ward_id,bed.ward_type,bed.daily_tariff_paise,admittedAt])).rows[0];
      return { ...admission, bed_stay: stay };
    });
  }
  async transferBed(scope: Scope,admissionId: string,input: z.infer<typeof transferBedInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_BED_TRANSFERRED',key,{admissionId,...input},requestId,async db => {
      const admission = (await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as { id: string; status: string; version: number; current_bed_id: string } | undefined;
      if (!admission) throw new NotFoundException('Admission not found');
      if (admission.status !== 'ADMITTED') throw new ConflictException('Only active admissions can transfer beds');
      if (admission.version !== input.expected_version) throw new ConflictException('Stale admission version');
      if (input.target_bed_id === admission.current_bed_id) throw new ConflictException('Patient is already occupying this bed');
      const lockOrder = [admission.current_bed_id,input.target_bed_id].sort();
      await db.query('SELECT id FROM bed WHERE tenant_id=$1 AND branch_id=$2 AND id=ANY($3::uuid[]) FOR UPDATE',[scope.tenant_id,scope.branch_id,lockOrder]);
      const targetBed = (await db.query(`SELECT b.*,w.ward_type,w.daily_tariff_paise FROM bed b
        JOIN ward w ON w.tenant_id=b.tenant_id AND w.branch_id=b.branch_id AND w.id=b.ward_id
        WHERE b.tenant_id=$1 AND b.branch_id=$2 AND b.id=$3`,[scope.tenant_id,scope.branch_id,input.target_bed_id])).rows[0] as
        { id: string; ward_id: string; status: string; ward_type: string; daily_tariff_paise: number } | undefined;
      if (!targetBed) throw new NotFoundException('Target bed not found');
      if (targetBed.status !== 'AVAILABLE') throw new ConflictException('Target bed is not available');
      const openStay = (await db.query('SELECT * FROM admission_bed_stay WHERE tenant_id=$1 AND admission_id=$2 AND ended_at IS NULL FOR UPDATE',
        [scope.tenant_id,admissionId])).rows[0] as { id: string; started_at: Date } | undefined;
      if (!openStay) throw new ConflictException('No open bed stay to transfer');
      const transferAt = input.transferred_at ?? ((await db.query('SELECT now() AS moment')).rows[0].moment as Date).toISOString();
      if (Date.parse(transferAt) < new Date(openStay.started_at).getTime()) {
        throw new UnprocessableEntityException('Transfer timestamp cannot predate stay start');
      }
      const closedStay = (await db.query('UPDATE admission_bed_stay SET ended_at=$2 WHERE tenant_id=$1 AND id=$3 RETURNING *',
        [scope.tenant_id,transferAt,openStay.id])).rows[0];
      await db.query("UPDATE bed SET status='CLEANING',version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",[scope.tenant_id,admission.current_bed_id]);
      await db.query("UPDATE bed SET status='OCCUPIED',version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",[scope.tenant_id,targetBed.id]);
      const updated = (await db.query('UPDATE admission SET current_bed_id=$2,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$3 RETURNING *',
        [scope.tenant_id,targetBed.id,admissionId])).rows[0];
      const newStay = (await db.query(`INSERT INTO admission_bed_stay(id,tenant_id,branch_id,admission_id,bed_id,ward_id,ward_type,daily_tariff_paise,started_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,admissionId,targetBed.id,targetBed.ward_id,targetBed.ward_type,targetBed.daily_tariff_paise,transferAt])).rows[0];
      return { id: updated.id, admission: updated, closed_stay: closedStay, new_stay: newStay };
    });
  }
  async admissionMar(scope: Scope,admissionId: string) {
    return this.transaction(scope,async db => {
      const adm = (await db.query('SELECT id FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',[scope.tenant_id,scope.branch_id,admissionId])).rows[0];
      if (!adm) throw new NotFoundException('Admission not found');
      return (await db.query(`SELECT m.*,o.display_name AS ordered_by_name,n.display_name AS nurse_name
        FROM nursing_mar m JOIN staff_user o ON o.id=m.ordered_by LEFT JOIN staff_user n ON n.id=m.nurse_id
        WHERE m.admission_id=$1 ORDER BY m.scheduled_at,m.id`,[admissionId])).rows;
    });
  }
  async createMar(scope: Scope,admissionId: string,input: z.infer<typeof marInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_MAR_LOGGED',key,{admissionId,...input},requestId,async db => {
      const adm = (await db.query('SELECT id,patient_id,status FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as { id: string; patient_id: string; status: string } | undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (!['ADMITTED','CLINICALLY_DISCHARGED'].includes(adm.status)) throw new ConflictException('Admission is closed');
      return (await db.query(`INSERT INTO nursing_mar(id,tenant_id,branch_id,admission_id,patient_id,medication_name,dose,route,scheduled_at,ordered_by,notes)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,admissionId,adm.patient_id,input.medication_name,input.dose,input.route,input.scheduled_at,scope.user_id,input.notes ?? null])).rows[0];
    });
  }
  async updateMar(scope: Scope,marId: string,input: z.infer<typeof marUpdateInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_MAR_ADMINISTERED',key,{marId,...input},requestId,async db => {
      const row = (await db.query('SELECT * FROM nursing_mar WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,marId])).rows[0] as { id: string; status: string } | undefined;
      if (!row) throw new NotFoundException('MAR entry not found');
      if (row.status !== 'SCHEDULED') throw new ConflictException('Completed MAR entries are immutable');
      return (await db.query(`UPDATE nursing_mar SET status=$2,nurse_id=$3,administered_at=COALESCE($4::timestamptz,now()),notes=COALESCE($5,notes)
        WHERE tenant_id=$1 AND branch_id=$6 AND id=$7 RETURNING *`,
        [scope.tenant_id,input.status,scope.user_id,input.administered_at ?? null,input.notes ?? null,scope.branch_id,marId])).rows[0];
    });
  }
  async clinicalDischarge(scope: Scope,admissionId: string,input: z.infer<typeof clinicalDischargeInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_CLINICAL_DISCHARGED',key,{admissionId,...input},requestId,async db => {
      const adm = (await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as { id: string; status: string; version: number } | undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (adm.status !== 'ADMITTED') throw new ConflictException('Only an active admission can be clinically discharged');
      if (adm.version !== input.expected_version) throw new ConflictException('Stale admission version');
      const openIndent=(await db.query(`SELECT 1 FROM ward_indent WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3 AND status NOT IN ('CLEARED','CANCELLED') LIMIT 1`,[scope.tenant_id,scope.branch_id,admissionId])).rowCount;
      if (openIndent) throw new ConflictException('Open ward indents must be cleared before clinical discharge');
      const doctor = (await db.query(`SELECT s.reg_no FROM membership m JOIN staff_user s ON s.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND s.active`,
        [scope.tenant_id,scope.branch_id,scope.user_id])).rows[0] as { reg_no: string | null } | undefined;
      if (!doctor?.reg_no?.trim()) throw new ForbiddenException('Only a registered doctor may authorize clinical discharge');
      const activeClaim=((await db.query(`SELECT 1 FROM tpa_claim_ledger WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3
        AND status NOT IN ('SETTLED','REJECTED') LIMIT 1`,[scope.tenant_id,scope.branch_id,admissionId])).rowCount ?? 0) > 0;
      const dischargeStatus=activeClaim?'TPA_PENDING':'CLINICALLY_DISCHARGED';
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const sealedSummary = sealPhi(dek,scope.tenant_id,input.discharge_summary,phiAad(scope.tenant_id,'admission',admissionId,'discharge_summary',keyVersion),keyVersion);
      const updated = (await db.query(`UPDATE admission SET status=$1,clinically_discharged_at=now(),
        clinically_discharged_by=$2,discharge_summary=$3,version=version+1,updated_at=now() WHERE tenant_id=$4 AND id=$5 RETURNING *`,
        [dischargeStatus,scope.user_id,JSON.stringify(sealedSummary),scope.tenant_id,admissionId])).rows[0];
      const settledInvoice = (await db.query(`SELECT admission_id,invoice_type,status FROM invoice
        WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3 AND invoice_type='IPD' AND status='PAID'
        ORDER BY updated_at DESC LIMIT 1`,[scope.tenant_id,scope.branch_id,admissionId])).rows[0];
      if (settledInvoice) await this.settleAdmissionIfPaid(db,scope.tenant_id,settledInvoice,settledInvoice.status);
      return { ...updated, ...(settledInvoice ? { status: 'BILL_SETTLED' } : {}), discharge_summary: input.discharge_summary };
    });
  }
  async billAdmission(scope: Scope,admissionId: string,input: z.infer<typeof ipdBillInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_BILLED',key,{admissionId,...input},requestId,async db => {
      const adm = (await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as
        { id: string; patient_id: string; visit_id: string | null; status: string; clinically_discharged_at: Date | null } | undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (['CANCELLED','DISCHARGED'].includes(adm.status)) throw new ConflictException('Cancelled or discharged admissions cannot be billed');
      const existing = (await db.query(`SELECT * FROM invoice WHERE tenant_id=$1 AND admission_id=$2 AND invoice_type='IPD' AND status<>'VOIDED' FOR UPDATE`,
        [scope.tenant_id,admissionId])).rows[0] as { id: string; status: string } | undefined;
      if (existing && !['DRAFT','PROVISIONAL'].includes(existing.status)) {
        throw new ConflictException('A finalized or paid IPD invoice already exists for this admission');
      }
      if (existing) {
        await db.query("UPDATE invoice SET status='VOIDED',version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",[scope.tenant_id,existing.id]);
      }
      const stays = (await db.query(`SELECT s.*,b.bed_code,w.name AS ward_name FROM admission_bed_stay s
        JOIN bed b ON b.tenant_id=s.tenant_id AND b.id=s.bed_id JOIN ward w ON w.tenant_id=s.tenant_id AND w.id=s.ward_id
        WHERE s.tenant_id=$1 AND s.admission_id=$2 ORDER BY s.started_at,s.id`,[scope.tenant_id,admissionId])).rows as
        { id: string; bed_code: string; ward_name: string; ward_type: string; daily_tariff_paise: number; started_at: Date; ended_at: Date | null }[];
      if (!stays.length) throw new ConflictException('No bed stays found for admission');
      const nowRow = (await db.query(`SELECT now() AS moment,(now() AT TIME ZONE 'Asia/Kolkata')::date AS d`)).rows[0] as { moment: Date; d: string };
      const fallbackEnd = input.ended_at ?? (adm.clinically_discharged_at ? new Date(adm.clinically_discharged_at).toISOString() : nowRow.moment.toISOString());
      const consolidatedDays = calculateConsolidatedStayDays(stays.map(stay => ({
        id: stay.id, daily_tariff_paise: stay.daily_tariff_paise,
        started_at: new Date(stay.started_at).toISOString(),
        ended_at: stay.ended_at ? new Date(stay.ended_at).toISOString() : fallbackEnd,
      })));
      const lines: { id: string; service_code: string; description: string; sac_hsn: string; quantity: number; unit_price_paise: number; tax_rate_bps: number; subtotal: number; tax: number; total: number }[] = [];
      let subtotal = 0, tax = 0;
      for (const stay of stays) {
        const days = consolidatedDays.get(stay.id) ?? 0;
        if (days === 0) continue;
        const code = bedStayTaxRuleCode(stay.ward_type,stay.daily_tariff_paise);
        const rule = (await db.query(`SELECT sac_hsn,rate_bps FROM tax_rule WHERE tenant_id=$1 AND code=$2
          AND effective_from<=$3 AND (effective_to IS NULL OR effective_to>=$3) ORDER BY effective_from DESC LIMIT 1`,
          [scope.tenant_id,code,nowRow.d])).rows[0] as { sac_hsn: string; rate_bps: number } | undefined;
        if (!rule) throw new UnprocessableEntityException(`Missing approved tax configuration for ${code}`);
        const totals = lineTotals(days,stay.daily_tariff_paise,rule.rate_bps);
        subtotal += totals.subtotal; tax += totals.tax;
        lines.push({
          id: randomUUID(), service_code: code, description: `${stay.ward_name} (${stay.bed_code})`,
          sac_hsn: rule.sac_hsn, quantity: days, unit_price_paise: stay.daily_tariff_paise, tax_rate_bps: rule.rate_bps, ...totals,
        });
      }
      const indentRows=(await db.query(`SELECT l.quantity,l.returned_qty,l.unit_price_paise,i.generic_name
        FROM ward_indent w JOIN ward_indent_line l ON l.tenant_id=w.tenant_id AND l.branch_id=w.branch_id AND l.indent_id=w.id
        JOIN pharmacy_item i ON i.tenant_id=l.tenant_id AND i.id=l.item_id
        WHERE w.tenant_id=$1 AND w.branch_id=$2 AND w.admission_id=$3 AND w.status IN ('ISSUED','RETURNED','CLEARED')
        ORDER BY l.created_at,l.id`,[scope.tenant_id,scope.branch_id,admissionId])).rows as
        {quantity:number;returned_qty:number;unit_price_paise:number;generic_name:string}[];
      if (input.mode==='FINAL') {
        const openIndent=(await db.query(`SELECT 1 FROM ward_indent WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3 AND status NOT IN ('CLEARED','CANCELLED') LIMIT 1`,[scope.tenant_id,scope.branch_id,admissionId])).rowCount;
        if (openIndent) throw new ConflictException('Ward indents must be returned or cleared before final billing');
      }
      if (indentRows.length) {
        const service=(await db.query(`SELECT code,description,tax_rule_code FROM service_catalog WHERE tenant_id=$1 AND code='IPD_PHARMA_COMPOSITE' AND active`,[scope.tenant_id])).rows[0];
        if (!service) throw new UnprocessableEntityException('Missing IPD composite pharmacy service configuration');
        const rule=(await db.query(`SELECT sac_hsn,rate_bps FROM tax_rule WHERE tenant_id=$1 AND code=$2 AND effective_from<=$3 AND (effective_to IS NULL OR effective_to>=$3) ORDER BY effective_from DESC LIMIT 1`,[scope.tenant_id,service.tax_rule_code,nowRow.d])).rows[0] as {sac_hsn:string;rate_bps:number}|undefined;
        if (!rule) throw new UnprocessableEntityException('Missing approved tax configuration for IPD composite pharmacy');
        for (const row of indentRows) {
          const quantity=Number(row.quantity)-Number(row.returned_qty);
          if (quantity<=0) continue;
          const totals=lineTotals(quantity,Number(row.unit_price_paise),Number(rule.rate_bps));
          subtotal+=totals.subtotal; tax+=totals.tax;
          lines.push({id:randomUUID(),service_code:service.code,description:`IPD pharmacy: ${row.generic_name}`,
            sac_hsn:rule.sac_hsn,quantity,unit_price_paise:Number(row.unit_price_paise),tax_rate_bps:Number(rule.rate_bps),...totals});
        }
      }
      for (const extra of input.extra_lines) {
        const service = (await db.query('SELECT code,description,tax_rule_code,default_price_paise FROM service_catalog WHERE tenant_id=$1 AND code=$2 AND active',
          [scope.tenant_id,extra.code])).rows[0];
        if (!service) throw new UnprocessableEntityException(`Unknown service code: ${extra.code}`);
        const rule = (await db.query(`SELECT sac_hsn,rate_bps FROM tax_rule WHERE tenant_id=$1 AND code=$2
          AND effective_from<=$3 AND (effective_to IS NULL OR effective_to>=$3) ORDER BY effective_from DESC LIMIT 1`,
          [scope.tenant_id,service.tax_rule_code,nowRow.d])).rows[0] as { sac_hsn: string; rate_bps: number } | undefined;
        if (!rule) throw new UnprocessableEntityException(`Missing approved tax configuration for ${extra.code}`);
        const totals = lineTotals(extra.quantity,service.default_price_paise,rule.rate_bps);
        subtotal += totals.subtotal; tax += totals.tax;
        lines.push({
          id: randomUUID(), service_code: service.code, description: service.description,
          sac_hsn: rule.sac_hsn, quantity: extra.quantity, unit_price_paise: service.default_price_paise, tax_rate_bps: rule.rate_bps, ...totals,
        });
      }
      const total = subtotal + tax;
      const invoiceId = randomUUID();
      const targetStatus = input.mode === 'PROVISIONAL' ? 'PROVISIONAL' : 'DRAFT';
      const invoice = (await db.query(`INSERT INTO invoice(id,tenant_id,branch_id,visit_id,admission_id,patient_id,invoice_type,status,subtotal_paise,tax_paise,total_paise)
        VALUES($1,$2,$3,$4,$5,$6,'IPD',$7,$8,$9,$10) RETURNING *`,
        [invoiceId,scope.tenant_id,scope.branch_id,adm.visit_id,admissionId,adm.patient_id,targetStatus,subtotal,tax,total])).rows[0];
      for (const line of lines) {
        await db.query(`INSERT INTO invoice_line(id,tenant_id,branch_id,invoice_id,service_code,description,sac_hsn,quantity,unit_price_paise,tax_rate_bps,line_subtotal_paise,line_tax_paise,line_total_paise)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [line.id,scope.tenant_id,scope.branch_id,invoiceId,line.service_code,line.description,line.sac_hsn,line.quantity,
            line.unit_price_paise,line.tax_rate_bps,line.subtotal,line.tax,line.total]);
      }
      return { ...invoice, lines };
    });
  }
  async recordIpdAdvance(scope: Scope, admissionId: string, input: z.infer<typeof ipdAdvanceInput>, key: string, requestId: string) {
    return this.mutate(scope,'IPD_ADVANCE_RECORDED',key,{ admissionId,...input },requestId,async db => {
      const admission = (await db.query(`SELECT patient_id,status FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE`,[scope.tenant_id,scope.branch_id,admissionId])).rows[0];
      if (!admission || admission.status === 'CANCELLED') throw new NotFoundException('Active admission not found');
      const id = randomUUID();
      return (await db.query(`INSERT INTO ipd_advance(id,tenant_id,branch_id,admission_id,patient_id,amount_paise,method,received_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[id,scope.tenant_id,scope.branch_id,admissionId,admission.patient_id,input.amount_paise,input.method,scope.user_id])).rows[0];
    });
  }
  async submitTpaClaim(scope: Scope, admissionId: string, input: z.infer<typeof tpaSubmitInput>, key: string, requestId: string) {
    return this.mutate(scope,'TPA_CLAIM_SUBMITTED',key,{ admissionId,...input },requestId,async db => {
      const row = (await db.query(`SELECT a.patient_id,a.status AS admission_status,p.name,p.gender,p.dob,i.id AS invoice_id,i.invoice_no,i.total_paise,i.paid_paise,
        t.name AS provider_name FROM admission a JOIN patient p ON p.id=a.patient_id
        JOIN invoice i ON i.tenant_id=a.tenant_id AND i.admission_id=a.id AND i.status<>'VOIDED'
        JOIN tenant t ON t.id=a.tenant_id WHERE a.tenant_id=$1 AND a.branch_id=$2 AND a.id=$3 AND ($4::uuid IS NULL OR i.id=$4)
        ORDER BY i.created_at DESC LIMIT 1 FOR UPDATE OF a,i`,[scope.tenant_id,scope.branch_id,admissionId,input.invoice_id ?? null])).rows[0];
      if (!row) throw new NotFoundException('Admission invoice not found');
      const id = randomUUID(); const claimed = input.claimed_paise ?? Number(row.total_paise);
      if (claimed > Number(row.total_paise)-Number(row.paid_paise)) throw new UnprocessableEntityException('Claim exceeds the selected invoice balance after other tenders');
      const items = (await db.query(`SELECT service_code AS code,description,quantity,unit_price_paise,line_total_paise AS net
        FROM invoice_line WHERE tenant_id=$1 AND invoice_id=$2 ORDER BY id`,[scope.tenant_id,row.invoice_id])).rows;
      const bundle = buildNhcxClaimBundle({ claimId:id, claimUse:input.claim_use,patientId:row.patient_id,patientName:row.name,
        patientGender:row.gender,patientDob:row.dob,insurerName:input.insurer_name,providerName:row.provider_name,
        policyNo:input.policy_no,admissionId,invoiceNo:row.invoice_no,claimedPaise:claimed,
        items:items.map((x,index)=>({ sequence:index+1,code:x.code,description:x.description,quantity:Number(x.quantity),unitPricePaise:Number(x.unit_price_paise),netPaise:Number(x.net) })) });
      const claim = (await db.query(`INSERT INTO tpa_claim_ledger(id,tenant_id,branch_id,admission_id,invoice_id,insurer_name,policy_no,claim_use,fhir_claim_id,claimed_paise,claim_bundle,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[id,scope.tenant_id,scope.branch_id,admissionId,row.invoice_id,input.insurer_name,input.policy_no,input.claim_use,id,claimed,JSON.stringify(bundle),scope.user_id])).rows[0];
      await db.query(`INSERT INTO tpa_claim_event(id,tenant_id,branch_id,claim_id,event_type,actor_id,request_id,payload) VALUES($1,$2,$3,$4,'SUBMITTED',$5,$6,$7)`,[randomUUID(),scope.tenant_id,scope.branch_id,id,scope.user_id,requestId,JSON.stringify({status:'SUBMITTED',claimed_paise:claimed})]);
      if (row.admission_status==='CLINICALLY_DISCHARGED') await db.query(`UPDATE admission SET status='TPA_PENDING',version=version+1,updated_at=now() WHERE tenant_id=$1 AND branch_id=$2 AND id=$3`,[scope.tenant_id,scope.branch_id,admissionId]);
      return claim;
    });
  }
  async listTpaClaims(scope: Scope) { return this.transaction(scope,async db => (await db.query(`SELECT c.*,COALESCE(jsonb_agg(e ORDER BY e.created_at) FILTER(WHERE e.id IS NOT NULL),'[]') AS events
    FROM tpa_claim_ledger c LEFT JOIN tpa_claim_event e ON e.tenant_id=c.tenant_id AND e.branch_id=c.branch_id AND e.claim_id=c.id
    WHERE c.tenant_id=$1 AND c.branch_id=$2 GROUP BY c.id ORDER BY c.created_at DESC LIMIT 100`,[scope.tenant_id,scope.branch_id])).rows); }
  async adjudicateTpaClaim(scope: Scope, id: string, input: z.infer<typeof tpaAdjudicateInput>, key: string, requestId: string) {
    return this.mutate(scope,'TPA_CLAIM_ADJUDICATED',key,{id,...input},requestId,async db => {
      const current = (await db.query('SELECT * FROM tpa_claim_ledger WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',[scope.tenant_id,scope.branch_id,id])).rows[0];
      if (!current) throw new NotFoundException('TPA claim not found');
      if (!['SUBMITTED','QUERY','PREAUTH_APPROVED'].includes(current.status)) throw new ConflictException(`Claim cannot be adjudicated from ${current.status}`);
      const approved = input.approved_paise;
      if (approved + input.copay_paise + input.disallowed_paise > Number(current.claimed_paise)) throw new UnprocessableEntityException('Adjudication exceeds claimed amount');
      const bundle = buildNhcxClaimResponse({responseId:randomUUID(),fhirClaimId:current.fhir_claim_id,claimUse:current.claim_use,patientId:(await db.query('SELECT patient_id FROM admission WHERE tenant_id=$1 AND id=$2',[scope.tenant_id,current.admission_id])).rows[0].patient_id,insurerName:current.insurer_name,outcome:input.decision==='QUERY'?'error':input.decision==='PARTIAL'?'partial':'complete',statusDecision:input.decision,claimedPaise:Number(current.claimed_paise),approvedPaise:approved,copayPaise:input.copay_paise,disallowedPaise:input.disallowed_paise,disposition:input.disposition,queryText:input.query_text});
      const result=(await db.query(`UPDATE tpa_claim_ledger SET status=$1,approved_paise=$2,copay_paise=$3,disallowed_paise=$4,response_bundle=$5,updated_at=now() WHERE tenant_id=$6 AND id=$7 RETURNING *`,[input.decision,approved,input.copay_paise,input.disallowed_paise,JSON.stringify(bundle),scope.tenant_id,id])).rows[0];
      await db.query(`INSERT INTO tpa_claim_event(id,tenant_id,branch_id,claim_id,event_type,actor_id,request_id,payload) VALUES($1,$2,$3,$4,'ADJUDICATED',$5,$6,$7)`,[randomUUID(),scope.tenant_id,scope.branch_id,id,scope.user_id,requestId,JSON.stringify({decision:input.decision,approved_paise:approved})]);
      return result;
    });
  }
  async settleTpaClaim(scope: Scope, id: string, input: z.infer<typeof tpaSettleInput>, key: string, requestId: string) {
    return this.mutate(scope,'TPA_CLAIM_SETTLED',key,{id,...input},requestId,async db => {
      const current=(await db.query('SELECT * FROM tpa_claim_ledger WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',[scope.tenant_id,scope.branch_id,id])).rows[0];
      if (!current || !['APPROVED','PARTIAL'].includes(current.status)) throw new ConflictException('Claim must be approved before settlement');
      if (Number(current.approved_paise) < 1) throw new ConflictException('Zero-value approved claims cannot be settled');
      if (input.net_settled_paise + input.tds_194j_paise !== Number(current.approved_paise)) throw new UnprocessableEntityException('Net settlement plus section 194J withholding must equal the approved amount');
      if (Number(current.net_settled_paise)>0 || current.utr_no) throw new ConflictException('Claim already has a settlement');
      const invoice=(await db.query('SELECT * FROM invoice WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',[scope.tenant_id,scope.branch_id,current.invoice_id])).rows[0];
      if (!invoice || !['FINALIZED','PARTIALLY_PAID'].includes(invoice.status)) throw new ConflictException('TPA settlement requires a finalized invoice');
      if (Number(current.approved_paise)>invoice.total_paise-invoice.paid_paise) throw new UnprocessableEntityException('Approved claim exceeds invoice balance');
      const bundle=buildNhcxPaymentNotice({noticeId:randomUUID(),fhirClaimId:current.fhir_claim_id,insurerName:current.insurer_name,providerName:'Clinic provider',utrNo:input.utr_no,approvedPaise:Number(current.approved_paise),tds194jPaise:input.tds_194j_paise,netSettledPaise:input.net_settled_paise,paymentDate:input.settled_at?.slice(0,10)});
      const result=(await db.query(`UPDATE tpa_claim_ledger SET status='SETTLED',tds_194j_paise=$1,net_settled_paise=$2,utr_no=$3,payment_notice_bundle=$4,updated_at=now() WHERE tenant_id=$5 AND id=$6 RETURNING *`,[input.tds_194j_paise,input.net_settled_paise,input.utr_no,JSON.stringify(bundle),scope.tenant_id,id])).rows[0];
      const paymentId=randomUUID();
      await db.query(`INSERT INTO payment(id,tenant_id,branch_id,invoice_id,method,status,amount_paise,provider,provider_payment_id,captured_at)
        VALUES($1,$2,$3,$4,'TPA_CREDIT','CAPTURED',$5,'NHCX', $6,COALESCE($7::timestamptz,now()))`,[paymentId,scope.tenant_id,scope.branch_id,invoice.id,Number(current.approved_paise),input.utr_no,input.settled_at??null]);
      await db.query('INSERT INTO payment_allocation(id,tenant_id,branch_id,payment_id,invoice_id,amount_paise) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),scope.tenant_id,scope.branch_id,paymentId,invoice.id,Number(current.approved_paise)]);
      const paid=invoice.paid_paise+Number(current.approved_paise); const status=paid>=invoice.total_paise?'PAID':'PARTIALLY_PAID';
      const updatedInvoice=(await db.query('UPDATE invoice SET paid_paise=$1,status=$2,version=version+1,updated_at=now() WHERE tenant_id=$3 AND id=$4 RETURNING *',[paid,status,scope.tenant_id,invoice.id])).rows[0];
      await this.settleAdmissionIfPaid(db,scope.tenant_id,updatedInvoice,status);
      await db.query(`INSERT INTO tpa_claim_event(id,tenant_id,branch_id,claim_id,event_type,actor_id,request_id,payload) VALUES($1,$2,$3,$4,'SETTLED',$5,$6,$7)`,[randomUUID(),scope.tenant_id,scope.branch_id,id,scope.user_id,requestId,JSON.stringify({utr_no:input.utr_no,net_settled_paise:input.net_settled_paise})]);
      return result;
    });
  }
  async recordDoctorPayout(scope: Scope,input: z.infer<typeof doctorPayoutInput>,key: string,requestId: string) {
    return this.mutate(scope,'DOCTOR_PAYOUT_RECORDED',key,input,requestId,async db => {
      if (Boolean(input.admission_id) === Boolean(input.invoice_id)) throw new UnprocessableEntityException('Exactly one admission or invoice is required');
      const rule=(await db.query(`SELECT rate_bps FROM withholding_rule WHERE tenant_id=$1 AND code=$2 AND effective_from<=current_date AND (effective_to IS NULL OR effective_to>=current_date)`,[scope.tenant_id,input.withholding_code])).rows[0];
      if (!rule) throw new UnprocessableEntityException('No effective withholding rule configured');
      const calculated=calculateDoctorTds(input.base_fee_paise,Number(rule.rate_bps)); const id=randomUUID();
      return (await db.query(`INSERT INTO doctor_payout(id,tenant_id,branch_id,admission_id,invoice_id,doctor_id,base_fee_paise,withholding_code,tds_rate_bps,tds_paise,net_payable_paise,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[id,scope.tenant_id,scope.branch_id,input.admission_id??null,input.invoice_id??null,input.doctor_id,input.base_fee_paise,input.withholding_code,calculated.tdsRateBps,calculated.tdsPaise,calculated.netPayablePaise,scope.user_id])).rows[0];
    });
  }
  async completeIpdDischarge(scope: Scope,admissionId: string,input: z.infer<typeof dischargeCompleteInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_DISCHARGE_COMPLETED',key,{admissionId,...input},requestId,async db => {
      const admission=(await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',[scope.tenant_id,scope.branch_id,admissionId])).rows[0];
      if (!admission) throw new NotFoundException('Admission not found');
      if (admission.version!==input.expected_version) throw new ConflictException('Stale admission version');
      if (!['CLINICALLY_DISCHARGED','BILL_SETTLED','TPA_PENDING'].includes(admission.status)) throw new ConflictException('Clinical discharge is required before completion');
      const open=(await db.query(`SELECT 1 FROM invoice WHERE tenant_id=$1 AND admission_id=$2 AND status NOT IN ('PAID','VOIDED') LIMIT 1`,[scope.tenant_id,admissionId])).rowCount;
      if (open) throw new ConflictException('Outstanding bill prevents discharge');
      const indent=(await db.query(`SELECT 1 FROM ward_indent WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3 AND status NOT IN ('CLEARED','CANCELLED') LIMIT 1`,[scope.tenant_id,scope.branch_id,admissionId])).rowCount;
      if (indent) throw new ConflictException('Open ward indents prevent discharge');
      const discharged=(await db.query(`UPDATE admission SET status='DISCHARGED',discharged_at=COALESCE($1::timestamptz,now()),discharge_summary=$2,version=version+1,updated_at=now() WHERE tenant_id=$3 AND id=$4 RETURNING *`,[input.discharged_at??null,JSON.stringify({notes:input.notes??null,completed_by:scope.user_id}),scope.tenant_id,admissionId])).rows[0];
      await db.query(`UPDATE admission_bed_stay SET ended_at=COALESCE(ended_at,COALESCE($3::timestamptz,now())) WHERE tenant_id=$1 AND admission_id=$2 AND ended_at IS NULL`,[scope.tenant_id,admissionId,input.discharged_at??null]);
      await db.query(`UPDATE bed SET status='CLEANING',version=version+1,updated_at=now() WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 AND status='OCCUPIED'`,[scope.tenant_id,scope.branch_id,admission.current_bed_id]);
      return discharged;
    });
  }
  async cleanBed(scope: Scope,bedId: string,input: z.infer<typeof bedCleanInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_BED_CLEANED',key,{bedId,...input},requestId,async db => {
      const bed = (await db.query('SELECT * FROM bed WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,bedId])).rows[0] as { id: string; status: string; version: number } | undefined;
      if (!bed) throw new NotFoundException('Bed not found');
      if (input.expected_version !== undefined && bed.version !== input.expected_version) throw new ConflictException('Stale bed version');
      const allowed = (bed.status === 'CLEANING' && ['AVAILABLE','MAINTENANCE'].includes(input.target_status))
        || (bed.status === 'MAINTENANCE' && input.target_status === 'AVAILABLE')
        || (bed.status === 'AVAILABLE' && input.target_status === 'MAINTENANCE');
      if (!allowed) throw new ConflictException(`Cannot transition bed from ${bed.status} to ${input.target_status}`);
      return (await db.query('UPDATE bed SET status=$2,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$3 RETURNING *',
        [scope.tenant_id,input.target_status,bedId])).rows[0];
    });
  }
  private async outboxStale(db: PoolClient,event: { tenant_id: string; payload: unknown }): Promise<boolean> {
    const payload = typeof event.payload === 'string' ? JSON.parse(event.payload) as Record<string,unknown> : event.payload as Record<string,unknown>;
    const visitId = payload?.visit_id;
    if (typeof visitId !== 'string') return false;
    const visit = (await db.query('SELECT state FROM visit WHERE tenant_id=$1 AND id=$2',[event.tenant_id,visitId])).rows[0];
    return !visit || ['CANCELLED','NO_SHOW'].includes(visit.state);
  }
  async drainOutbox(limit = 10) {
    const db = await this.adminDb().connect();
    let sent = 0; let skipped = 0; let dropped = 0; let retried = 0;
    try {
      await db.query('BEGIN');
      const claimed = (await db.query(`SELECT * FROM outbox_event WHERE status='PENDING' AND next_attempt_at<=now()
        ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT $1`,[Math.max(1,Math.min(100,limit))])).rows;
      for (const event of claimed) {
        await db.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.branch_id',$2,true),set_config('app.patient_id',$3,true)",
          [event.tenant_id,event.branch_id,event.patient_id]);
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${event.tenant_id}:${event.branch_id}:${event.patient_id}`]);
        if (await this.outboxStale(db,event)) {
          await db.query("UPDATE outbox_event SET status='DROPPED_STALE' WHERE id=$1",[event.id]); dropped++; continue;
        }
        const consent = (await db.query(`SELECT 1 FROM consent_event WHERE tenant_id=$1 AND branch_id=$2 AND patient_id=$3
          AND purpose=$4 AND channel='WHATSAPP' AND active AND withdrawn_at IS NULL AND (expires_at IS NULL OR expires_at>now())`,
          [event.tenant_id,event.branch_id,event.patient_id,event.purpose])).rowCount;
        if (!consent) {
          await db.query("UPDATE outbox_event SET status='SKIPPED_NO_CONSENT' WHERE id=$1",[event.id]); skipped++; continue;
        }
        try {
          const result = await sendWhatsApp({ id: event.id, tenantId: event.tenant_id, branchId: event.branch_id,
            patientId: event.patient_id, template: event.template as WhatsAppTemplateBase, language: event.language as WhatsAppLanguage,
            payload: typeof event.payload === 'string' ? JSON.parse(event.payload) as Record<string,unknown> : event.payload });
          await db.query("UPDATE outbox_event SET status='SENT',sent_at=now(),provider_message_id=$2 WHERE id=$1",[event.id,result.providerMessageId]);
          sent++;
        } catch {
          const attempts = event.attempts + 1;
          const backoff = Math.min(300,2 ** attempts) + Math.random();
          const status = attempts >= 5 ? 'DEAD_LETTER' : 'PENDING';
          await db.query('UPDATE outbox_event SET status=$2,attempts=$3,next_attempt_at=now()+($4 * interval \'1 second\') WHERE id=$1',
            [event.id,status,attempts,backoff]);
          retried++;
        }
      }
      await db.query('COMMIT');
      return { claimed: claimed.length, sent, skipped, dropped, retried };
    } catch (e) { await db.query('ROLLBACK'); throw e; } finally { db.release(); }
  }
}
