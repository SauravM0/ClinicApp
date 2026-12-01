# 02 — Core relational schema and ER

Date: 2026-11-29. Proposed logical schema and illustrative SQL, not executable migrations. Inputs: P-01–P-06 handoff.

## Conventions
`T` = tenant_id uuid NOT NULL; `B` = branch_id uuid; id = uuid PK. Owned tables have UNIQUE(T,id); references to owned rows include T. Branch-owned records reference branch(T,id). Mutable rows have version bigint and UTC timestamptz created_at/updated_at. Branch IANA timezone controls fiscal dates/schedules. DOB and expiry use date, with precision/source where uncertain. Money = bigint INR paise; quantities numeric(14,3); rates numeric(9,6). Define signed/nonnegative checks explicitly.

## Identity and access
| Table | Key columns | Constraints |
|---|---|---|
| tenant | id,legal_name,tier,status,home_region | Tier enum; suspended tenants retain required records |
| branch | T,id,code,timezone,gst_registration_ref | UNIQUE(T,code) |
| app_user | id,auth_subject,status,credential_version | UNIQUE(auth_subject); restricted global identity directory |
| membership | T,id,user_id,status | UNIQUE(T,user_id); global user FK |
| role / permission / role_permission | T,id,code / global permission_code / T,role_id,permission_code | Global read-only permission catalog; tenant roles |
| membership_branch_role | T,membership_id,B,role_id | Composite PK; same-tenant membership/branch/role FKs |
| practitioner_credential | T,id,membership_id,registry,registration_no,verified_at,expires_at,specialty | Verification lifecycle gates signing |
| tenant_feature / branch_feature | T,feature_key,enabled,config_version / T,B,feature_key,override | Scoped PK; audited config |
| patient_access_grant | T,id,subject_id,patient_id,relationship,evidence_ref,expires_at,revoked_at | Portal subjects separate from staff; phone never proves dependent access |
| break_glass_grant | T,id,membership_id,B,patient_id,reason,expires_at,revoked_at | Proposed max 4h, read-only, alerted and audited |

## Clinical and operational tables
| Table | Key columns | Constraints |
|---|---|---|
| patient | T,id,uhid,name_cipher,dob,dob_precision,phone_cipher,phone_hmac,status,merged_into_id | UNIQUE(T,uhid); phone nonunique; merge same tenant, no cycles |
| patient_identifier | T,id,patient_id,type,value_cipher,value_hmac,verified_at,verification_source | Verified ABHA unique per tenant; ABHA number/address distinct; tenant-keyed HMAC |
| appointment | T,id,B,patient_id,doctor_id,starts_at,ends_at,status,channel | end > start; same-tenant patient/member |
| resource | T,id,B,kind,owner_ref,capacity_unit,status | Stable doctor/room/capacity-unit identity; validate typed owner reference |
| resource_allocation | T,id,B,resource_id,appointment_id,period tstzrange,status | Exclude active overlaps; capacity >1 represented as capacity-unit resources |
| visit | T,id,B,patient_id,appointment_id,assigned_doctor_id,status,encounter_mode,started_at,ended_at | Appointment must match patient/branch; explicit state machine |
| queue_token / queue_event | T,id,B,visit_id,service_date,token_no,station / T,id,queue_token_id,sequence,from_state,to_state,occurred_at | UNIQUE(T,B,service_date,token_no); UNIQUE(T,queue_token_id,sequence) |
| observation | T,id,visit_id,code_system,code_value,value_numeric,value_text,unit,observed_at,author_id | Raw + normalized units; correction references original |
| clinical_document | T,id,visit_id,kind,status,current_version_id,retention_policy_id | Identity independent of document versions |
| clinical_document_version | T,id,document_id,version_no,body_cipher,content_hash,signed_by,signed_at,supersedes_id | UNIQUE(T,document_id,version_no); signed versions immutable |
| prescription / prescription_item | T,id,visit_id,document_version_id / T,id,prescription_id,drug_id,dose,route,frequency,duration_days,instructions | Final Rx tied to signed version; retain historical text snapshot |
| lab_order / lab_order_item | T,id,visit_id,ordered_by,status / T,id,order_id,test_code,priority,due_at | Per-test deadline; not universal fixed TAT |
| sample / lab_result | T,id,order_item_id,barcode,collected_at,status / T,id,order_item_id,sample_id,document_version_id,critical_flag | UNIQUE(T,barcode); verified sign-off; rejected samples retained |
| ward / bed | T,id,B,name / T,id,B,ward_id,code,operational_status | UNIQUE(T,B,code) on bed; branch-consistent ward FK |
| admission / bed_occupancy | T,id,B,patient_id,visit_id,status / T,id,B,admission_id,bed_id,period,status | No overlapping occupancy per bed or admission; atomic transfer |
| medication_administration | T,id,admission_id,prescription_item_id,scheduled_at,administered_at,actor_id,status | UNIQUE(T,prescription_item_id,scheduled_at); omission/refusal reason |
| drug / pharmacy_batch | T,id,code,unit / T,id,B,drug_id,lot_no,expiry_date,received_qty,quarantined | UNIQUE(T,B,drug_id,lot_no,expiry_date); defined expiry semantics |
| stock_balance / stock_movement | T,B,batch_id,on_hand,reserved / T,id,B,batch_id,delta,kind,reference_id,operation_id | on_hand >= reserved >= 0; immutable movements; unique operation/batch/kind |
| dispense_item | T,id,prescription_item_id,B,batch_id,qty,stock_movement_id | qty > 0; signed Rx; returned stock quarantined |

