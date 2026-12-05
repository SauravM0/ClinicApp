import { ConflictException, Injectable, NotFoundException, UnauthorizedException, ForbiddenException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { Pool, types, type PoolClient } from 'pg';
import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Bundle as FhirBundle } from '@medplum/fhirtypes';
import type { z } from 'zod';
import { appointmentInput, patientInput, patientUpdateInput, rescheduleAppointmentInput, toFhirPatient } from '../../packages/contracts/registration';
import { addendumInput, checkInInput, draftInput, reassignInput, signInput, transitionInput } from '../../packages/contracts/consultation';
import { cashPaymentInput, finalizeInput, invoiceInput, lineTotals, orderInput, webhookInput } from '../../packages/contracts/billing';
import { renderInvoicePdf, renderLabReportPdf, renderPrescriptionPdf } from './pdf';
import { likeContains } from './sql';
import { buildTallyXml } from './tally';
import { buildNhcxClaimBundle, buildNhcxClaimResponse, buildNhcxPaymentNotice, validatePackageAllocations } from '../../packages/contracts/nhcx';
import { buildAbdmBundle, type AbdmMedication } from '../../packages/contracts/abdm';
import { computeLabRangeFlag, fefoPickBatches, fefoPickBatchesPartial, labSlaStatus, scheduleDispenseGuard, type FefoBatch } from '../../packages/contracts/lab-pharmacy';
import * as labOrderImport from '../../packages/contracts/lab-pharmacy';
import {
  admitInput,
  bedCleanInput,
  bedStayTaxRuleCode,
  calculateBillableDays,
  calculateConsolidatedStayDays,
  clinicalDischargeInput,
  ipdBillInput,
  marInput,
  marUpdateInput,
  transferBedInput,
  wardIndentInput,
  wardIndentReturnInput,
} from '../../packages/contracts/ipd';
import { decryptPhi, encryptPhi, envelopeKeyVersion, hmacBlindIndex, openPhi, phiAad, sealPhi, unwrapTenantDek } from './dek';
import { sendWhatsApp, type WhatsAppLanguage, type WhatsAppTemplateBase } from './whatsapp';
import { branchModuleKeys, branchModuleUpdateInput, moduleForOperation, type BranchModuleKey } from '../../packages/contracts/enterprise-modules';


