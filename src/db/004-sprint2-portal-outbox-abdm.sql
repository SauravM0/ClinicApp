CREATE TABLE patient_otp_challenge (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  patient_id uuid NOT NULL,
  phone text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id)
);
CREATE INDEX patient_otp_challenge_expiry ON patient_otp_challenge(expires_at);

CREATE TABLE patient_session (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id)
);
CREATE INDEX patient_session_patient ON patient_session(tenant_id, patient_id);

CREATE TABLE patient_guardian_link (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  guardian_patient_id uuid NOT NULL,
  dependent_patient_id uuid NOT NULL,
  relation text NOT NULL CHECK (char_length(relation) BETWEEN 1 AND 40),
  vpc_verified boolean NOT NULL DEFAULT false,
  vpc_verified_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, guardian_patient_id, dependent_patient_id),
  FOREIGN KEY (tenant_id, guardian_patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, dependent_patient_id) REFERENCES patient(tenant_id, id),
  CHECK (guardian_patient_id <> dependent_patient_id),
  CHECK (vpc_verified = false OR vpc_verified_at IS NOT NULL)
);

CREATE TABLE consent_event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('ABDM_M2','RX_DELIVERY','APPOINTMENT_REMINDER')),
  channel text NOT NULL CHECK (channel IN ('ABDM','WHATSAPP')),
  language text NOT NULL CHECK (language IN ('en','hi','mr')),
  active boolean NOT NULL DEFAULT true,
  consent_artefact_id text,
  opt_in_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  CHECK (active OR withdrawn_at IS NOT NULL)
);

CREATE TABLE abha_verification (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  abha_number text NOT NULL CHECK (abha_number ~ '^[0-9]{14}$'),
  verified_at timestamptz NOT NULL DEFAULT now(),
  verification_source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, patient_id, abha_number),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id)
);

CREATE TABLE abdm_care_context (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  context_id text NOT NULL,
  display_text text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, context_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, visit_id) REFERENCES visit(tenant_id, id)
);

CREATE TABLE outbox_event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type = 'WHATSAPP_UTILITY'),
  purpose text NOT NULL CHECK (purpose IN ('RX_DELIVERY','APPOINTMENT_REMINDER')),
  template text NOT NULL CHECK (template IN ('opd_rx','appointment_reminder')),
  language text NOT NULL CHECK (language IN ('en','hi','mr')),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','SKIPPED_NO_CONSENT','DROPPED_STALE','DEAD_LETTER')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  provider_message_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id)
);
CREATE INDEX outbox_claim ON outbox_event(status, next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX outbox_account ON outbox_event(tenant_id, branch_id, patient_id, created_at DESC);

ALTER TABLE patient_guardian_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_guardian_link FORCE ROW LEVEL SECURITY;
CREATE POLICY patient_guardian_link_scope ON patient_guardian_link USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE consent_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_event FORCE ROW LEVEL SECURITY;
CREATE POLICY consent_event_scope ON consent_event USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE abha_verification ENABLE ROW LEVEL SECURITY;
ALTER TABLE abha_verification FORCE ROW LEVEL SECURITY;
CREATE POLICY abha_verification_scope ON abha_verification USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE abdm_care_context ENABLE ROW LEVEL SECURITY;
ALTER TABLE abdm_care_context FORCE ROW LEVEL SECURITY;
CREATE POLICY abdm_care_context_scope ON abdm_care_context USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE outbox_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_event FORCE ROW LEVEL SECURITY;
CREATE POLICY outbox_event_scope ON outbox_event USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE patient_otp_challenge ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_session ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON patient_otp_challenge,patient_session,patient_guardian_link,consent_event,abha_verification,abdm_care_context,outbox_event FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON patient_guardian_link,abha_verification,consent_event,abdm_care_context,outbox_event TO clinic_app;