## Financial, privacy and integration tables
| Table | Key columns | Constraints |
|---|---|---|
| invoice_sequence | T,B,fiscal_year,document_type,next_value | Composite PK; locked increment during finalization |
| invoice / invoice_line | T,id,B,patient_id,visit_id,number,fiscal_year,status,total_paise / T,id,invoice_id,service_code,qty,unit_paise,tax_rule_version,taxable_paise,tax_paise,total_paise | Final number unique per T/B/year; freeze tax/HSN snapshot and reconcile totals |
| payment | T,id,B,provider,merchant_account_id,external_id,status,amount_paise,currency,received_at | UNIQUE(T,provider,merchant_account_id,external_id); INR initially |
| payment_allocation | T,id,payment_id,invoice_id,amount_paise | >0; locked aggregates bound allocations to captured funds and payable balance |
| credit_note / credit_note_line | T,id,invoice_id,number,reason,total_paise,approved_by / T,id,credit_note_id,original_line_id,qty,amount_paise,tax_paise | Original unchanged; cumulative credits bounded under lock |
| refund | T,id,payment_id,credit_note_id,provider_ref,idempotency_key,amount_paise,status | UNIQUE(T,idempotency_key); pending + successful <= captured payment |
| consent_event | T,id,patient_id,purpose,action,notice_version,language,lawful_basis,evidence_ref,actor_id,occurred_at | Append-only; withdrawal new event |
| abdm_consent / care_context | T,id,patient_id,artifact_id,scope,valid_from,valid_until,status,artifact_cipher / T,id,patient_id,visit_id,external_ref | Provider-scoped artifact uniqueness; revoked means no new exchange |
| retention_hold | T,id,document_id,authority,reason,starts_at,release_at,released_by | Multiple holds; no deletion while applicable hold active |
| audit_event | T,id,sequence,B,actor_id,action,entity_type,entity_id,version,reason,request_id,occurred_at,prev_hash,event_hash | Append-only runtime role; no raw PHI; external archive |
| outbox_event / webhook_inbox | T,id,kind,aggregate_id,payload_ref,status,attempts,next_attempt_at / provider,merchant_account_id,event_id,T,payload_hash,status | Inbox unique provider/account/event; tenant from trusted account mapping |
| sync_operation | T,device_id,operation_id,payload_hash,result_ref,status | Composite unique; replay original outcome |
| export_job / claim | T,id,B,format,period,manifest_hash,status / T,id,admission_id,payer_id,external_id,status | Idempotent Tally export; versioned NHCX adapter |

Cross-row money invariants require locked transactions/procedures, not CHECKs. Credit notes and refunds differ: crediting an unpaid invoice reduces debt without returning money. Multi-invoice refund allocations must be explicit. Add effective-dated package components/tax rules; no hard-coded handoff GST/TDS rates without current tax review.

Enforce UNIQUE(T,appointment_id) on visit when appointment_id is present, matching the ER cardinality. Add UNIQUE(T,sequence) to audit_event and allocate each tenant chain sequence transactionally. Doctor resource allocations must use a tenant-wide practitioner identity if cross-branch simultaneous booking is prohibited. All branch-consistent links use `(T,B,id)` unique targets where necessary; polymorphic references require typed validation or dedicated FK tables.