const SYSTEM_USER_ID = '00000000-0000-4000-8000-000000000000';
const normalizeClientIp = (ip: string | undefined): string => {
  const raw = (ip ?? '').split(',')[0]?.trim() ?? '';
  if (!raw) return 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
};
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
  PATIENT_UPDATED: ['reception', 'admin'],
  APPOINTMENT_BOOKED: ['reception', 'admin'],
  APPOINTMENT_RESCHEDULED: ['reception', 'admin'],
  APPOINTMENT_CANCELLED: ['reception', 'admin'],
  VISIT_CHECKED_IN: ['reception', 'admin', 'doctor'],
  VISIT_TRANSITIONED: ['reception', 'admin', 'doctor'],
  CONSULT_DRAFT_SAVED: ['doctor'],
  CLINICAL_DOCUMENT_SIGNED: ['doctor'],
  ADDENDUM_ADDED: ['doctor'],
  VISIT_REASSIGNED: ['reception', 'admin'],
  INVOICE_CREATED: ['billing', 'admin'],
  INVOICE_FINALIZED: ['billing', 'admin'],
  PAYMENT_RECORDED: ['billing', 'admin'],
  PAYMENT_ORDER_CREATED: ['billing', 'admin'],
  PATIENT_GUARDIAN_LINKED: ['reception', 'admin'],
  CONSENT_RECORDED: ['reception', 'admin', 'billing', 'doctor'],
  WHATSAPP_ENQUEUED: ['reception', 'admin', 'billing', 'doctor'],
  LAB_ORDER_CREATED: ['reception', 'admin', 'doctor', 'lab_tech'],
  LAB_SAMPLE_COLLECTED: ['reception', 'admin', 'doctor', 'lab_tech'],
  LAB_PROCESS_STARTED: ['admin', 'doctor', 'lab_tech'],
  LAB_RESULT_DRAFTED: ['admin', 'doctor', 'lab_tech'],
  LAB_RESULT_VERIFIED: ['doctor'],
  LAB_CRITICAL_ACKNOWLEDGED: ['doctor'],
  PHARMACY_ITEM_CREATED: ['admin', 'pharmacist'],
  PHARMACY_DISPENSED: ['admin', 'pharmacist'],
  PHARMACY_STOCK_RECEIVED: ['admin', 'pharmacist'],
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
  IPD_WARD_INDENT_CLEARED: ['nurse', 'pharmacist', 'admin'],
  IPD_ADVANCE_RECORDED: ['reception', 'billing', 'admin'],
  TPA_ELIGIBILITY_CHECKED: ['billing', 'admin'],
  NHCX_CLAIM_SUBMITTED: ['billing', 'admin'],
  NHCX_CLAIM_ADJUDICATED: ['billing', 'admin'],
  NHCX_CLAIM_SETTLED: ['billing', 'admin'],
  IPD_DISCHARGE_COMPLETED: ['billing', 'admin', 'reception', 'nurse'],
  DOCTOR_PAYOUT_RECORDED: ['billing', 'admin'],
  BRANCH_MODULE_UPDATED: ['admin'],
  DOCTOR_ONBOARDED: ['admin'],
  DOCTOR_UPDATED: ['admin'],
  STAFF_ONBOARDED: ['admin'],
  STAFF_UPDATED: ['admin'],
  CLINIC_CONFIG_UPDATED: ['admin'],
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
  async consumeLoginAttempt(ip: string, email: string): Promise<boolean> {
    // Key strictly by (ip + email) so clinics behind a shared NAT IP never lock each other out.
    const accountKey = digest(`login-account:${normalizeClientIp(ip)}:${email}`);
    const result = await this.pool.query(`
      WITH expired AS (
        DELETE FROM login_rate_limit WHERE expires_at<=statement_timestamp() AND random()<0.01 RETURNING bucket_key
      ), upserted AS (
        INSERT INTO login_rate_limit(bucket_key,window_started_at,attempts,expires_at)
        VALUES ($1::text,statement_timestamp(),1,statement_timestamp()+interval '15 minutes')
        ON CONFLICT(bucket_key) DO UPDATE SET
          attempts=CASE WHEN login_rate_limit.expires_at<=statement_timestamp() THEN 1 ELSE login_rate_limit.attempts+1 END,
          window_started_at=CASE WHEN login_rate_limit.expires_at<=statement_timestamp() THEN statement_timestamp() ELSE login_rate_limit.window_started_at END,
          expires_at=CASE WHEN login_rate_limit.expires_at<=statement_timestamp() THEN statement_timestamp()+interval '15 minutes' ELSE login_rate_limit.expires_at END
        RETURNING attempts
      )
      SELECT (attempts <= 30) AS allowed FROM upserted`, [accountKey]);
    return result.rows[0]?.allowed === true;
  }
  async clearLoginAttempts(ip: string, email: string): Promise<void> {
    await this.pool.query('DELETE FROM login_rate_limit WHERE bucket_key=$1', [digest(`login-account:${normalizeClientIp(ip)}:${email}`)]);
  }
  async consumePatientOtpAttempt(ip: string, phone: string, action: 'request' | 'verify', markOnly = false): Promise<boolean> {
    const bucketKey = digest(`patient-otp:${action}:${normalizeClientIp(ip)}:${phone}`);
    if (markOnly) {
      await this.pool.query(`
        INSERT INTO login_rate_limit(bucket_key,window_started_at,attempts,expires_at)
        VALUES ($1::text,statement_timestamp(),1,statement_timestamp()+interval '15 minutes')
        ON CONFLICT(bucket_key) DO UPDATE SET
          attempts=CASE WHEN login_rate_limit.expires_at<=statement_timestamp() THEN 1 ELSE login_rate_limit.attempts+1 END,
          window_started_at=CASE WHEN login_rate_limit.expires_at<=statement_timestamp() THEN statement_timestamp() ELSE login_rate_limit.window_started_at END,
          expires_at=CASE WHEN login_rate_limit.expires_at<=statement_timestamp() THEN statement_timestamp()+interval '15 minutes' ELSE login_rate_limit.expires_at END`,
        [bucketKey]);
      return true;
    }
    const existing = await this.pool.query('SELECT attempts FROM login_rate_limit WHERE bucket_key=$1 AND expires_at>statement_timestamp()', [bucketKey]);
    return Number(existing.rows[0]?.attempts ?? 0) < 5;
  }
  async clearPatientOtpAttempt(ip: string, phone: string, action: 'request' | 'verify'): Promise<void> {
    await this.pool.query('DELETE FROM login_rate_limit WHERE bucket_key=$1', [digest(`patient-otp:${action}:${normalizeClientIp(ip)}:${phone}`)]);
  }
  private async recordSecurityEvent(params: {
    tenant_id: string;
    branch_id?: string | null;
    actor_id?: string | null;
    actor_role?: string | null;
    event_type: string;
    target_email?: string | null;
    client_ip?: string | null;
    details?: Record<string, unknown>;
    request_id: string;
  }): Promise<void> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id',$1,true)", [params.tenant_id]);
      await db.query(
        `INSERT INTO security_audit_event(id,tenant_id,branch_id,actor_id,actor_role,event_type,target_email,client_ip,details,request_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
        [
          randomUUID(),
          params.tenant_id,
          params.branch_id ?? null,
          params.actor_id ?? null,
          params.actor_role ?? null,
          params.event_type,
          params.target_email ?? null,
          params.client_ip ? normalizeClientIp(params.client_ip) : null,
          JSON.stringify(params.details ?? {}),
          params.request_id,
        ],
      );
      await db.query('COMMIT');
    } catch {
      await db.query('ROLLBACK').catch(() => undefined);
    } finally {
      db.release();
    }
  }
  async login(email: string, password: string, branchCode: string, clientIp?: string, requestId: string = randomUUID()) {
    const result = await this.pool.query(`SELECT u.password_hash,u.id AS user_id,m.tenant_id,m.branch_id,m.role
      FROM staff_user u JOIN membership m ON m.user_id=u.id JOIN branch b ON b.id=m.branch_id
      WHERE u.email=$1 AND u.active AND b.code=$2`, [email,branchCode]);
    const row = result.rows[0];
    const [salt, expected] = (row?.password_hash ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':');
    const actual = await derive(password,salt,64) as Buffer;
    if (!row || !timingSafeEqual(actual,Buffer.from(expected,'hex'))) {
      if (row) {
        await this.recordSecurityEvent({
          tenant_id: row.tenant_id,
          branch_id: row.branch_id,
          actor_id: row.user_id,
          actor_role: row.role,
          event_type: 'LOGIN_FAILED',
          target_email: email,
          client_ip: clientIp,
          request_id: requestId,
        });
      }
      throw new UnauthorizedException('Invalid credentials or branch');
    }
    if (clientIp) await this.clearLoginAttempts(clientIp, email);
    const token = randomBytes(32).toString('base64url');
    const session = (await this.pool.query(`INSERT INTO staff_session(token_hash,user_id,tenant_id,branch_id,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '8 hours') RETURNING expires_at`,[digest(token),row.user_id,row.tenant_id,row.branch_id])).rows[0];
    await this.recordSecurityEvent({
      tenant_id: row.tenant_id,
      branch_id: row.branch_id,
      actor_id: row.user_id,
      actor_role: row.role,
      event_type: 'LOGIN_SUCCESS',
      target_email: email,
      client_ip: clientIp,
      request_id: requestId,
    });
    return { token, expiresIn: 28800, expires_at: session.expires_at };
  }
  async refreshSession(scope: Scope, requestId: string = randomUUID(), clientIp?: string) {
    const rotated = await this.transaction(scope, async db => {
      const token = randomBytes(32).toString('base64url');
      const inserted = (await db.query(
        `INSERT INTO staff_session(token_hash,user_id,tenant_id,branch_id,expires_at)
         VALUES($1,$2,$3,$4,now()+interval '8 hours') RETURNING expires_at`,
        [digest(token), scope.user_id, scope.tenant_id, scope.branch_id],
      )).rows[0];
      await db.query('DELETE FROM staff_session WHERE token_hash=$1', [scope.token_hash]);
      return { token, expiresIn: 28800, expires_at: inserted.expires_at };
    });
    await this.recordSecurityEvent({
      tenant_id: scope.tenant_id,
      branch_id: scope.branch_id,
      actor_id: scope.user_id,
      actor_role: scope.role,
      event_type: 'SESSION_REFRESHED',
      client_ip: clientIp,
      request_id: requestId,
    });
    return rotated;
  }
  async sessionInfo(scope: Scope) {
    return this.transaction(scope, async db => {
      const row = (await db.query('SELECT expires_at FROM staff_session WHERE token_hash=$1', [scope.token_hash])).rows[0];
      if (!row) throw new UnauthorizedException();
      return {
        user_id: scope.user_id,
        tenant_id: scope.tenant_id,
        branch_id: scope.branch_id,
        role: scope.role,
        expires_at: row.expires_at,
      };
    });
  }
  async authenticate(header: string | undefined): Promise<Scope> {
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new UnauthorizedException();
    const result = await this.pool.query(`SELECT s.*,m.role FROM staff_session s
      JOIN membership m USING(tenant_id,branch_id,user_id) JOIN staff_user u ON u.id=s.user_id
      WHERE token_hash=$1 AND expires_at>now() AND u.active`,[digest(header.slice(7))]);
    if (!result.rowCount) throw new UnauthorizedException();
    return result.rows[0];
  }
  async logout(scope: Scope, requestId: string = randomUUID(), clientIp?: string) {
    await this.pool.query('DELETE FROM staff_session WHERE token_hash=$1',[scope.token_hash]);
    await this.recordSecurityEvent({
      tenant_id: scope.tenant_id,
      branch_id: scope.branch_id,
      actor_id: scope.user_id,
      actor_role: scope.role,
      event_type: 'LOGOUT',
      client_ip: clientIp,
      request_id: requestId,
    });
    return { loggedOut: true };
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
  async branchModules(scope: Scope) {
    return this.transaction(scope,async db => {
      const configured=(await db.query(`SELECT module_key,enabled,config_version,updated_at FROM branch_module_config
        WHERE tenant_id=$1 AND branch_id=$2`,[scope.tenant_id,scope.branch_id])).rows as
        {module_key:BranchModuleKey;enabled:boolean;config_version:number;updated_at:string}[];
      const byKey=new Map(configured.map(item=>[item.module_key,item]));
      return branchModuleKeys.map(module_key=>{
        const row=byKey.get(module_key);
        return {module_key,enabled:row?.enabled??true,config_version:row?.config_version??0,updated_at:row?.updated_at??null};
      });
    });
  }
  async updateBranchModule(scope: Scope,moduleKey: BranchModuleKey,input: unknown,key: string,requestId: string) {
    this.assertRole(scope,['admin']);
    const parsed=branchModuleUpdateInput.parse(input);
    return this.mutate(scope,'BRANCH_MODULE_UPDATED',key,{moduleKey,...parsed},requestId,async db=>{
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[
        `branch-module:${scope.tenant_id}:${scope.branch_id}:${moduleKey}`]);
      const current=(await db.query(`SELECT config_version FROM branch_module_config
        WHERE tenant_id=$1 AND branch_id=$2 AND module_key=$3 FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,moduleKey])).rows[0] as {config_version:number}|undefined;
      const currentVersion=current?.config_version??0;
      if(currentVersion!==parsed.expected_version) throw new ConflictException('Branch module setting changed; reload and retry');
      if(!parsed.enabled) {
        const activeSql:Record<BranchModuleKey,string>={
          IPD:`SELECT 1 FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND status IN ('ADMITTED','CLINICALLY_DISCHARGED','TPA_PENDING','BILL_SETTLED') LIMIT 1`,
          LAB:`SELECT 1 FROM lab_order WHERE tenant_id=$1 AND branch_id=$2 AND status NOT IN ('VERIFIED','CANCELLED') LIMIT 1`,
          PHARMACY:`SELECT 1 FROM return_quarantine WHERE tenant_id=$1 AND branch_id=$2 AND status='QUARANTINED' LIMIT 1`,
        };
        const pending=await db.query(activeSql[moduleKey],[scope.tenant_id,scope.branch_id]);
        if(pending.rowCount) throw new ConflictException(`Cannot disable ${moduleKey}; active work must be completed first`);
      }
      const row=(await db.query(`INSERT INTO branch_module_config(id,tenant_id,branch_id,module_key,enabled,config_version,updated_by)
        VALUES($1,$2,$3,$4,$5,1,$6)
        ON CONFLICT(tenant_id,branch_id,module_key) DO UPDATE SET enabled=EXCLUDED.enabled,
          config_version=branch_module_config.config_version+1,updated_by=EXCLUDED.updated_by,updated_at=now()
        WHERE branch_module_config.config_version=$7
        RETURNING id,module_key,enabled,config_version,updated_at`,
        [randomUUID(),scope.tenant_id,scope.branch_id,moduleKey,parsed.enabled,scope.user_id,parsed.expected_version])).rows[0];
      if(!row) throw new ConflictException('Branch module setting changed; reload and retry');
      return row;
    });
  }
  async patients(scope: Scope,q?: string,limit=100,offset=0) { return this.transaction(scope,async db => {
    const cols = 'id,uhid,name,dob,dob_precision,gender,created_at';
    if (q) {
      let phoneHmacs: string[] | null = null;
      if (/^\+?[0-9]{10,15}$/.test(q)) {
        const keyRows = (await db.query('SELECT encrypted_dek FROM tenant_key WHERE tenant_id=$1 ORDER BY key_version',[scope.tenant_id])).rows as { encrypted_dek: string }[];
        if (!keyRows.length) throw new ServiceUnavailableException('Tenant DEK is unavailable');
        phoneHmacs = keyRows.map(k => hmacBlindIndex(unwrapTenantDek(scope.tenant_id,k.encrypted_dek),scope.tenant_id,'phone',q));
      }
      const where = `name ILIKE $1 ESCAPE '\\' OR uhid ILIKE $1 ESCAPE '\\' OR ($2::text[] IS NOT NULL AND phone_hmac = ANY($2::text[]))`;
      const total = Number((await db.query(`SELECT count(*)::int AS total FROM patient WHERE ${where}`,[likeContains(q),phoneHmacs])).rows[0].total);
      const rows = (await db.query(`SELECT ${cols} FROM patient WHERE ${where} ORDER BY created_at DESC,id LIMIT $3 OFFSET $4`,[likeContains(q),phoneHmacs,limit,offset])).rows;
      return { items: rows, total, limit, offset };
    }
    const total = Number((await db.query('SELECT count(*)::int AS total FROM patient')).rows[0].total);
    const rows = (await db.query(`SELECT ${cols} FROM patient ORDER BY created_at DESC,id LIMIT $1 OFFSET $2`,[limit,offset])).rows;
    return { items: rows, total, limit, offset };
  }); }
  async patient(scope: Scope,id: string) { return this.transaction(scope,async db => {
    const r = await db.query('SELECT * FROM patient WHERE id=$1',[id]);
    if (!r.rowCount) throw new NotFoundException();
    return this.decryptPatientPii(db,scope.tenant_id,r.rows[0]);
  }); }
  async doctors(scope: Scope) { return this.transaction(scope,async db => (await db.query(`SELECT u.id,u.display_name,u.reg_no FROM membership m JOIN staff_user u ON u.id=m.user_id
    WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.role='doctor' AND u.active ORDER BY u.display_name`,[scope.tenant_id,scope.branch_id])).rows); }
  async appointments(scope: Scope,limit=100,offset=0,filters?: { doctorId?: string; status?: string; date?: string }) {
    return this.transaction(scope,async db => {
      const where = `($1::uuid IS NULL OR a.doctor_id=$1) AND ($2::text IS NULL OR a.status=$2)
        AND ($3::date IS NULL OR (a.starts_at AT TIME ZONE 'Asia/Kolkata')::date=$3)`;
      const args = [filters?.doctorId ?? null, filters?.status ?? null, filters?.date ?? null];
      const total = Number((await db.query(`SELECT count(*)::int AS total FROM appointment a WHERE ${where}`, args)).rows[0].total);
      const items = (await db.query(`SELECT a.*,p.name AS patient_name,p.uhid AS patient_uhid,u.display_name AS doctor_name
        FROM appointment a JOIN patient p ON p.id=a.patient_id JOIN staff_user u ON u.id=a.doctor_id
        WHERE ${where} ORDER BY a.starts_at DESC,a.id LIMIT $4 OFFSET $5`, [...args,limit,offset])).rows;
      return { items,total,limit,offset };
    });
  }
  async audit(scope: Scope,limit=100,offset=0) {
    this.assertRole(scope,['admin','reception','doctor','billing']);
    return this.transaction(scope,async db => {
      const total = Number((await db.query('SELECT count(*)::int AS total FROM audit_event')).rows[0].total);
      const items = (await db.query('SELECT * FROM audit_event ORDER BY occurred_at DESC,id LIMIT $1 OFFSET $2',[limit,offset])).rows;
      return { items,total,limit,offset };
    });
  }
  async securityAudit(scope: Scope,limit=100,offset=0) {
    this.assertRole(scope,['admin']);
    return this.transaction(scope,async db => {
      const total = Number((await db.query('SELECT count(*)::int AS total FROM security_audit_event')).rows[0].total);
      const items = (await db.query('SELECT * FROM security_audit_event ORDER BY occurred_at DESC,id LIMIT $1 OFFSET $2',[limit,offset])).rows;
      return { items,total,limit,offset };
    });
  }
  async receivePharmacyStock(scope: Scope,input: z.infer<typeof labOrderImport.pharmacyStockReceiptInput>,key: string,requestId: string) {
    return this.mutate(scope,'PHARMACY_STOCK_RECEIVED',key,input,requestId,async db => {
      const today=(await db.query("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d")).rows[0].d as string;
      if (input.expiry_date <= today) throw new UnprocessableEntityException('Expired or same-day-expiry stock cannot be received');
      const item = (await db.query('SELECT id FROM pharmacy_item WHERE tenant_id=$1 AND sku=$2 AND active',[scope.tenant_id,input.sku])).rows[0] as {id:string}|undefined;
      if (!item) throw new NotFoundException('Active pharmacy SKU not found');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`receipt:${scope.tenant_id}:${scope.branch_id}:${item.id}:${input.batch_no}`]);
      let batch = (await db.query(`SELECT * FROM pharmacy_batch WHERE tenant_id=$1 AND branch_id=$2 AND item_id=$3 AND batch_no=$4 FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,item.id,input.batch_no])).rows[0] as {id:string;expiry_date:string;mrp_paise:number;purchase_paise:number;qty_on_hand:number}|undefined;
      if (batch && (String(batch.expiry_date).slice(0,10)!==input.expiry_date || Number(batch.mrp_paise)!==input.mrp_paise || Number(batch.purchase_paise)!==input.purchase_paise)) {
        throw new ConflictException('Batch already exists with different expiry or cost details');
      }
      if (batch) {
        batch = (await db.query(`UPDATE pharmacy_batch SET qty_on_hand=qty_on_hand+$1 WHERE tenant_id=$2 AND id=$3 RETURNING *`,[input.quantity,scope.tenant_id,batch.id])).rows[0];
      } else {
        batch = (await db.query(`INSERT INTO pharmacy_batch(id,tenant_id,branch_id,item_id,batch_no,expiry_date,mrp_paise,purchase_paise,qty_on_hand)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[randomUUID(),scope.tenant_id,scope.branch_id,item.id,input.batch_no,input.expiry_date,input.mrp_paise,input.purchase_paise,input.quantity])).rows[0];
      }
      if (!batch) throw new Error('Stock receipt did not persist a batch');
      await db.query(`INSERT INTO stock_ledger(id,tenant_id,branch_id,batch_id,delta_qty,reason,ref_id) VALUES($1,$2,$3,$4,$5,'RECEIPT',$6)`,
        [randomUUID(),scope.tenant_id,scope.branch_id,batch.id,input.quantity,batch.id]);
      return batch;
    });
  }
  private async mutate<T>(scope: Scope,operation: string,key: string,payload: unknown,requestId: string,fn: (db: PoolClient) => Promise<T & {id: string}>) {
    return this.transaction(scope,async db => {
      const current = (await db.query('SELECT role FROM membership WHERE tenant_id=$1 AND branch_id=$2 AND user_id=$3',[scope.tenant_id,scope.branch_id,scope.user_id])).rows[0];
      const role = current?.role ?? scope.role;
      const allowed = PERMISSIONS[operation];
      if (!allowed || !allowed.includes(role)) {
        await this.recordSecurityEvent({
          tenant_id: scope.tenant_id,
          branch_id: scope.branch_id,
          actor_id: scope.user_id,
          actor_role: role,
          event_type: 'RBAC_DENIED',
          details: { operation },
          request_id: requestId,
        });
        throw new ForbiddenException(`${operation} is not permitted for role ${role}`);
      }
      const values = [scope.tenant_id,scope.branch_id,scope.user_id,operation,key];
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[values.join(':')]);
      const hash = digest(JSON.stringify(payload));
      const existing = await db.query('SELECT payload_hash,response FROM idempotency_result WHERE tenant_id=$1 AND branch_id=$2 AND actor_id=$3 AND operation=$4 AND key=$5',values);
      if (existing.rowCount) {
        if (existing.rows[0].payload_hash !== hash) throw new ConflictException('Idempotency key already used for another payload');
        return existing.rows[0].response;
      }
      const moduleKey=moduleForOperation(operation);
      if(moduleKey) {
        const enabled=(await db.query(`SELECT enabled FROM branch_module_config
          WHERE tenant_id=$1 AND branch_id=$2 AND module_key=$3`,[scope.tenant_id,scope.branch_id,moduleKey])).rows[0] as {enabled:boolean}|undefined;
        if(enabled?.enabled===false) throw new ForbiddenException(`${moduleKey} is disabled for this branch`);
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
  async updatePatient(scope: Scope,id: string,input: z.infer<typeof patientUpdateInput>,key: string,requestId: string) {
    return this.mutate(scope,'PATIENT_UPDATED',key,{id,...input},requestId,async db => {
      const existing = (await db.query('SELECT * FROM patient WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if (!existing) throw new NotFoundException();
      const hydrated = await this.decryptPatientPii(db,scope.tenant_id,existing);
      const name = input.name ?? hydrated.name;
      const gender = input.gender ?? hydrated.gender;
      const dob = input.dob !== undefined ? input.dob : hydrated.dob;
      const dobPrecision = dob === null ? null : (input.dob_precision !== undefined ? input.dob_precision : (hydrated.dob_precision ?? 'EXACT'));
      const phone = input.phone !== undefined ? input.phone : hydrated.phone;
      const abha = input.abha !== undefined ? input.abha : hydrated.abha;
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const phoneCipher = phone ? encryptPhi(dek,scope.tenant_id,phone,phiAad(scope.tenant_id,'patient',id,'phone',keyVersion),keyVersion) : null;
      const phoneHmac = phone ? hmacBlindIndex(dek,scope.tenant_id,'phone',phone) : null;
      const abhaCipher = abha ? encryptPhi(dek,scope.tenant_id,abha,phiAad(scope.tenant_id,'patient',id,'abha',keyVersion),keyVersion) : null;
      const abhaHmac = abha ? hmacBlindIndex(dek,scope.tenant_id,'abha',abha) : null;
      const updated = (await db.query(
        `UPDATE patient SET name=$2,dob=$3,dob_precision=$4,gender=$5,phone_cipher=$6,phone_hmac=$7,abha_cipher=$8,abha_hmac=$9,pii_key_version=$10
         WHERE tenant_id=$1 AND id=$11 RETURNING *`,
        [scope.tenant_id,name,dob,dobPrecision,gender,phoneCipher,phoneHmac,abhaCipher,abhaHmac,keyVersion,id],
      )).rows[0];
      return this.decryptPatientPii(db,scope.tenant_id,updated);
    });
  }
  async book(scope: Scope,input: z.infer<typeof appointmentInput>,key: string,requestId: string) {
    return this.mutate(scope,'APPOINTMENT_BOOKED',key,input,requestId,async db => {
      if (!(await db.query('SELECT 1 FROM patient WHERE id=$1',[input.patientId])).rowCount) throw new NotFoundException();
      const member = await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,[scope.tenant_id,scope.branch_id,input.doctorId]);
      if (!member.rowCount) throw new NotFoundException();
      return (await db.query('INSERT INTO appointment(id,tenant_id,branch_id,patient_id,doctor_id,starts_at,ends_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [randomUUID(),scope.tenant_id,scope.branch_id,input.patientId,input.doctorId,input.startsAt,input.endsAt])).rows[0];
    });
  }
  async rescheduleAppointment(scope: Scope,id: string,input: z.infer<typeof rescheduleAppointmentInput>,key: string,requestId: string) {
    return this.mutate(scope,'APPOINTMENT_RESCHEDULED',key,{id,...input},requestId,async db => {
      const appt = (await db.query('SELECT * FROM appointment WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if (!appt) throw new NotFoundException('Appointment not found');
      if (appt.status !== 'BOOKED') throw new ConflictException('Only booked appointments can be rescheduled');
      const doctorId = input.doctorId ?? appt.doctor_id;
      const member = await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,
        [scope.tenant_id,scope.branch_id,doctorId]);
      if (!member.rowCount) throw new NotFoundException('Doctor not available at this branch');
      return (await db.query(
        `UPDATE appointment SET doctor_id=$2,starts_at=$3,ends_at=$4 WHERE id=$1 RETURNING *`,
        [id,doctorId,input.startsAt,input.endsAt],
      )).rows[0];
    });
  }
  async cancelAppointment(scope: Scope,id: string,key: string,requestId: string) {
    return this.mutate(scope,'APPOINTMENT_CANCELLED',key,{id},requestId,async db => {
      const appt = (await db.query('SELECT * FROM appointment WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if (!appt) throw new NotFoundException('Appointment not found');
      if (appt.status !== 'BOOKED') throw new ConflictException('Appointment is already cancelled');
      const checkedIn = await db.query(`SELECT 1 FROM visit WHERE appointment_id=$1 AND state <> 'NO_SHOW' LIMIT 1`,[id]);
      if (checkedIn.rowCount) throw new ConflictException('Checked-in appointment cannot be cancelled');
      return (await db.query(`UPDATE appointment SET status='CANCELLED' WHERE id=$1 RETURNING *`,[id])).rows[0];
    });
  }
  async visits(scope: Scope,limit=100,offset=0,q?:string,state?:string,doctorId?:string) { return this.transaction(scope,async db => {
    const filter=q ? likeContains(q) : '';
    const where="service_date=(now() AT TIME ZONE 'Asia/Kolkata')::date AND ($1::text='' OR p.name ILIKE $1 ESCAPE '\\' OR p.uhid ILIKE $1 ESCAPE '\\') AND ($2::text IS NULL OR state=$2) AND ($3::uuid IS NULL OR doctor_id=$3)";
    const args=[filter,state ?? null,doctorId ?? null];
    const total=Number((await db.query(`SELECT count(*)::int AS total FROM visit v JOIN patient p ON p.id=v.patient_id WHERE ${where}`,args)).rows[0].total);
    const items=(await db.query(`SELECT v.id,v.patient_id,v.appointment_id,v.token_no,v.state,v.version,v.service_date,v.doctor_id,
      p.name AS patient_name,p.uhid,d.display_name AS doctor_name FROM visit v JOIN patient p ON p.id=v.patient_id
      LEFT JOIN staff_user d ON d.id=v.doctor_id WHERE ${where}
      ORDER BY v.token_no,v.id LIMIT $4 OFFSET $5`,[...args,limit,offset])).rows;
    return {items,total,limit,offset};
  }); }
  async analyticsOverview(scope: Scope) { return this.transaction(scope,async db => {
    const [patients,visits,appointments,labs,invoices,byType,byMethod,visitQueue,admissions,beds,labBacklog,criticalAlerts,staff]=await Promise.all([
      db.query('SELECT count(*)::int AS total FROM patient'),
      db.query("SELECT count(*)::int AS total FROM visit WHERE service_date=(now() AT TIME ZONE 'Asia/Kolkata')::date"),
      db.query("SELECT count(*)::int AS total FROM appointment WHERE starts_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AND starts_at < (date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata' AND status='BOOKED'"),
      db.query("SELECT count(*)::int AS total FROM lab_order WHERE created_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' AND created_at < (date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata'"),
      db.query("SELECT count(*) FILTER (WHERE status<>'VOIDED')::int AS total,COALESCE(sum(total_paise) FILTER (WHERE status IN ('FINALIZED','PARTIALLY_PAID','PAID')),0)::bigint AS billed_paise,COALESCE(sum(paid_paise) FILTER (WHERE status IN ('PARTIALLY_PAID','PAID')),0)::bigint AS collected_paise FROM invoice"),
      db.query(`SELECT invoice_type,count(*) FILTER (WHERE status<>'VOIDED')::int AS count,
        COALESCE(sum(total_paise) FILTER (WHERE status IN ('FINALIZED','PARTIALLY_PAID','PAID')),0)::bigint AS billed_paise,
        COALESCE(sum(paid_paise) FILTER (WHERE status IN ('PARTIALLY_PAID','PAID')),0)::bigint AS collected_paise
        FROM invoice GROUP BY invoice_type ORDER BY invoice_type`),
      db.query(`SELECT method,COALESCE(sum(amount_paise),0)::bigint AS total_paise FROM payment WHERE status='CAPTURED' GROUP BY method ORDER BY method`),
      db.query("SELECT count(*) FILTER (WHERE state IN ('CHECKED_IN','WAITING_DOCTOR'))::int AS waiting, count(*) FILTER (WHERE state='IN_CONSULT')::int AS in_consult FROM visit WHERE service_date=(now() AT TIME ZONE 'Asia/Kolkata')::date"),
      db.query("SELECT count(*)::int AS total FROM admission WHERE status IN ('ADMITTED','CLINICALLY_DISCHARGED','TPA_PENDING')"),
      db.query("SELECT count(*) FILTER (WHERE status='AVAILABLE')::int AS available, count(*) FILTER (WHERE status IN ('CLEANING','MAINTENANCE'))::int AS unavailable FROM bed"),
      db.query("SELECT count(*)::int AS total FROM lab_order WHERE status NOT IN ('VERIFIED','CANCELLED') AND tat_due_at < now()"),
      db.query("SELECT count(*)::int AS total FROM lab_critical_alert WHERE closed_at IS NULL"),
      db.query("SELECT count(*) FILTER (WHERE u.active)::int AS active, count(*) FILTER (WHERE NOT u.active)::int AS inactive FROM membership m JOIN staff_user u ON u.id=m.user_id"),
    ]);
    const billed = Number(invoices.rows[0].billed_paise);
    const collected = Number(invoices.rows[0].collected_paise);
    return {
      patients: patients.rows[0].total,
      visits_today: visits.rows[0].total,
      appointments_today: appointments.rows[0].total,
      lab_orders_today: labs.rows[0].total,
      invoices: invoices.rows[0].total,
      billed_paise: billed,
      collected_paise: collected,
      outstanding_paise: Math.max(0, billed - collected),
      patients_waiting: Number(visitQueue.rows[0].waiting),
      patients_in_consult: Number(visitQueue.rows[0].in_consult),
      active_admissions: Number(admissions.rows[0].total),
      beds_available: Number(beds.rows[0].available),
      beds_unavailable: Number(beds.rows[0].unavailable),
      overdue_lab_orders: Number(labBacklog.rows[0].total),
      open_critical_lab_alerts: Number(criticalAlerts.rows[0].total),
      active_staff: Number(staff.rows[0].active),
      inactive_staff: Number(staff.rows[0].inactive),
      revenue_by_type: byType.rows.map(r => ({
        invoice_type: r.invoice_type as string,
        count: Number(r.count),
        billed_paise: Number(r.billed_paise),
        collected_paise: Number(r.collected_paise),
      })),
      payments_by_method: byMethod.rows.map(r => ({
        method: r.method as string,
        total_paise: Number(r.total_paise),
      })),
    };
  }); }
  async adminStaff(scope: Scope) {
    this.assertRole(scope,['admin']);
    return this.transaction(scope,async db => (await db.query(
      `SELECT u.id,u.email,u.display_name,u.reg_no,u.active,m.role
       FROM membership m JOIN staff_user u ON u.id=m.user_id
       WHERE m.tenant_id=$1 AND m.branch_id=$2
       ORDER BY m.role,u.display_name`,
      [scope.tenant_id,scope.branch_id],
    )).rows);
  }
  async onboardStaff(
    scope: Scope,
    input: { email: string; display_name: string; password: string; role: 'reception' | 'doctor' | 'billing' | 'lab_tech' | 'pharmacist' | 'nurse'; reg_no?: string },
    key: string,
    requestId: string,
  ) {
    this.assertRole(scope,['admin']);
    return this.mutate(scope,'STAFF_ONBOARDED',key,{ email: input.email.toLowerCase(), display_name: input.display_name, role: input.role, reg_no: input.reg_no ?? null },requestId,async db => {
      const email = input.email.trim().toLowerCase();
      const existing = await db.query('SELECT id FROM staff_user WHERE email=$1',[email]);
      if (existing.rowCount) throw new ConflictException('A staff account with this email already exists');
      const userId = randomUUID();
      const salt = randomBytes(16).toString('hex');
      const derived = (await derive(input.password, salt, 64)) as Buffer;
      const hash = `${salt}:${derived.toString('hex')}`;
      const user = (await db.query(
        `INSERT INTO staff_user(id,email,display_name,password_hash,active,reg_no)
         VALUES($1,$2,$3,$4,true,$5) RETURNING id,email,display_name,reg_no,active`,
        [userId,email,input.display_name.trim(),hash,input.role === 'doctor' ? input.reg_no?.trim() || null : null],
      )).rows[0];
      await db.query(
        `INSERT INTO membership(tenant_id,branch_id,user_id,role) VALUES($1,$2,$3,$4)`,
        [scope.tenant_id,scope.branch_id,userId,input.role],
      );
      return { ...user, role: input.role };
    });
  }
  async updateStaff(scope: Scope,staffId: string,input: { active: boolean },key: string,requestId: string) {
    this.assertRole(scope,['admin']);
    return this.mutate(scope,'STAFF_UPDATED',key,{ staffId,...input },requestId,async db => {
      const member = (await db.query(
        `SELECT u.id,u.email,u.display_name,u.reg_no,u.active,m.role
         FROM membership m JOIN staff_user u ON u.id=m.user_id
         WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role <> 'admin'`,
        [scope.tenant_id,scope.branch_id,staffId],
      )).rows[0];
      if (!member) throw new NotFoundException('Staff member not found at this branch');
      const updated = (await db.query(
        `UPDATE staff_user SET active=$2 WHERE id=$1 RETURNING id,email,display_name,reg_no,active`,
        [staffId,input.active],
      )).rows[0];
      return { ...updated, role: member.role };
    });
  }
  async onboardDoctor(
    scope: Scope,
    input: { email: string; display_name: string; password: string; reg_no: string },
    key: string,
    requestId: string,
  ) {
    return this.mutate(scope,'DOCTOR_ONBOARDED',key,{ email: input.email.toLowerCase(), display_name: input.display_name, reg_no: input.reg_no },requestId,async db => {
      const email = input.email.trim().toLowerCase();
      const existing = await db.query('SELECT id FROM staff_user WHERE email=$1',[email]);
      if (existing.rowCount) throw new ConflictException('A staff account with this email already exists');
      const userId = randomUUID();
      const salt = randomBytes(16).toString('hex');
      const derived = (await derive(input.password, salt, 64)) as Buffer;
      const hash = `${salt}:${derived.toString('hex')}`;
      const user = (await db.query(
        `INSERT INTO staff_user(id,email,display_name,password_hash,active,reg_no)
         VALUES($1,$2,$3,$4,true,$5) RETURNING id,email,display_name,reg_no,active`,
        [userId,email,input.display_name.trim(),hash,input.reg_no.trim()],
      )).rows[0];
      await db.query(
        `INSERT INTO membership(tenant_id,branch_id,user_id,role) VALUES($1,$2,$3,'doctor')`,
        [scope.tenant_id,scope.branch_id,userId],
      );
      return { ...user, role: 'doctor' };
    });
  }
  async updateDoctor(
    scope: Scope,
    doctorId: string,
    input: { display_name?: string; reg_no?: string; active?: boolean },
    key: string,
    requestId: string,
  ) {
    return this.mutate(scope,'DOCTOR_UPDATED',key,{ doctorId, ...input },requestId,async db => {
      const member = (await db.query(
        `SELECT u.id,u.email,u.display_name,u.reg_no,u.active,m.role
         FROM membership m JOIN staff_user u ON u.id=m.user_id
         WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor'`,
        [scope.tenant_id,scope.branch_id,doctorId],
      )).rows[0];
      if (!member) throw new NotFoundException('Doctor not found at this branch');
      const updated = (await db.query(
        `UPDATE staff_user SET display_name=$2,reg_no=$3,active=$4 WHERE id=$1
         RETURNING id,email,display_name,reg_no,active`,
        [
          doctorId,
          input.display_name !== undefined ? input.display_name.trim() : member.display_name,
          input.reg_no !== undefined ? input.reg_no.trim() : member.reg_no,
          input.active !== undefined ? input.active : member.active,
        ],
      )).rows[0];
      return { ...updated, role: 'doctor' };
    });
  }
  async clinicConfig(scope: Scope) {
    return this.transaction(scope,async db => {
      const row = (await db.query(
        `SELECT legal_name,gstin,address,phone,upi_vpa,invoice_footer,default_slot_minutes,updated_at
         FROM clinic_config WHERE tenant_id=$1 AND branch_id=$2`,
        [scope.tenant_id,scope.branch_id],
      )).rows[0];
      if (row) return row;
      const meta = (await db.query('SELECT t.name AS clinic,b.name AS branch FROM tenant t JOIN branch b ON b.tenant_id=t.id WHERE b.id=$1',[scope.branch_id])).rows[0];
      return {
        legal_name: meta.clinic,
        gstin: null,
        address: meta.branch,
        phone: null,
        upi_vpa: process.env.UPI_VPA ?? 'sandbox@upi',
        invoice_footer: null,
        default_slot_minutes: 15,
        updated_at: null,
      };
    });
  }
  async updateClinicConfig(
    scope: Scope,
    input: { legal_name: string; gstin?: string | null; address?: string | null; phone?: string | null; upi_vpa: string; invoice_footer?: string | null; default_slot_minutes: number },
    key: string,
    requestId: string,
  ) {
    return this.mutate(scope,'CLINIC_CONFIG_UPDATED',key,input,requestId,async db => {
      const row = (await db.query(
        `INSERT INTO clinic_config(tenant_id,branch_id,legal_name,gstin,address,phone,upi_vpa,invoice_footer,default_slot_minutes,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
         ON CONFLICT(tenant_id,branch_id) DO UPDATE SET
           legal_name=EXCLUDED.legal_name,gstin=EXCLUDED.gstin,address=EXCLUDED.address,phone=EXCLUDED.phone,
           upi_vpa=EXCLUDED.upi_vpa,invoice_footer=EXCLUDED.invoice_footer,default_slot_minutes=EXCLUDED.default_slot_minutes,updated_at=now()
         RETURNING legal_name,gstin,address,phone,upi_vpa,invoice_footer,default_slot_minutes,updated_at`,
        [
          scope.tenant_id,
          scope.branch_id,
          input.legal_name.trim(),
          input.gstin?.trim() || null,
          input.address?.trim() || null,
          input.phone?.trim() || null,
          input.upi_vpa.trim(),
          input.invoice_footer?.trim() || null,
          input.default_slot_minutes,
        ],
      )).rows[0];
      return { id: scope.branch_id, ...row };
    });
  }
  async invoiceDetail(scope: Scope,invoiceId: string) {
    return this.transaction(scope,async db => {
      const invoice = (await db.query(
        `SELECT i.*,p.name AS patient_name,p.uhid,v.token_no
         FROM invoice i JOIN patient p ON p.id=i.patient_id LEFT JOIN visit v ON v.id=i.visit_id
         WHERE i.id=$1`,
        [invoiceId],
      )).rows[0];
      if (!invoice) throw new NotFoundException('Invoice not found');
      const lines = (await db.query(
        `SELECT id,service_code,description,sac_hsn,quantity,unit_price_paise,tax_rate_bps,line_subtotal_paise,line_tax_paise,line_total_paise
         FROM invoice_line WHERE invoice_id=$1 ORDER BY id`,
        [invoiceId],
      )).rows;
      const payments = (await db.query(
        `SELECT id,method,status,amount_paise,provider,provider_order_id,captured_at,created_at
         FROM payment WHERE invoice_id=$1 ORDER BY created_at`,
        [invoiceId],
      )).rows;
      return { ...invoice, lines, payments };
    });
  }
  async downloadInvoicePdf(scope: Scope,invoiceId: string) {
    return this.transaction(scope,async db => {
      const invoice = (await db.query(
        `SELECT i.*,p.name AS patient_name,p.uhid
         FROM invoice i JOIN patient p ON p.id=i.patient_id WHERE i.id=$1`,
        [invoiceId],
      )).rows[0];
      if (!invoice) throw new NotFoundException('Invoice not found');
      const lines = (await db.query(
        `SELECT service_code,description,sac_hsn,quantity,unit_price_paise,tax_rate_bps,line_subtotal_paise,line_tax_paise,line_total_paise
         FROM invoice_line WHERE invoice_id=$1 ORDER BY id`,
        [invoiceId],
      )).rows;
      const branchMeta = (await db.query('SELECT t.name AS clinic,b.name AS branch FROM tenant t JOIN branch b ON b.tenant_id=t.id WHERE b.id=$1',[scope.branch_id])).rows[0];
      const cfg = (await db.query('SELECT legal_name,gstin,address,phone,invoice_footer FROM clinic_config WHERE tenant_id=$1 AND branch_id=$2',[scope.tenant_id,scope.branch_id])).rows[0];
      return renderInvoicePdf({
        clinic: {
          legal_name: cfg?.legal_name ?? branchMeta.clinic,
          branch: branchMeta.branch,
          gstin: cfg?.gstin ?? null,
          address: cfg?.address ?? null,
          phone: cfg?.phone ?? null,
          footer: cfg?.invoice_footer ?? null,
        },
        patient: { name: invoice.patient_name, uhid: invoice.uhid },
        invoice: {
          id: invoice.id,
          invoice_no: invoice.invoice_no,
          invoice_type: invoice.invoice_type ?? 'OPD',
          status: invoice.status,
          subtotal_paise: Number(invoice.subtotal_paise),
          tax_paise: Number(invoice.tax_paise),
          total_paise: Number(invoice.total_paise),
          paid_paise: Number(invoice.paid_paise),
          finalized_at: invoice.finalized_at ? new Date(invoice.finalized_at).toISOString() : null,
        },
        lines: lines.map(l => ({
          service_code: l.service_code,
          description: l.description,
          sac_hsn: l.sac_hsn,
          quantity: Number(l.quantity),
          unit_price_paise: Number(l.unit_price_paise),
          tax_rate_bps: Number(l.tax_rate_bps),
          line_subtotal_paise: Number(l.line_subtotal_paise),
          line_tax_paise: Number(l.line_tax_paise),
          line_total_paise: Number(l.line_total_paise),
        })),
      });
    });
  }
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
  async patientTimeline(scope: Scope,patientId: string) {
    this.assertRole(scope,['doctor','admin','nurse']);
    return this.transaction(scope,async db => {
      const patientRow = (await db.query('SELECT id,uhid,name,dob,gender,abha_verified FROM patient WHERE id=$1',[patientId])).rows[0];
      if (!patientRow) throw new NotFoundException('Patient not found');
      const visits = (await db.query(
        `SELECT v.id,v.service_date,v.token_no,v.state,v.created_at,u.display_name AS doctor_name,
                d.id AS document_id,d.status AS document_status,d.signed_version_id,
                ver.id AS version_id,ver.content AS version_content,ver.signed_at
         FROM visit v
         LEFT JOIN staff_user u ON u.id=v.doctor_id
         LEFT JOIN clinical_document d ON d.visit_id=v.id
         LEFT JOIN clinical_document_version ver ON ver.id=d.signed_version_id
         WHERE v.patient_id=$1
         ORDER BY v.service_date DESC,v.created_at DESC LIMIT 30`,
        [patientId],
      )).rows;
      const hydratedVisits = [];
      for (const v of visits) {
        let clinical: Record<string,unknown> | null = null;
        if (v.version_id && v.version_content) {
          clinical = await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',v.version_id,'content',v.version_content);
        }
        hydratedVisits.push({
          id: v.id,
          service_date: v.service_date,
          token_no: v.token_no,
          state: v.state,
          doctor_name: v.doctor_name,
          signed_at: v.signed_at,
          clinical,
        });
      }
      const labOrders = (await db.query(
        `SELECT o.id,o.visit_id,o.status,o.created_at,t.code AS test_code,t.name AS test_name,t.unit,t.ref_range_text,
                r.result_value,r.result_text,r.is_critical,r.verified_at
         FROM lab_order o
         JOIN lab_test_catalog t ON t.tenant_id=o.tenant_id AND t.code=o.test_code
         LEFT JOIN lab_result r ON r.order_id=o.id
         WHERE o.patient_id=$1
         ORDER BY o.created_at DESC LIMIT 30`,
        [patientId],
      )).rows;
      const admissions = (await db.query(
        `SELECT a.id,a.status,a.admission_reason,a.admitted_at,a.discharged_at,w.name AS ward_name,b.bed_code
         FROM admission a
         JOIN bed b ON b.id=a.current_bed_id
         JOIN ward w ON w.id=b.ward_id
         WHERE a.patient_id=$1
         ORDER BY a.admitted_at DESC LIMIT 10`,
        [patientId],
      )).rows;
      return { patient: patientRow, visits: hydratedVisits, lab_orders: labOrders, admissions };
    });
  }
  async visitFhirBundle(scope: Scope,visitId: string): Promise<FhirBundle> {
    this.assertRole(scope,['doctor','admin','nurse']);
    return this.transaction(scope,async db => {
      const visit = (await db.query(
        `SELECT v.*,p.id AS p_id,p.name AS p_name,p.dob AS p_dob,p.gender AS p_gender,
                d.display_name AS doctor_name,d.reg_no AS doctor_reg_no
         FROM visit v
         JOIN patient p ON p.id=v.patient_id
         LEFT JOIN staff_user d ON d.id=v.doctor_id
         WHERE v.id=$1`,
        [visitId],
      )).rows[0];
      if (!visit) throw new NotFoundException('Visit not found');
      const doc = (await db.query('SELECT id,status,current_version,signed_version_id FROM clinical_document WHERE visit_id=$1',[visitId])).rows[0];
      let content: Record<string,unknown> = {};
      if (doc && doc.current_version > 0) {
        const ver = (await db.query('SELECT id,content,signed FROM clinical_document_version WHERE document_id=$1 AND version=$2',[doc.id,doc.current_version])).rows[0];
        if (ver && (ver.signed || (scope.role === 'doctor' && visit.doctor_id === scope.user_id))) {
          content = await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',ver.id,'content',ver.content);
        }
      }
      const fhirPatient = toFhirPatient({ id: visit.p_id, name: visit.p_name, dob: visit.p_dob, gender: visit.p_gender });
      const entries: NonNullable<FhirBundle['entry']> = [
        { fullUrl: `Patient/${visit.p_id}`, resource: fhirPatient },
        {
          fullUrl: `Encounter/${visit.id}`,
          resource: {
            resourceType: 'Encounter',
            id: visit.id,
            status: visit.state === 'COMPLETED' ? 'finished' : visit.state === 'IN_CONSULT' ? 'in-progress' : 'arrived',
            class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' },
            subject: { reference: `Patient/${visit.p_id}`, display: visit.p_name },
            ...(visit.doctor_id ? { participant: [{ individual: { reference: `Practitioner/${visit.doctor_id}`, display: visit.doctor_name ?? undefined } }] } : {}),
          },
        },
      ];
      if (visit.doctor_id) {
        entries.push({
          fullUrl: `Practitioner/${visit.doctor_id}`,
          resource: {
            resourceType: 'Practitioner',
            id: visit.doctor_id,
            name: [{ text: visit.doctor_name ?? 'Doctor' }],
            ...(visit.doctor_reg_no ? { identifier: [{ system: 'https://www.nmc.org.in', value: visit.doctor_reg_no }] } : {}),
          },
        });
      }
      const observations = Array.isArray(content.observations) ? content.observations as Record<string,unknown>[] : [];
      observations.forEach((obs, idx) => {
        const val = typeof obs.value === 'string' ? obs.value : '';
        const unit = typeof obs.unit === 'string' ? obs.unit : '';
        const code = typeof obs.code === 'string' ? obs.code : 'vital-sign';
        entries.push({
          fullUrl: `urn:uuid:obs-${visit.id}-${idx + 1}`,
          resource: {
            resourceType: 'Observation',
            status: 'final',
            code: { text: code },
            subject: { reference: `Patient/${visit.p_id}` },
            encounter: { reference: `Encounter/${visit.id}` },
            valueString: unit ? `${val} ${unit}` : val,
          },
        });
      });
      const diagnoses = Array.isArray(content.diagnoses) ? content.diagnoses as Record<string,unknown>[] : [];
      diagnoses.forEach((diag, idx) => {
        const code = typeof diag.code === 'string' ? diag.code : '';
        const display = typeof diag.display === 'string' ? diag.display : code;
        const certainty = diag.certainty === 'CONFIRMED' ? 'confirmed' : 'provisional';
        entries.push({
          fullUrl: `urn:uuid:cond-${visit.id}-${idx + 1}`,
          resource: {
            resourceType: 'Condition',
            clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }] },
            verificationStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-ver-status', code: certainty }] },
            code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10', code, display }], text: display },
            subject: { reference: `Patient/${visit.p_id}` },
            encounter: { reference: `Encounter/${visit.id}` },
          },
        });
      });
      const medications = Array.isArray(content.medications) ? content.medications as Record<string,unknown>[] : [];
      medications.forEach((med, idx) => {
        const display = typeof med.display_name === 'string' ? med.display_name : 'Medication';
        const dosageText = [med.dose, med.frequency, med.duration, med.instructions].filter(v => typeof v === 'string' && v).join(', ');
        entries.push({
          fullUrl: `urn:uuid:medreq-${visit.id}-${idx + 1}`,
          resource: {
            resourceType: 'MedicationRequest',
            status: doc?.status === 'SIGNED' ? 'active' : 'draft',
            intent: 'order',
            medicationCodeableConcept: { text: display },
            subject: { reference: `Patient/${visit.p_id}` },
            encounter: { reference: `Encounter/${visit.id}` },
            ...(dosageText ? { dosageInstruction: [{ text: dosageText }] } : {}),
          },
        });
      });
      return { resourceType: 'Bundle', type: 'collection', timestamp: new Date().toISOString(), entry: entries };
    });
  }
  async checkIn(scope: Scope,input: z.infer<typeof checkInInput>,key: string,requestId: string) {
    return this.mutate(scope,'VISIT_CHECKED_IN',key,input,requestId,async db => {
      if (!(await db.query('SELECT 1 FROM patient WHERE id=$1',[input.patient_id])).rowCount) throw new NotFoundException();
      let assignedDoctorId = input.assigned_doctor_id ?? null;
      if (input.appointment_id) {
        const appointment = (await db.query('SELECT doctor_id,status FROM appointment WHERE id=$1 AND patient_id=$2',[input.appointment_id,input.patient_id])).rows[0] as { doctor_id: string; status: string } | undefined;
        if (!appointment) throw new NotFoundException('Appointment not found for this patient');
        if (appointment.status !== 'BOOKED') throw new ConflictException('Cancelled appointment cannot be checked in');
        assignedDoctorId = assignedDoctorId ?? appointment.doctor_id;
      }
      if (assignedDoctorId) {
        const member = await db.query(`SELECT 1 FROM membership m JOIN staff_user u ON u.id=m.user_id
          WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND u.active`,[scope.tenant_id,scope.branch_id,assignedDoctorId]);
        if (!member.rowCount) throw new NotFoundException('Doctor not available at this branch');
      }
      const serviceDate = (await db.query(`SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d`)).rows[0].d;
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`token:${scope.tenant_id}:${scope.branch_id}:${serviceDate}`]);
      const tokenNo = (await db.query('SELECT COALESCE(MAX(token_no),0)+1 AS n FROM visit WHERE tenant_id=$1 AND branch_id=$2 AND service_date=$3',
        [scope.tenant_id,scope.branch_id,serviceDate])).rows[0].n;
      const state = assignedDoctorId ? 'WAITING_DOCTOR' : 'CHECKED_IN';
      return (await db.query(`INSERT INTO visit(id,tenant_id,branch_id,patient_id,doctor_id,appointment_id,service_date,token_no,state)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [randomUUID(),scope.tenant_id,scope.branch_id,input.patient_id,assignedDoctorId,input.appointment_id ?? null,serviceDate,tokenNo,state])).rows[0];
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
  async invoices(scope: Scope,limit=100,offset=0) { return this.transaction(scope,async db => {
    const total=Number((await db.query('SELECT count(*)::int AS total FROM invoice')).rows[0].total);
    const items=(await db.query(`SELECT i.id,i.visit_id,i.admission_id,i.invoice_type,i.status,i.invoice_no,i.subtotal_paise,i.tax_paise,i.total_paise,i.paid_paise,i.version,i.created_at,i.finalized_at,
       p.name AS patient_name,p.uhid,v.token_no
     FROM invoice i JOIN patient p ON p.id=i.patient_id LEFT JOIN visit v ON v.id=i.visit_id
     ORDER BY i.created_at DESC,i.id LIMIT $1 OFFSET $2`,[limit,offset])).rows;
    return {items,total,limit,offset};
  }); }
  private async settleAdmissionIfPaid(db: PoolClient,tenantId: string,invoice: { admission_id?: string | null; invoice_type?: string },nextStatus: string) {
    if (nextStatus !== 'PAID' || !invoice.admission_id || invoice.invoice_type !== 'IPD') return;
    const adm = (await db.query(`SELECT id,current_bed_id,status,clinically_discharged_at FROM admission
      WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenantId,invoice.admission_id])).rows[0] as
      { id: string; current_bed_id: string; status: string; clinically_discharged_at: Date | null } | undefined;
    if (!adm || !['CLINICALLY_DISCHARGED','TPA_PENDING'].includes(adm.status)) return;
    const hasCashlessClaim=Number((await db.query(`SELECT 1 FROM tpa_claim_ledger WHERE tenant_id=$1 AND admission_id=$2
      AND status IN ('SUBMITTED','PREAUTH_APPROVED','QUERY','APPROVED','PARTIAL','SETTLED') LIMIT 1`,[tenantId,adm.id])).rowCount ?? 0)>0;
    const settledAt = adm.clinically_discharged_at ?? new Date();
    await db.query(`UPDATE admission_bed_stay SET ended_at=COALESCE(ended_at,$3)
      WHERE tenant_id=$1 AND admission_id=$2 AND ended_at IS NULL`,[tenantId,adm.id,settledAt]);
    const nextAdmissionStatus=hasCashlessClaim?'BILL_SETTLED':'DISCHARGED';
    await db.query(`UPDATE admission SET status=$3,discharged_at=CASE WHEN $3='DISCHARGED' THEN now() ELSE discharged_at END,version=version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2`,[tenantId,adm.id,nextAdmissionStatus]);
    if (!hasCashlessClaim) await db.query(`UPDATE bed SET status='CLEANING',version=version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND status='OCCUPIED'`,[tenantId,adm.current_bed_id]);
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
      const cfg = (await db.query('SELECT upi_vpa,legal_name FROM clinic_config WHERE tenant_id=$1 AND branch_id=$2',[scope.tenant_id,scope.branch_id])).rows[0] as { upi_vpa: string; legal_name: string } | undefined;
      const vpa = cfg?.upi_vpa ?? process.env.UPI_VPA ?? 'sandbox@upi';
      const payeeName = cfg?.legal_name ?? 'Clinic (sandbox)';
      const upi = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(payeeName)}&am=${(balance / 100).toFixed(2)}&cu=INR&tr=${encodeURIComponent(orderId)}`;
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
  async labOrders(scope: Scope,patientId?: string,limit=100,offset=0) {
    return this.transaction(scope,async db => {
      const total=Number((await db.query('SELECT count(*)::int AS total FROM lab_order WHERE ($1::uuid IS NULL OR patient_id=$1)',[patientId ?? null])).rows[0].total);
      const rows = (await db.query(`SELECT o.*,c.name AS test_name,c.unit,c.tat_target_minutes,c.critical_low,c.critical_high,c.ref_range_text,c.loinc_code,p.name AS patient_name,
          r.id AS result_id,r.status AS result_status,r.result_value,r.result_text,r.is_critical,r.verified_at
        FROM lab_order o JOIN lab_test_catalog c ON c.tenant_id=o.tenant_id AND c.code=o.test_code
        JOIN patient p ON p.tenant_id=o.tenant_id AND p.id=o.patient_id
        LEFT JOIN lab_result r ON r.tenant_id=o.tenant_id AND r.order_id=o.id
        WHERE ($1::uuid IS NULL OR o.patient_id=$1) ORDER BY o.created_at DESC,o.id LIMIT $2 OFFSET $3`,[patientId ?? null,limit,offset])).rows;
      const current = (await db.query('SELECT now() AS moment')).rows[0].moment as Date;
      const out = [];
      for (const row of rows) {
        out.push({
          ...row,
          result_text: row.result_id ? await this.decryptStoredText(db,scope.tenant_id,'lab_result',row.result_id,'result_text',row.result_text) : null,
          range_flag: row.result_id ? computeLabRangeFlag(row.result_value,row.ref_range_text,row.critical_low,row.critical_high) : null,
          sla: row.status === 'ORDERED' || !row.collected_at ? null
            : labSlaStatus(new Date(row.collected_at).toISOString(),row.tat_target_minutes,new Date(current).toISOString()),
        });
      }
      return {items:out,total,limit,offset};
    });
  }
  async downloadLabReportPdf(scope: Scope,orderId: string) {
    return this.transaction(scope,async db => {
      const row = (await db.query(
        `SELECT o.id,o.test_code,o.sample_barcode,o.collected_at,
                c.name AS test_name,c.loinc_code,c.sample_type,c.unit AS catalog_unit,c.ref_range_text,c.critical_low,c.critical_high,
                p.name AS patient_name,p.uhid,p.gender,p.dob,
                r.id AS result_id,r.status AS result_status,r.result_value,r.result_text,r.unit AS result_unit,r.is_critical,r.verified_at,
                u.display_name AS verifier_name,u.reg_no AS verifier_reg_no
         FROM lab_order o
         JOIN lab_test_catalog c ON c.tenant_id=o.tenant_id AND c.code=o.test_code
         JOIN patient p ON p.tenant_id=o.tenant_id AND p.id=o.patient_id
         LEFT JOIN lab_result r ON r.tenant_id=o.tenant_id AND r.order_id=o.id
         LEFT JOIN staff_user u ON u.id=r.verified_by
         WHERE o.tenant_id=$1 AND o.branch_id=$2 AND o.id=$3`,
        [scope.tenant_id,scope.branch_id,orderId],
      )).rows[0];
      if (!row) throw new NotFoundException('Lab order not found');
      if (!row.result_id) throw new ConflictException('No lab result has been recorded for this order yet');
      if (row.result_status !== 'VERIFIED' && !['doctor','lab_tech','admin'].includes(scope.role)) {
        throw new ConflictException('Preliminary lab drafts are only available to lab staff and doctors');
      }
      const clinic = (await db.query('SELECT t.name AS clinic,b.name AS branch FROM tenant t JOIN branch b ON b.tenant_id=t.id WHERE b.id=$1',[scope.branch_id])).rows[0];
      const decodedText = await this.decryptStoredText(db,scope.tenant_id,'lab_result',row.result_id,'result_text',row.result_text);
      const rangeFlag = computeLabRangeFlag(row.result_value,row.ref_range_text,row.critical_low,row.critical_high);
      return renderLabReportPdf({
        clinic: { clinic: clinic.clinic, branch: clinic.branch },
        patient: { name: row.patient_name, uhid: row.uhid, gender: row.gender, dob: row.dob },
        order: {
          id: row.id,
          test_code: row.test_code,
          test_name: row.test_name,
          loinc_code: row.loinc_code,
          sample_type: row.sample_type,
          sample_barcode: row.sample_barcode,
          collected_at: row.collected_at ? new Date(row.collected_at).toISOString() : null,
        },
        result: {
          status: row.result_status,
          result_value: row.result_value,
          result_text: decodedText,
          unit: row.result_unit ?? row.catalog_unit,
          ref_range_text: row.ref_range_text,
          range_flag: rangeFlag,
          is_critical: Boolean(row.is_critical),
          verified_at: row.verified_at ? new Date(row.verified_at).toISOString() : null,
        },
        verifier: { name: row.verifier_name ?? null, reg_no: row.verifier_reg_no ?? null },
      });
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
  async createPharmacyItem(scope: Scope,input: z.infer<typeof labOrderImport.pharmacyItemInput>,key: string,requestId: string) {
    return this.mutate(scope,'PHARMACY_ITEM_CREATED',key,input,requestId,async db => {
      const taxRule = await db.query('SELECT 1 FROM tax_rule WHERE tenant_id=$1 AND code=$2 LIMIT 1',[scope.tenant_id,input.tax_rule_code]);
      if (!taxRule.rowCount) throw new UnprocessableEntityException(`Unknown tax rule: ${input.tax_rule_code}`);
      return (await db.query(
        `INSERT INTO pharmacy_item(id,tenant_id,sku,generic_name,brand_name,hsn_code,tax_rule_code,schedule_class,reorder_level)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [randomUUID(),scope.tenant_id,input.sku,input.generic_name,input.brand_name,input.hsn_code,input.tax_rule_code,input.schedule_class,input.reorder_level],
      )).rows[0];
    });
  }
  async pharmacyStockLedger(scope: Scope,sku?: string) {
    this.assertRole(scope,['admin','pharmacist']);
    return this.transaction(scope,async db => (await db.query(
      `SELECT l.id,l.delta_qty,l.reason,l.ref_id,l.created_at,b.batch_no,i.sku,i.brand_name
       FROM stock_ledger l
       JOIN pharmacy_batch b ON b.tenant_id=l.tenant_id AND b.id=l.batch_id
       JOIN pharmacy_item i ON i.tenant_id=b.tenant_id AND i.id=b.item_id
       WHERE ($1::text IS NULL OR i.sku=$1)
       ORDER BY l.created_at DESC,l.id DESC LIMIT 100`,
      [sku ?? null],
    )).rows);
  }
  async pharmacyPrescriptionForVisit(scope: Scope,visitId: string) {
    this.assertRole(scope,['admin','pharmacist']);
    return this.transaction(scope,async db => {
      const visit = (await db.query(
        `SELECT v.id,v.patient_id,v.token_no,v.teleconsult,p.name AS patient_name,p.uhid,u.display_name AS doctor_name,u.reg_no AS doctor_reg_no
         FROM visit v JOIN patient p ON p.id=v.patient_id LEFT JOIN staff_user u ON u.id=v.doctor_id WHERE v.id=$1`,
        [visitId],
      )).rows[0];
      if (!visit) throw new NotFoundException('Visit not found');
      const doc = (await db.query(
        `SELECT d.id,v.id AS version_id,v.content,v.signed_at
         FROM clinical_document d JOIN clinical_document_version v ON v.id=d.signed_version_id
         WHERE d.visit_id=$1 AND d.status='SIGNED'`,
        [visitId],
      )).rows[0];
      let medications: unknown[] = [];
      if (doc) {
        const content = await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',doc.version_id,'content',doc.content);
        medications = Array.isArray(content.medications) ? content.medications : [];
      }
      return { visit, signed: Boolean(doc), signed_at: doc?.signed_at ?? null, medications };
    });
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
      const partialItems: { sku: string; requested_quantity: number; dispensed_quantity: number; remaining_quantity: number }[] = [];
      const allowPartial = Boolean(input.allow_partial);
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
        let pickedResult: { picks: { batchId: string; quantity: number }[]; dispensedQuantity: number; remainingQuantity: number };
        try {
          pickedResult = allowPartial
            ? fefoPickBatchesPartial(batches,line.quantity,today,true)
            : { picks: fefoPickBatches(batches,line.quantity,today), dispensedQuantity: line.quantity, remainingQuantity: 0 };
        }
        catch (error: unknown) { throw new UnprocessableEntityException((error as Error).message); }
        const selected = pickedResult.picks;
        partialItems.push({
          sku: item.sku,
          requested_quantity: line.quantity,
          dispensed_quantity: pickedResult.dispensedQuantity,
          remaining_quantity: pickedResult.remainingQuantity,
        });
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
      const dispenseStatus = partialItems.some(p => p.remaining_quantity > 0) ? 'PARTIAL' : 'COMPLETE';
      return {
        ...dispense,
        picks,
        invoice_id: invoice.id,
        invoice_type: 'PHARMACY',
        subtotal_paise: subtotal,
        tax_paise: tax,
        total_paise: subtotal + tax,
        dispense_status: dispenseStatus,
        partial_items: partialItems,
      };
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
        WHERE i.invoice_type IN ('OPD','PHARMACY') AND i.status NOT IN ('DRAFT','PROVISIONAL','VOIDED')
          AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date=$1`,[date])).rows.map(r => ({ rateBps: r.tax_rate_bps, subtotalPaise: r.line_subtotal_paise, taxPaise: r.line_tax_paise }));
      const payments = (await db.query(`SELECT p.method,COALESCE(SUM(p.amount_paise),0)::int AS total FROM payment p
        JOIN invoice i ON i.id=p.invoice_id
        WHERE p.status='CAPTURED' AND (p.captured_at AT TIME ZONE 'Asia/Kolkata')::date=$1
          AND i.invoice_type IN ('OPD','PHARMACY') AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date=$1 GROUP BY p.method`,[date])).rows.map(r => ({ method: r.method, totalPaise: r.total }));
      const receipts = (await db.query(`SELECT i.invoice_no,p.method,COALESCE(SUM(p.amount_paise),0)::int AS total FROM payment p
        JOIN invoice i ON i.id=p.invoice_id
        WHERE p.status='CAPTURED' AND (p.captured_at AT TIME ZONE 'Asia/Kolkata')::date=$1
          AND i.invoice_type IN ('OPD','PHARMACY') AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date<$1
          AND i.status NOT IN ('DRAFT','PROVISIONAL','VOIDED') GROUP BY i.invoice_no,p.method`,[date])).rows.map(r => ({ invoiceNo: r.invoice_no, method: r.method, totalPaise: r.total }));
      const branch = (await db.query('SELECT code FROM branch WHERE id=$1',[scope.branch_id])).rows[0];
      const ipdInvoices=(await db.query(`SELECT i.id,i.invoice_no,i.total_paise,i.paid_paise,p.name AS patient_name
        FROM invoice i JOIN patient p ON p.id=i.patient_id WHERE i.tenant_id=$1 AND i.branch_id=$2 AND i.invoice_type='IPD'
          AND i.status NOT IN ('DRAFT','PROVISIONAL','VOIDED') AND (i.finalized_at AT TIME ZONE 'Asia/Kolkata')::date=$3
        ORDER BY i.invoice_no`,[scope.tenant_id,scope.branch_id,date])).rows;
      const ipdSales=[];
      for (const invoice of ipdInvoices) {
        const lines=(await db.query('SELECT tax_rate_bps,line_subtotal_paise,line_tax_paise FROM invoice_line WHERE tenant_id=$1 AND invoice_id=$2 ORDER BY id',
          [scope.tenant_id,invoice.id])).rows.map(line=>({rateBps:line.tax_rate_bps,subtotalPaise:line.line_subtotal_paise,taxPaise:line.line_tax_paise}));
        const captured=(await db.query(`SELECT method,COALESCE(SUM(amount_paise),0)::int AS total FROM payment
          WHERE tenant_id=$1 AND invoice_id=$2 AND status='CAPTURED' AND method NOT IN ('ADVANCE','TPA_CREDIT') GROUP BY method`,[scope.tenant_id,invoice.id])).rows;
        const advance=Number((await db.query(`SELECT COALESCE(SUM(amount_paise),0)::int AS total FROM payment
          WHERE tenant_id=$1 AND invoice_id=$2 AND status='CAPTURED' AND method='ADVANCE'`,[scope.tenant_id,invoice.id])).rows[0].total);
        const paymentTotal=captured.reduce((n,p)=>n+Number(p.total),0);
        const tpaRow=(await db.query(`SELECT COALESCE(SUM(approved_paise),0)::int AS total,MIN(insurer_name) AS insurer_name
          FROM tpa_claim_ledger WHERE tenant_id=$1 AND invoice_id=$2 AND status IN ('PREAUTH_APPROVED','APPROVED','PARTIAL','SETTLED')`,
          [scope.tenant_id,invoice.id])).rows[0];
        const tpaDue=Math.min(Number(tpaRow.total),Math.max(0,Number(invoice.total_paise)-advance-paymentTotal));
        ipdSales.push({invoiceNo:invoice.invoice_no,partyLedgerName:tpaRow.insurer_name ?? 'Sundry Debtors',date,tpaReceivablePaise:tpaDue,
          advanceAppliedPaise:advance,payments:captured.map(p=>({method:p.method,totalPaise:Number(p.total)})),
          patientSelfPayPaise:Math.max(0,Number(invoice.total_paise)-tpaDue-advance-paymentTotal),lines,
          narration:`IPD bill ${invoice.invoice_no} - ${invoice.patient_name}`});
      }
      const advances=(await db.query(`SELECT a.id,a.method,a.amount_paise,a.created_at,p.name AS patient_name
        FROM ipd_advance a JOIN patient p ON p.tenant_id=a.tenant_id AND p.id=a.patient_id
        WHERE a.tenant_id=$1 AND a.branch_id=$2 AND (a.created_at AT TIME ZONE 'Asia/Kolkata')::date=$3 ORDER BY a.created_at,a.id`,
        [scope.tenant_id,scope.branch_id,date])).rows.map(a=>({advanceId:a.id,patientName:a.patient_name,method:a.method,amountPaise:a.amount_paise,date}));
      const tpaSettlements=(await db.query(`SELECT c.invoice_id,i.invoice_no,c.insurer_name,c.net_settled_paise,c.tds_194j_paise,c.disallowed_paise,c.utr_no,c.updated_at
        FROM tpa_claim_ledger c JOIN invoice i ON i.tenant_id=c.tenant_id AND i.id=c.invoice_id
        WHERE c.tenant_id=$1 AND c.branch_id=$2 AND c.status='SETTLED' AND (c.updated_at AT TIME ZONE 'Asia/Kolkata')::date=$3
        ORDER BY c.updated_at,c.id`,[scope.tenant_id,scope.branch_id,date])).rows.map(c=>({invoiceNo:c.invoice_no,partyLedgerName:c.insurer_name,
          netSettledPaise:c.net_settled_paise,tds194jPaise:c.tds_194j_paise,disallowedPaise:c.disallowed_paise,utrNo:c.utr_no,date}));
      const tdsJournals=(await db.query(`SELECT p.base_fee_paise,p.tds_rate_bps,p.tds_paise,p.withholding_code,
          s.display_name AS doctor_name,i.invoice_no,p.created_at
        FROM doctor_payout p JOIN staff_user s ON s.id=p.doctor_id LEFT JOIN invoice i ON i.tenant_id=p.tenant_id AND i.id=p.invoice_id
        WHERE p.tenant_id=$1 AND p.branch_id=$2 AND (p.created_at AT TIME ZONE 'Asia/Kolkata')::date=$3 ORDER BY p.created_at,p.id`,
        [scope.tenant_id,scope.branch_id,date])).rows.map(p=>({doctorName:p.doctor_name,baseFeePaise:p.base_fee_paise,tdsRateBps:p.tds_rate_bps,
          tdsPaise:p.tds_paise,invoiceNo:p.invoice_no,date}));
      return buildTallyXml({ branchCode: branch.code, date, sales, payments, receipts, ipdSales, advances, tpaSettlements, tdsJournals });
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
    return (process.env.NODE_ENV === 'test' || process.env.DEV_OTP_ECHO === 'true') ? { ...row, dev_otp: otp } : { ...row };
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
  async refreshPatientSession(scope: PatientScope) {
    const db = await this.adminDb().connect();
    try {
      await db.query('BEGIN');
      const existing = (await db.query(
        `SELECT tenant_id,branch_id,patient_id,active_patient_id FROM patient_session WHERE token_hash=$1 AND expires_at>now() FOR UPDATE`,
        [scope.token_hash],
      )).rows[0];
      if (!existing) throw new UnauthorizedException();
      const token = randomBytes(32).toString('base64url');
      const inserted = (await db.query(
        `INSERT INTO patient_session(token_hash,tenant_id,branch_id,patient_id,active_patient_id,expires_at)
         VALUES($1,$2,$3,$4,$5,now()+interval '8 hours') RETURNING expires_at`,
        [digest(token), existing.tenant_id, existing.branch_id, existing.patient_id, existing.active_patient_id],
      )).rows[0];
      await db.query('DELETE FROM patient_session WHERE token_hash=$1', [scope.token_hash]);
      await db.query('COMMIT');
      return { token, expiresIn: 28800, expires_at: inserted.expires_at };
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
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
  async patientAppointments(scope: PatientScope) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => (await db.query(
      `SELECT a.id,a.starts_at,a.ends_at,a.status,u.display_name AS doctor_name,b.name AS branch_name,b.code AS branch_code
       FROM appointment a
       JOIN staff_user u ON u.id=a.doctor_id
       JOIN branch b ON b.id=a.branch_id
       WHERE a.tenant_id=$1 AND a.patient_id=$2
       ORDER BY a.starts_at DESC,a.id LIMIT 100`,
      [scope.tenant_id,patientId],
    )).rows);
  }
  async patientPrescriptions(scope: PatientScope) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => {
      const rows = (await db.query(
        `SELECT d.id AS document_id,d.visit_id,v.service_date,v.token_no,
                ver.id AS version_id,ver.version,ver.content,ver.signed_at,
                u.display_name AS doctor_name,u.reg_no AS doctor_reg_no
         FROM clinical_document d
         JOIN visit v ON v.id=d.visit_id
         JOIN clinical_document_version ver ON ver.id=d.signed_version_id
         JOIN staff_user u ON u.id=d.doctor_id
         WHERE d.tenant_id=$1 AND d.patient_id=$2 AND d.status='SIGNED' AND ver.signed=true
         ORDER BY ver.signed_at DESC,d.id LIMIT 50`,
        [scope.tenant_id,patientId],
      )).rows;
      const out = [];
      for (const row of rows) {
        const content = await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',row.version_id,'content',row.content);
        out.push({
          document_id: row.document_id,
          visit_id: row.visit_id,
          service_date: row.service_date,
          token_no: row.token_no,
          version: row.version,
          signed_at: row.signed_at,
          doctor_name: row.doctor_name,
          doctor_reg_no: row.doctor_reg_no,
          assessment: typeof content.assessment === 'string' ? content.assessment : null,
          diagnoses: Array.isArray(content.diagnoses) ? content.diagnoses : [],
          medications: Array.isArray(content.medications) ? content.medications : [],
          follow_up: content.follow_up ?? null,
        });
      }
      return out;
    });
  }
  async patientDownloadPrescriptionPdf(scope: PatientScope,documentId: string,version: number) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => {
      const doc = (await db.query(
        `SELECT d.id,d.status,d.doctor_id,p.name AS patient_name,p.uhid,p.gender,p.dob,u.display_name AS doctor_name,u.reg_no
         FROM clinical_document d JOIN patient p ON p.id=d.patient_id JOIN staff_user u ON u.id=d.doctor_id
         WHERE d.tenant_id=$1 AND d.patient_id=$2 AND d.id=$3 AND d.status='SIGNED'`,
        [scope.tenant_id,patientId,documentId],
      )).rows[0];
      if (!doc) throw new NotFoundException('Signed prescription not found');
      const ver = (await db.query(
        `SELECT id,version,content,content_hash,signed,signed_at FROM clinical_document_version
         WHERE document_id=$1 AND version=$2 AND signed=true`,
        [documentId,version],
      )).rows[0];
      if (!ver) throw new NotFoundException('Signed prescription version not found');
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
        signed: true,
        draft: false,
        signed_at: ver.signed_at ? new Date(ver.signed_at).toISOString() : null,
        content_hash: ver.content_hash,
        content: await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'clinical_document_version',ver.id,'content',ver.content),
        addenda: decodedAddenda,
      });
    });
  }
  async patientLabReports(scope: PatientScope) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => {
      const rows = (await db.query(
        `SELECT o.id,o.test_code,o.status,o.sample_barcode,o.collected_at,o.created_at,
                c.name AS test_name,c.unit AS catalog_unit,c.ref_range_text,c.critical_low,c.critical_high,
                r.id AS result_id,r.result_value,r.result_text,r.unit AS result_unit,r.is_critical,r.verified_at,
                u.display_name AS verified_by_name
         FROM lab_order o
         JOIN lab_test_catalog c ON c.tenant_id=o.tenant_id AND c.code=o.test_code
         JOIN lab_result r ON r.tenant_id=o.tenant_id AND r.order_id=o.id AND r.status='VERIFIED'
         LEFT JOIN staff_user u ON u.id=r.verified_by
         WHERE o.tenant_id=$1 AND o.patient_id=$2 AND o.status='VERIFIED'
         ORDER BY r.verified_at DESC,o.id LIMIT 50`,
        [scope.tenant_id,patientId],
      )).rows;
      const out = [];
      for (const row of rows) {
        out.push({
          id: row.id,
          test_code: row.test_code,
          test_name: row.test_name,
          status: row.status,
          sample_barcode: row.sample_barcode,
          result_value: row.result_value,
          result_text: await this.decryptStoredText(db,scope.tenant_id,'lab_result',row.result_id,'result_text',row.result_text),
          unit: row.result_unit ?? row.catalog_unit,
          ref_range_text: row.ref_range_text,
          range_flag: computeLabRangeFlag(row.result_value,row.ref_range_text,row.critical_low,row.critical_high),
          is_critical: Boolean(row.is_critical),
          verified_at: row.verified_at,
          verified_by_name: row.verified_by_name,
        });
      }
      return out;
    });
  }
  async patientDownloadLabReportPdf(scope: PatientScope,orderId: string) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => {
      const row = (await db.query(
        `SELECT o.id,o.test_code,o.sample_barcode,o.collected_at,
                c.name AS test_name,c.loinc_code,c.sample_type,c.unit AS catalog_unit,c.ref_range_text,c.critical_low,c.critical_high,
                p.name AS patient_name,p.uhid,p.gender,p.dob,
                r.id AS result_id,r.status AS result_status,r.result_value,r.result_text,r.unit AS result_unit,r.is_critical,r.verified_at,
                u.display_name AS verifier_name,u.reg_no AS verifier_reg_no
         FROM lab_order o
         JOIN lab_test_catalog c ON c.tenant_id=o.tenant_id AND c.code=o.test_code
         JOIN patient p ON p.tenant_id=o.tenant_id AND p.id=o.patient_id
         JOIN lab_result r ON r.tenant_id=o.tenant_id AND r.order_id=o.id AND r.status='VERIFIED'
         LEFT JOIN staff_user u ON u.id=r.verified_by
         WHERE o.tenant_id=$1 AND o.patient_id=$2 AND o.id=$3 AND o.status='VERIFIED'`,
        [scope.tenant_id,patientId,orderId],
      )).rows[0];
      if (!row) throw new NotFoundException('Verified lab report not found');
      const clinic = (await db.query('SELECT t.name AS clinic,b.name AS branch FROM tenant t JOIN branch b ON b.tenant_id=t.id WHERE b.id=$1',[scope.branch_id])).rows[0];
      const decodedText = await this.decryptStoredText(db,scope.tenant_id,'lab_result',row.result_id,'result_text',row.result_text);
      return renderLabReportPdf({
        clinic: { clinic: clinic.clinic, branch: clinic.branch },
        patient: { name: row.patient_name, uhid: row.uhid, gender: row.gender, dob: row.dob },
        order: {
          id: row.id,
          test_code: row.test_code,
          test_name: row.test_name,
          loinc_code: row.loinc_code,
          sample_type: row.sample_type,
          sample_barcode: row.sample_barcode,
          collected_at: row.collected_at ? new Date(row.collected_at).toISOString() : null,
        },
        result: {
          status: row.result_status,
          result_value: row.result_value,
          result_text: decodedText,
          unit: row.result_unit ?? row.catalog_unit,
          ref_range_text: row.ref_range_text,
          range_flag: computeLabRangeFlag(row.result_value,row.ref_range_text,row.critical_low,row.critical_high),
          is_critical: Boolean(row.is_critical),
          verified_at: row.verified_at ? new Date(row.verified_at).toISOString() : null,
        },
        verifier: { name: row.verifier_name ?? null, reg_no: row.verifier_reg_no ?? null },
      });
    });
  }
  async patientConsents(scope: PatientScope) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => (await db.query(
      `SELECT id,purpose,channel,language,active,consent_artefact_id,opt_in_at,withdrawn_at,created_at
       FROM consent_event WHERE tenant_id=$1 AND patient_id=$2
       ORDER BY created_at DESC,id DESC LIMIT 50`,
      [scope.tenant_id,patientId],
    )).rows);
  }
  async recordPatientPortalConsent(
    scope: PatientScope,
    input: { purpose: 'ABDM_M2' | 'RX_DELIVERY' | 'APPOINTMENT_REMINDER'; channel: 'ABDM' | 'WHATSAPP'; language: 'en' | 'hi' | 'mr'; active: boolean; consent_artefact_id?: string },
  ) {
    const patientId = scope.active_patient_id ?? scope.patient_id;
    return this.patientTransaction(scope,async db => (await db.query(
      `INSERT INTO consent_event(id,tenant_id,branch_id,patient_id,purpose,channel,language,active,consent_artefact_id,withdrawn_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $8 THEN NULL ELSE now() END) RETURNING *`,
      [randomUUID(),scope.tenant_id,scope.branch_id,patientId,input.purpose,input.channel,input.language,input.active,input.consent_artefact_id ?? null],
    )).rows[0]);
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
  async wardIndents(scope: Scope,admissionId: string) {
    this.assertRole(scope,['nurse','pharmacist','billing','admin']);
    return this.transaction(scope,async db => {
      const exists = await db.query('SELECT 1 FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',[scope.tenant_id,scope.branch_id,admissionId]);
      if (!exists.rowCount) throw new NotFoundException('Admission not found');
      return (await db.query(`SELECT w.*,i.sku,i.brand_name,
        COALESCE(jsonb_agg(jsonb_build_object('batch_id',l.batch_id,'quantity',l.quantity,'returned_qty',l.returned_qty,'unit_price_paise',l.unit_price_paise))
          FILTER (WHERE l.id IS NOT NULL),'[]'::jsonb) AS lines
        FROM ward_indent w JOIN pharmacy_item i ON i.id=w.item_id LEFT JOIN ward_indent_line l ON l.indent_id=w.id
        WHERE w.tenant_id=$1 AND w.branch_id=$2 AND w.admission_id=$3 GROUP BY w.id,i.sku,i.brand_name ORDER BY w.created_at,w.id`,
        [scope.tenant_id,scope.branch_id,admissionId])).rows;
    });
  }
  async tpaClaims(scope: Scope,admissionId: string) {
    this.assertRole(scope,['billing','admin','doctor']);
    return this.transaction(scope,async db => {
      const rows=(await db.query(`SELECT * FROM tpa_claim_ledger WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3 ORDER BY created_at,id`,
        [scope.tenant_id,scope.branch_id,admissionId])).rows;
      return Promise.all(rows.map(async row=>({ ...row,
        claim_bundle:await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'tpa_claim_ledger',row.id,'claim_bundle',row.claim_bundle),
        response_bundle:row.response_bundle ? await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'tpa_claim_ledger',row.id,'response_bundle',row.response_bundle) : null,
        payment_notice_bundle:row.payment_notice_bundle ? await this.openStoredPhi<Record<string,unknown>>(db,scope.tenant_id,'tpa_claim_ledger',row.id,'payment_notice_bundle',row.payment_notice_bundle) : null,
      })));
    });
  }
  async submitTpaClaim(scope: Scope,admissionId: string,input: z.infer<typeof import('../../packages/contracts/nhcx').tpaSubmitInput>,key: string,requestId: string) {
    this.assertRole(scope,['billing','admin']);
    return this.mutate(scope,'NHCX_CLAIM_SUBMITTED',key,{admissionId,...input},requestId,async db=>{
      const adm=(await db.query(`SELECT a.id,a.patient_id,a.status,p.name,p.gender,p.dob,t.name AS clinic,b.name AS branch,
          d.display_name AS doctor_name,d.reg_no
        FROM admission a JOIN patient p ON p.tenant_id=a.tenant_id AND p.id=a.patient_id
        JOIN tenant t ON t.id=a.tenant_id JOIN branch b ON b.tenant_id=a.tenant_id AND b.id=a.branch_id
        JOIN staff_user d ON d.id=a.doctor_id WHERE a.tenant_id=$1 AND a.branch_id=$2 AND a.id=$3 FOR UPDATE OF a`,
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as { id:string; patient_id:string; status:string; name:string; gender:string; dob:string|null; clinic:string; branch:string; doctor_name:string; reg_no:string|null }|undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (!['ADMITTED','CLINICALLY_DISCHARGED','TPA_PENDING'].includes(adm.status)) throw new ConflictException('Closed admissions cannot submit a claim');
      const invoice=(await db.query(`SELECT id,invoice_no,total_paise,status FROM invoice WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3
        AND invoice_type='IPD' AND status IN ('FINALIZED','PARTIALLY_PAID','PAID') ORDER BY finalized_at DESC LIMIT 1 FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as { id:string; invoice_no:string; total_paise:number; status:string }|undefined;
      if (!invoice) throw new ConflictException('A finalized IPD invoice is required before submitting this claim');
      const amount=input.claimed_paise ?? Number(invoice.total_paise);
      if (amount>Number(invoice.total_paise)) throw new UnprocessableEntityException('Claim amount cannot exceed the finalized IPD invoice');
      const billLines=(await db.query('SELECT service_code,description,quantity,unit_price_paise,line_total_paise FROM invoice_line WHERE tenant_id=$1 AND invoice_id=$2 ORDER BY id',
        [scope.tenant_id,invoice.id])).rows;
      const claimId=randomUUID();
      const bundle=buildNhcxClaimBundle({claimId,claimUse:input.claim_use,patientId:adm.patient_id,patientName:adm.name,
        patientGender:(['male','female','other','unknown'].includes(adm.gender)?adm.gender:'unknown') as 'male'|'female'|'other'|'unknown',
        patientDob:adm.dob,insurerName:input.insurer_name,providerName:`${adm.clinic} - ${adm.branch}`,
        policyNo:input.policy_no,admissionId,invoiceNo:invoice.invoice_no,claimedPaise:amount,
        practitionerName:adm.doctor_name,items:billLines.map((line,index)=>({sequence:index+1,code:line.service_code,description:line.description,
          quantity:Number(line.quantity),unitPricePaise:Number(line.unit_price_paise),netPaise:Number(line.line_total_paise)}))});
      const {dek,keyVersion}=await this.tenantDekInfo(db,scope.tenant_id);
      const sealed=sealPhi(dek,scope.tenant_id,bundle,phiAad(scope.tenant_id,'tpa_claim_ledger',claimId,'claim_bundle',keyVersion),keyVersion);
      const row=(await db.query(`INSERT INTO tpa_claim_ledger(id,tenant_id,branch_id,admission_id,invoice_id,insurer_name,policy_no,claim_use,fhir_claim_id,
          status,claimed_paise,claim_bundle,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'SUBMITTED',$10,$11,$12) RETURNING id,status,fhir_claim_id,claimed_paise,created_at`,
        [claimId,scope.tenant_id,scope.branch_id,admissionId,invoice.id,input.insurer_name,input.policy_no,input.claim_use,claimId,amount,JSON.stringify(sealed),scope.user_id])).rows[0];
      if (adm.status==='CLINICALLY_DISCHARGED') await db.query("UPDATE admission SET status='TPA_PENDING',version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",[scope.tenant_id,admissionId]);
      return {...row,claim_bundle:bundle};
    });
  }
  async adjudicateTpaClaim(scope: Scope,claimId: string,input: z.infer<typeof import('../../packages/contracts/nhcx').tpaAdjudicateInput>,key: string,requestId: string) {
    this.assertRole(scope,['billing','admin']);
    return this.mutate(scope,'NHCX_CLAIM_ADJUDICATED',key,{claimId,...input},requestId,async db=>{
      const claim=(await db.query(`SELECT c.*,a.patient_id,p.name FROM tpa_claim_ledger c
        JOIN admission a ON a.tenant_id=c.tenant_id AND a.branch_id=c.branch_id AND a.id=c.admission_id
        JOIN patient p ON p.tenant_id=a.tenant_id AND p.id=a.patient_id
        WHERE c.tenant_id=$1 AND c.branch_id=$2 AND c.id=$3 FOR UPDATE OF c`,[scope.tenant_id,scope.branch_id,claimId])).rows[0] as
        {id:string;status:string;claim_use:string;fhir_claim_id:string;insurer_name:string;claimed_paise:number;patient_id:string;name:string}|undefined;
      if (!claim) throw new NotFoundException('NHCX claim not found');
      if (!['SUBMITTED','PREAUTH_APPROVED','QUERY'].includes(claim.status)) throw new ConflictException('Claim is already adjudicated or settled');
      if (input.approved_paise+input.copay_paise+input.disallowed_paise>Number(claim.claimed_paise)) throw new UnprocessableEntityException('Adjudication amounts exceed claimed amount');
      const status=input.decision;
      const response=buildNhcxClaimResponse({responseId:randomUUID(),fhirClaimId:claim.fhir_claim_id,claimUse:claim.claim_use as 'preauthorization'|'claim',
        patientId:claim.patient_id,patientName:claim.name,insurerName:claim.insurer_name,outcome:status==='QUERY'?'partial':status==='REJECTED'?'error':'complete',
        statusDecision:status,claimedPaise:Number(claim.claimed_paise),approvedPaise:input.approved_paise,copayPaise:input.copay_paise,
        disallowedPaise:input.disallowed_paise,disposition:input.disposition,queryText:input.query_text});
      const {dek,keyVersion}=await this.tenantDekInfo(db,scope.tenant_id);
      const sealed=sealPhi(dek,scope.tenant_id,response,phiAad(scope.tenant_id,'tpa_claim_ledger',claimId,'response_bundle',keyVersion),keyVersion);
      const updated=(await db.query(`UPDATE tpa_claim_ledger SET status=$1,approved_paise=$2,copay_paise=$3,disallowed_paise=$4,
          response_bundle=$5,updated_at=now() WHERE tenant_id=$6 AND id=$7 RETURNING id,status,approved_paise,copay_paise,disallowed_paise`,
        [status,input.approved_paise,input.copay_paise,input.disallowed_paise,JSON.stringify(sealed),scope.tenant_id,claimId])).rows[0];
      return {...updated,response_bundle:response};
    });
  }
  async settleTpaClaim(scope: Scope,claimId: string,input: z.infer<typeof import('../../packages/contracts/nhcx').tpaSettleInput>,key: string,requestId: string) {
    this.assertRole(scope,['billing','admin']);
    return this.mutate(scope,'NHCX_CLAIM_SETTLED',key,{claimId,...input},requestId,async db=>{
      const claim=(await db.query(`SELECT c.*,a.patient_id,p.name,t.name AS clinic,b.name AS branch,i.total_paise,i.paid_paise
        FROM tpa_claim_ledger c JOIN admission a ON a.tenant_id=c.tenant_id AND a.branch_id=c.branch_id AND a.id=c.admission_id
        JOIN patient p ON p.tenant_id=a.tenant_id AND p.id=a.patient_id JOIN tenant t ON t.id=a.tenant_id
        JOIN branch b ON b.tenant_id=a.tenant_id AND b.id=a.branch_id JOIN invoice i ON i.tenant_id=c.tenant_id AND i.id=c.invoice_id
        WHERE c.tenant_id=$1 AND c.branch_id=$2 AND c.id=$3 FOR UPDATE OF c,i`,[scope.tenant_id,scope.branch_id,claimId])).rows[0] as
        {id:string;invoice_id:string;status:string;fhir_claim_id:string;insurer_name:string;claimed_paise:number;approved_paise:number;tds_194j_paise:number;patient_id:string;name:string;clinic:string;branch:string;total_paise:number;paid_paise:number}|undefined;
      if (!claim) throw new NotFoundException('NHCX claim not found');
      if (!['APPROVED','PARTIAL'].includes(claim.status)) throw new ConflictException('Only an approved claim can be settled');
      if (input.net_settled_paise+input.tds_194j_paise>Number(claim.approved_paise)) throw new UnprocessableEntityException('Settlement exceeds approved amount');
      const notice=buildNhcxPaymentNotice({noticeId:randomUUID(),fhirClaimId:claim.fhir_claim_id,insurerName:claim.insurer_name,
        providerName:`${claim.clinic} - ${claim.branch}`,utrNo:input.utr_no,approvedPaise:Number(claim.approved_paise),
        tds194jPaise:input.tds_194j_paise,netSettledPaise:input.net_settled_paise,paymentDate:input.settled_at?.slice(0,10)});
      const {dek,keyVersion}=await this.tenantDekInfo(db,scope.tenant_id);
      const sealed=sealPhi(dek,scope.tenant_id,notice,phiAad(scope.tenant_id,'tpa_claim_ledger',claimId,'payment_notice_bundle',keyVersion),keyVersion);
      await db.query(`UPDATE tpa_claim_ledger SET status='SETTLED',net_settled_paise=$1,tds_194j_paise=$2,utr_no=$3,
        payment_notice_bundle=$4,updated_at=COALESCE($5::timestamptz,now()) WHERE tenant_id=$6 AND id=$7`,
        [input.net_settled_paise,input.tds_194j_paise,input.utr_no,JSON.stringify(sealed),input.settled_at ?? null,scope.tenant_id,claimId]);
      const credit=input.net_settled_paise+input.tds_194j_paise;
      if (credit>Number(claim.total_paise)-Number(claim.paid_paise)) throw new UnprocessableEntityException('TPA credit exceeds the invoice balance; reconcile patient and insurer shares first');
      if (credit>0) {
        const paymentId=randomUUID();
        await db.query(`INSERT INTO payment(id,tenant_id,branch_id,invoice_id,method,status,amount_paise,captured_at,provider,provider_payment_id)
          VALUES($1,$2,$3,$4,'TPA_CREDIT','CAPTURED',$5,COALESCE($6::timestamptz,now()),'nhcx',$7)`,
          [paymentId,scope.tenant_id,scope.branch_id,claim.invoice_id,credit,input.settled_at ?? null,input.utr_no]);
        await db.query('INSERT INTO payment_allocation(id,tenant_id,branch_id,payment_id,invoice_id,amount_paise) VALUES($1,$2,$3,$4,$5,$6)',
          [randomUUID(),scope.tenant_id,scope.branch_id,paymentId,claim.invoice_id,credit]);
      }
      const paid=Math.min(Number(claim.total_paise),Number(claim.paid_paise)+credit);
      const invoiceStatus=paid>=Number(claim.total_paise)?'PAID':paid>0?'PARTIALLY_PAID':'FINALIZED';
      const invoice=(await db.query(`UPDATE invoice SET paid_paise=$1,status=$2,version=version+1,updated_at=now() WHERE tenant_id=$3 AND id=$4 RETURNING *`,
        [paid,invoiceStatus,scope.tenant_id,claim.invoice_id])).rows[0];
      await this.settleAdmissionIfPaid(db,scope.tenant_id,invoice,invoiceStatus);
      return {id:claimId,status:'SETTLED',utr_no:input.utr_no,net_settled_paise:input.net_settled_paise,tds_194j_paise:input.tds_194j_paise,
        payment_notice_bundle:notice,invoice};
    });
  }
  async completeDischarge(scope: Scope,admissionId: string,input: z.infer<typeof import('../../packages/contracts/nhcx').dischargeCompleteInput>,key: string,requestId: string) {
    this.assertRole(scope,['billing','admin','nurse']);
    return this.mutate(scope,'IPD_DISCHARGE_COMPLETED',key,{admissionId,...input},requestId,async db=>{
      const adm=(await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',[scope.tenant_id,scope.branch_id,admissionId])).rows[0] as
        {id:string;status:string;version:number;current_bed_id:string}|undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (adm.status!=='BILL_SETTLED') throw new ConflictException('Billing and cashless settlement must complete before physical discharge');
      if (adm.version!==input.expected_version) throw new ConflictException('Stale admission version');
      await db.query('UPDATE admission_bed_stay SET ended_at=COALESCE(ended_at,$3) WHERE tenant_id=$1 AND admission_id=$2 AND ended_at IS NULL',
        [scope.tenant_id,admissionId,input.discharged_at ?? new Date().toISOString()]);
      const updated=(await db.query(`UPDATE admission SET status='DISCHARGED',discharged_at=COALESCE($1::timestamptz,now()),version=version+1,updated_at=now()
        WHERE tenant_id=$2 AND branch_id=$3 AND id=$4 RETURNING *`,[input.discharged_at ?? null,scope.tenant_id,scope.branch_id,admissionId])).rows[0];
      await db.query("UPDATE bed SET status='CLEANING',version=version+1,updated_at=now() WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 AND status='OCCUPIED'",
        [scope.tenant_id,scope.branch_id,adm.current_bed_id]);
      return updated;
    });
  }
  async issueWardIndent(scope: Scope,admissionId: string,input: z.infer<typeof wardIndentInput>,key: string,requestId: string) {
    this.assertRole(scope,['nurse','pharmacist','admin']);
    return this.mutate(scope,'IPD_WARD_INDENT_ISSUED',key,{admissionId,...input},requestId,async db => {
      const adm = (await db.query(`SELECT id,patient_id,status FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as { id:string; patient_id:string; status:string } | undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (adm.status !== 'ADMITTED') throw new ConflictException('Ward stock can only be issued to an active admission');
      const item = (await db.query('SELECT id FROM pharmacy_item WHERE tenant_id=$1 AND sku=$2 AND active',[scope.tenant_id,input.sku])).rows[0] as { id:string } | undefined;
      if (!item) throw new UnprocessableEntityException('Unknown pharmacy SKU');
      const indentId = randomUUID();
      await db.query(`INSERT INTO ward_indent(id,tenant_id,branch_id,admission_id,patient_id,item_id,quantity,status,requested_by,issued_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,'REQUESTED',$8,$8)`,
        [indentId,scope.tenant_id,scope.branch_id,admissionId,adm.patient_id,item.id,input.quantity,scope.user_id]);
      const batches = (await db.query(`SELECT id,expiry_date::text AS "expiryDate",qty_on_hand AS "qtyOnHand",quarantined
        FROM pharmacy_batch WHERE tenant_id=$1 AND branch_id=$2 AND item_id=$3 ORDER BY expiry_date,id FOR UPDATE`,
        [scope.tenant_id,scope.branch_id,item.id])).rows as { id:string; expiryDate:string; qtyOnHand:number; quarantined:boolean }[];
      const today = (await db.query("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS d")).rows[0].d as string;
      let picks;
      try { picks = fefoPickBatches(batches.map(b => ({ id:b.id, expiryDate:b.expiryDate, qtyOnHand:b.qtyOnHand, quarantined:b.quarantined })),input.quantity,today); }
      catch (error) { throw new UnprocessableEntityException(error instanceof Error ? error.message : 'Insufficient sellable stock'); }
      const lines = [];
      for (const pick of picks) {
        const batch = batches.find(b => b.id === pick.batchId)!;
        const price = (await db.query('SELECT mrp_paise FROM pharmacy_batch WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',[scope.tenant_id,scope.branch_id,batch.id])).rows[0].mrp_paise as number;
        lines.push((await db.query(`INSERT INTO ward_indent_line(id,tenant_id,branch_id,indent_id,item_id,batch_id,quantity,unit_price_paise)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[randomUUID(),scope.tenant_id,scope.branch_id,indentId,item.id,batch.id,pick.quantity,price])).rows[0]);
      }
      const indent = (await db.query("UPDATE ward_indent SET status='ISSUED',updated_at=now() WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 RETURNING *",
        [scope.tenant_id,scope.branch_id,indentId])).rows[0];
      return { ...indent, lines };
    });
  }
  async returnWardIndent(scope: Scope,indentId: string,input: z.infer<typeof wardIndentReturnInput>,key: string,requestId: string) {
    this.assertRole(scope,['nurse','pharmacist','admin']);
    return this.mutate(scope,'IPD_WARD_INDENT_RETURNED',key,{indentId,...input},requestId,async db => {
      const indent = (await db.query('SELECT * FROM ward_indent WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,indentId])).rows[0] as { id:string; quantity:number; returned_qty:number; status:string } | undefined;
      if (!indent) throw new NotFoundException('Ward indent not found');
      if (indent.status !== 'ISSUED' || input.quantity > indent.quantity-indent.returned_qty) throw new ConflictException('Return exceeds the unreturned issued quantity');
      const lines = (await db.query('SELECT * FROM ward_indent_line WHERE tenant_id=$1 AND branch_id=$2 AND indent_id=$3 ORDER BY created_at,id FOR UPDATE',
        [scope.tenant_id,scope.branch_id,indentId])).rows as { id:string; quantity:number; returned_qty:number }[];
      let remaining=input.quantity;
      for (const line of lines) {
        const take=Math.min(remaining,line.quantity-line.returned_qty);
        if (take>0) { await db.query('UPDATE ward_indent_line SET returned_qty=returned_qty+$1 WHERE tenant_id=$2 AND id=$3',[take,scope.tenant_id,line.id]); remaining-=take; }
        if (!remaining) break;
      }
      return (await db.query(`UPDATE ward_indent SET returned_qty=returned_qty+$1,
        status=CASE WHEN returned_qty+$1=quantity THEN 'RETURNED' ELSE 'ISSUED' END,updated_at=now()
        WHERE tenant_id=$2 AND branch_id=$3 AND id=$4 RETURNING *`,[input.quantity,scope.tenant_id,scope.branch_id,indentId])).rows[0];
    });
  }
  async clearWardIndent(scope: Scope,indentId: string,key: string,requestId: string) {
    this.assertRole(scope,['nurse','pharmacist','admin']);
    return this.mutate(scope,'IPD_WARD_INDENT_CLEARED',key,{indentId},requestId,async db => {
      const row=(await db.query("UPDATE ward_indent SET status='CLEARED',cleared_by=$1,updated_at=now() WHERE tenant_id=$2 AND branch_id=$3 AND id=$4 AND status='ISSUED' RETURNING *",
        [scope.user_id,scope.tenant_id,scope.branch_id,indentId])).rows[0];
      if (!row) {
        const exists=await db.query('SELECT id FROM ward_indent WHERE tenant_id=$1 AND branch_id=$2 AND id=$3',[scope.tenant_id,scope.branch_id,indentId]);
        if (!exists.rowCount) throw new NotFoundException('Ward indent not found');
        throw new ConflictException('Only an issued ward indent can be cleared');
      }
      return row;
    });
  }
  async clinicalDischarge(scope: Scope,admissionId: string,input: z.infer<typeof clinicalDischargeInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_CLINICAL_DISCHARGED',key,{admissionId,...input},requestId,async db => {
      const adm = (await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as { id: string; status: string; version: number } | undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (adm.status !== 'ADMITTED') throw new ConflictException('Only an active admission can be clinically discharged');
      if (adm.version !== input.expected_version) throw new ConflictException('Stale admission version');
      const doctor = (await db.query(`SELECT s.reg_no FROM membership m JOIN staff_user s ON s.id=m.user_id
        WHERE m.tenant_id=$1 AND m.branch_id=$2 AND m.user_id=$3 AND m.role='doctor' AND s.active`,
        [scope.tenant_id,scope.branch_id,scope.user_id])).rows[0] as { reg_no: string | null } | undefined;
      if (!doctor?.reg_no?.trim()) throw new ForbiddenException('Only a registered doctor may authorize clinical discharge');
      const openIndents = await db.query(`SELECT 1 FROM ward_indent WHERE tenant_id=$1 AND branch_id=$2 AND admission_id=$3
        AND status IN ('REQUESTED','ISSUED') LIMIT 1`,[scope.tenant_id,scope.branch_id,admissionId]);
      if (openIndents.rowCount) throw new ConflictException('Open ward pharmacy indents must be returned or cleared before clinical discharge');
      const { dek, keyVersion } = await this.tenantDekInfo(db,scope.tenant_id);
      const sealedSummary = sealPhi(dek,scope.tenant_id,input.discharge_summary,phiAad(scope.tenant_id,'admission',admissionId,'discharge_summary',keyVersion),keyVersion);
      let updated = (await db.query(`UPDATE admission SET status='CLINICALLY_DISCHARGED',clinically_discharged_at=now(),
        clinically_discharged_by=$2,discharge_summary=$3,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$4 RETURNING *`,
        [scope.tenant_id,scope.user_id,JSON.stringify(sealedSummary),admissionId])).rows[0];
      const paidInvoice = (await db.query(`SELECT id,admission_id,invoice_type FROM invoice WHERE tenant_id=$1 AND admission_id=$2
        AND invoice_type='IPD' AND status='PAID' ORDER BY finalized_at DESC LIMIT 1`,[scope.tenant_id,admissionId])).rows[0];
      if (paidInvoice) {
        await this.settleAdmissionIfPaid(db,scope.tenant_id,paidInvoice,'PAID');
        updated = (await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND id=$2',[scope.tenant_id,admissionId])).rows[0];
      }
      return { ...updated, discharge_summary: input.discharge_summary };
    });
  }
  async billAdmission(scope: Scope,admissionId: string,input: z.infer<typeof ipdBillInput>,key: string,requestId: string) {
    return this.mutate(scope,'IPD_BILLED',key,{admissionId,...input},requestId,async db => {
      const adm = (await db.query('SELECT * FROM admission WHERE tenant_id=$1 AND branch_id=$2 AND id=$3 FOR UPDATE',
        [scope.tenant_id,scope.branch_id,admissionId])).rows[0] as
        { id: string; patient_id: string; visit_id: string | null; status: string; clinically_discharged_at: Date | null } | undefined;
      if (!adm) throw new NotFoundException('Admission not found');
      if (['CANCELLED','DISCHARGED'].includes(adm.status)) throw new ConflictException('Closed admissions cannot be billed');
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
      const lines: { id: string; service_code: string; description: string; sac_hsn: string; quantity: number; unit_price_paise: number; tax_rate_bps: number; subtotal: number; tax: number; total: number }[] = [];
      let subtotal = 0, tax = 0;
      const consolidatedDays = calculateConsolidatedStayDays(stays.map(stay => ({
        id: stay.id, daily_tariff_paise: stay.daily_tariff_paise,
        started_at: new Date(stay.started_at).toISOString(),
        ended_at: stay.ended_at ? new Date(stay.ended_at).toISOString() : fallbackEnd,
      })));
      for (const stay of stays) {
        const startedIso = new Date(stay.started_at).toISOString();
        const endedIso = stay.ended_at ? new Date(stay.ended_at).toISOString() : fallbackEnd;
        const days = consolidatedDays.get(stay.id) ?? calculateBillableDays(startedIso,endedIso);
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
      const wardLines = (await db.query(`SELECT l.id,l.quantity-l.returned_qty AS quantity,l.unit_price_paise,i.brand_name
        FROM ward_indent w JOIN ward_indent_line l ON l.tenant_id=w.tenant_id AND l.branch_id=w.branch_id AND l.indent_id=w.id
        JOIN pharmacy_item i ON i.tenant_id=l.tenant_id AND i.id=l.item_id
        WHERE w.tenant_id=$1 AND w.branch_id=$2 AND w.admission_id=$3 AND w.status IN ('ISSUED','CLEARED','RETURNED')
          AND l.quantity>l.returned_qty ORDER BY l.created_at,l.id`,[scope.tenant_id,scope.branch_id,admissionId])).rows as
        { id:string; quantity:number; unit_price_paise:number; brand_name:string }[];
      if (wardLines.length) {
        const compositeRule=(await db.query(`SELECT sac_hsn,rate_bps FROM tax_rule WHERE tenant_id=$1 AND code='IPD_PHARMA_COMPOSITE'
          AND effective_from<=$2 AND (effective_to IS NULL OR effective_to>=$2) ORDER BY effective_from DESC LIMIT 1`,
          [scope.tenant_id,nowRow.d])).rows[0] as { sac_hsn:string; rate_bps:number } | undefined;
        if (!compositeRule || compositeRule.rate_bps!==0) throw new UnprocessableEntityException('Missing approved zero-rated IPD composite pharmacy configuration');
        for (const wardLine of wardLines) {
          const totals=lineTotals(wardLine.quantity,wardLine.unit_price_paise,compositeRule.rate_bps);
          subtotal+=totals.subtotal; tax+=totals.tax;
          lines.push({ id:randomUUID(),service_code:'IPD_PHARMA_COMPOSITE',description:`IPD ward supply: ${wardLine.brand_name}`,
            sac_hsn:compositeRule.sac_hsn,quantity:wardLine.quantity,unit_price_paise:wardLine.unit_price_paise,
            tax_rate_bps:compositeRule.rate_bps,...totals });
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
      for (const packageInput of input.packages) {
        const packageRow=(await db.query('SELECT default_price_paise FROM service_catalog WHERE tenant_id=$1 AND code=$2 AND active',
          [scope.tenant_id,packageInput.code])).rows[0] as { default_price_paise:number }|undefined;
        if (!packageRow) throw new UnprocessableEntityException(`Unknown IPD package: ${packageInput.code}`);
        const components=(await db.query(`SELECT item_type,description,sac_hsn,tax_rule_code,allocated_amount_paise FROM package_component
          WHERE tenant_id=$1 AND package_code=$2 AND active ORDER BY item_type,id`,[scope.tenant_id,packageInput.code])).rows as
          { item_type:string; description:string; sac_hsn:string; tax_rule_code:string; allocated_amount_paise:number }[];
        try { validatePackageAllocations(Number(packageRow.default_price_paise),components.map(c=>({
          item_type:c.item_type as 'ROOM'|'OT'|'SURGEON'|'LAB'|'PHARMA_IPD'|'RETAIL_CONSUMABLE',
          allocated_amount_paise:Number(c.allocated_amount_paise),sac_hsn:c.sac_hsn,tax_rule_code:c.tax_rule_code,
        }))); }
        catch (error) { throw new UnprocessableEntityException(error instanceof Error?error.message:'Invalid package allocations'); }
        for (const component of components) {
          const rule=(await db.query(`SELECT sac_hsn,rate_bps FROM tax_rule WHERE tenant_id=$1 AND code=$2
            AND effective_from<=$3 AND (effective_to IS NULL OR effective_to>=$3) ORDER BY effective_from DESC LIMIT 1`,
            [scope.tenant_id,component.tax_rule_code,nowRow.d])).rows[0] as { sac_hsn:string; rate_bps:number }|undefined;
          if (!rule) throw new UnprocessableEntityException(`Missing approved tax configuration for package component ${component.item_type}`);
          const totals=lineTotals(packageInput.quantity,Number(component.allocated_amount_paise),rule.rate_bps);
          subtotal+=totals.subtotal; tax+=totals.tax;
          lines.push({id:randomUUID(),service_code:packageInput.code,description:`${packageInput.code} / ${component.item_type}: ${component.description}`,
            sac_hsn:component.sac_hsn||rule.sac_hsn,quantity:packageInput.quantity,unit_price_paise:Number(component.allocated_amount_paise),
            tax_rate_bps:rule.rate_bps,...totals});
        }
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
