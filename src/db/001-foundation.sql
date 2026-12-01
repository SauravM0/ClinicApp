CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE tenant (
  id uuid PRIMARY KEY, name text NOT NULL, code text UNIQUE NOT NULL,
  patient_sequence bigint NOT NULL DEFAULT 0 CHECK(patient_sequence >= 0)
);
CREATE TABLE branch (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
  code text UNIQUE NOT NULL, name text NOT NULL, UNIQUE(tenant_id,id)
);
CREATE TABLE staff_user (
  id uuid PRIMARY KEY, email text UNIQUE NOT NULL, display_name text NOT NULL,
  password_hash text NOT NULL, active boolean NOT NULL DEFAULT true
);
CREATE TABLE membership (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES staff_user(id),
  role text NOT NULL CHECK(role IN ('reception','doctor','admin')),
  PRIMARY KEY(tenant_id,branch_id,user_id),
  FOREIGN KEY(tenant_id,branch_id) REFERENCES branch(tenant_id,id)
);
CREATE TABLE staff_session (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL,
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, expires_at timestamptz NOT NULL,
  FOREIGN KEY(tenant_id,branch_id,user_id) REFERENCES membership(tenant_id,branch_id,user_id)
);
CREATE TABLE patient (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
  uhid text NOT NULL, name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
  dob date, phone text, abha text CHECK(abha ~ '^[0-9]{14}$'),
  abha_verified boolean NOT NULL DEFAULT false CHECK(abha_verified=false),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,id), UNIQUE(tenant_id,uhid)
);
CREATE TABLE appointment (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  patient_id uuid NOT NULL, doctor_id uuid NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'BOOKED' CHECK(status IN ('BOOKED','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(ends_at > starts_at), CHECK(isfinite(starts_at) AND isfinite(ends_at)),
  FOREIGN KEY(tenant_id,branch_id) REFERENCES branch(tenant_id,id),
  FOREIGN KEY(tenant_id,patient_id) REFERENCES patient(tenant_id,id),
  FOREIGN KEY(tenant_id,branch_id,doctor_id) REFERENCES membership(tenant_id,branch_id,user_id),
  EXCLUDE USING gist(tenant_id WITH =, doctor_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&)
    WHERE(status='BOOKED')
);
CREATE TABLE audit_event (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES staff_user(id), action text NOT NULL,
  entity_id uuid NOT NULL, request_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(tenant_id,branch_id) REFERENCES branch(tenant_id,id)
);
CREATE TABLE idempotency_result (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, actor_id uuid NOT NULL,
  operation text NOT NULL, key text NOT NULL, payload_hash text NOT NULL,
  response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,branch_id,actor_id,operation,key),
  FOREIGN KEY(tenant_id,branch_id,actor_id) REFERENCES membership(tenant_id,branch_id,user_id)
);
CREATE INDEX patient_lookup ON patient(tenant_id,created_at,id);
CREATE INDEX appointment_queue ON appointment(tenant_id,branch_id,starts_at,id);
CREATE INDEX audit_lookup ON audit_event(tenant_id,branch_id,occurred_at,id);
CREATE INDEX session_expiry ON staff_session(expires_at);

ALTER TABLE tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON tenant USING(id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(id = nullif(current_setting('app.tenant_id',true),'')::uuid);
ALTER TABLE patient ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient FORCE ROW LEVEL SECURITY;
CREATE POLICY patient_scope ON patient USING(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
ALTER TABLE appointment ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointment FORCE ROW LEVEL SECURITY;
CREATE POLICY appointment_scope ON appointment USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);
ALTER TABLE audit_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_event FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_scope ON audit_event USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);
ALTER TABLE idempotency_result ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_result FORCE ROW LEVEL SECURITY;
CREATE POLICY replay_scope ON idempotency_result USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO clinic_app;
GRANT SELECT ON branch,staff_user,membership TO clinic_app;
GRANT SELECT,INSERT,DELETE ON staff_session TO clinic_app;
GRANT SELECT,UPDATE(patient_sequence) ON tenant TO clinic_app;
GRANT SELECT,INSERT ON patient,appointment,audit_event,idempotency_result TO clinic_app;