## ER overview
```mermaid
erDiagram
  TENANT ||--o{ BRANCH : contains
  TENANT ||--o{ MEMBERSHIP : authorizes
  APP_USER ||--o{ MEMBERSHIP : joins
  MEMBERSHIP ||--o{ MEMBERSHIP_BRANCH_ROLE : scoped
  BRANCH ||--o{ MEMBERSHIP_BRANCH_ROLE : permits
  TENANT ||--o{ PATIENT : registers
  PATIENT ||--o{ PATIENT_IDENTIFIER : identifies
  PATIENT ||--o{ APPOINTMENT : books
  BRANCH ||--o{ APPOINTMENT : hosts
  APPOINTMENT o|--o| VISIT : becomes
  PATIENT ||--o{ VISIT : attends
  VISIT ||--o{ CLINICAL_DOCUMENT : records
  CLINICAL_DOCUMENT ||--o{ CLINICAL_DOCUMENT_VERSION : versions
  VISIT ||--o{ PRESCRIPTION : produces
  PRESCRIPTION ||--|{ PRESCRIPTION_ITEM : includes
  VISIT ||--o{ LAB_ORDER : requests
  LAB_ORDER ||--|{ LAB_ORDER_ITEM : contains
  LAB_ORDER_ITEM ||--o{ SAMPLE : collects
  LAB_ORDER_ITEM ||--o{ LAB_RESULT : reports
  PATIENT ||--o{ ADMISSION : admitted
  ADMISSION ||--o{ BED_OCCUPANCY : occupies
  BED ||--o{ BED_OCCUPANCY : allocated
  PHARMACY_BATCH ||--o{ STOCK_MOVEMENT : changes
  PHARMACY_BATCH ||--o{ DISPENSE_ITEM : supplies
  PRESCRIPTION_ITEM ||--o{ DISPENSE_ITEM : fulfilled
  PATIENT ||--o{ INVOICE : billed
  INVOICE ||--|{ INVOICE_LINE : itemizes
  INVOICE ||--o{ PAYMENT_ALLOCATION : receives
  PAYMENT ||--o{ PAYMENT_ALLOCATION : allocates
  INVOICE ||--o{ CREDIT_NOTE : adjusts
  PAYMENT ||--o{ REFUND : returns
  PATIENT ||--o{ CONSENT_EVENT : controls
  TENANT ||--o{ AUDIT_EVENT : audits
```

## Index and constraint patterns
```sql
-- Illustrative; referenced tables/types must exist in migrations.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE resource_allocation ADD CONSTRAINT no_active_overlap
 EXCLUDE USING gist (tenant_id WITH =, resource_id WITH =, period WITH &&)
 WHERE (status IN ('HELD','CONFIRMED'));
-- Require nonempty finite [start,end) ranges; expire holds transactionally.
CREATE UNIQUE INDEX verified_abha_unique
 ON patient_identifier(tenant_id,type,value_hmac)
 WHERE type='ABHA_NUMBER' AND verified_at IS NOT NULL;
CREATE INDEX visit_queue ON visit(tenant_id,branch_id,status,started_at,id);
CREATE INDEX patient_phone_lookup ON patient(tenant_id,phone_hmac);
CREATE INDEX patient_history ON visit(tenant_id,patient_id,started_at DESC,id);
CREATE INDEX batch_fefo ON pharmacy_batch(tenant_id,branch_id,drug_id,expiry_date,id)
 WHERE quarantined=false;
CREATE INDEX outbox_due ON outbox_event(next_attempt_at,id) WHERE status='PENDING';
```

Index composite FKs, membership scope, `(T,B,doctor_id,starts_at)` appointments, and `(T,entity_type,entity_id,occurred_at)` audit lookup. Keyset pagination uses ID tiebreaker. Ciphertext is not searchable; exact keyed HMAC leaks equality and needs rotation strategy. Never use global cross-tenant ABHA uniqueness.

Partition large audit history only after measuring. Partitioned uniqueness includes partition keys or uses unpartitioned dedupe registry. Do not drop partitions with held records. Tenant export/deletion traverses document/object versions consistently.

## Open decisions / verification
- Confirm UHID/branch invoice formats, cross-branch visibility and package component allocation.
- Parent heights must allow unavailable values; product to confirm they never block care.
- Test pooled RLS, duplicate ABHA, simultaneous booking, signed mutation rejection, stock debit and competing refunds.
- Sources: [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html), [range exclusion](https://www.postgresql.org/docs/current/rangetypes.html), [RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html). Schema is our proposal.
