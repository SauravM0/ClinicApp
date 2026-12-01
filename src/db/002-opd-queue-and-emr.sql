-- 002-opd-queue-and-emr.sql
-- OPD queue + immutable consultation / e-Rx for the Sprint 1 vertical slice.

-- Patient demographics required by NRCeS ABDM FHIR Patient v6.5.0 (gender 1..1).
ALTER TABLE patient ADD COLUMN gender text NOT NULL DEFAULT 'unknown'
  CHECK (gender IN ('male','female','other','unknown'));
ALTER TABLE patient ADD COLUMN dob_precision text
  CHECK (dob_precision IN ('EXACT','MONTH_YEAR','ESTIMATED_YEAR'));
UPDATE patient SET dob_precision='EXACT' WHERE dob IS NOT NULL AND dob_precision IS NULL;
ALTER TABLE patient ADD CONSTRAINT patient_dob_precision_exactness
  CHECK ((dob IS NULL) = (dob_precision IS NULL));

-- Doctor registration number (NMC / State council). Required to sign clinical documents.
ALTER TABLE staff_user ADD COLUMN reg_no text
  CHECK (reg_no IS NULL OR length(reg_no) BETWEEN 4 AND 30);

-- Walk-in visit / queue token, decoupled from exclusive appointment slots.
CREATE TABLE visit (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  doctor_id uuid,
  appointment_id uuid,
  service_date date NOT NULL,
  token_no integer NOT NULL CHECK (token_no > 0),
  state text NOT NULL DEFAULT 'CHECKED_IN'
    CHECK (state IN ('CHECKED_IN','WAITING_DOCTOR','IN_CONSULT','COMPLETED','NO_SHOW')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, branch_id, service_date, token_no),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branch(tenant_id,id),
  FOREIGN KEY (tenant_id,patient_id) REFERENCES patient(tenant_id,id),
  FOREIGN KEY (tenant_id,branch_id,doctor_id) REFERENCES membership(tenant_id,branch_id,user_id)
);
CREATE INDEX visit_queue ON visit(tenant_id,branch_id,service_date,state,token_no);

-- Clinical document (one per visit) with append-only versioned history.
CREATE TABLE clinical_document (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  doctor_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SIGNED')),
  current_version integer NOT NULL DEFAULT 0 CHECK (current_version >= 0),
  signed_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, visit_id),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branch(tenant_id,id),
  FOREIGN KEY (tenant_id,visit_id) REFERENCES visit(tenant_id,id),
  FOREIGN KEY (tenant_id,patient_id) REFERENCES patient(tenant_id,id),
  FOREIGN KEY (tenant_id,branch_id,doctor_id) REFERENCES membership(tenant_id,branch_id,user_id)
);

CREATE TABLE clinical_document_version (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  content jsonb NOT NULL,
  content_hash text NOT NULL,
  signed boolean NOT NULL DEFAULT false,
  signed_by uuid,
  signed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (document_id, version),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branch(tenant_id,id),
  FOREIGN KEY (tenant_id,document_id) REFERENCES clinical_document(tenant_id,id),
  CHECK ((signed AND signed_by IS NOT NULL AND signed_at IS NOT NULL)
      OR (NOT signed AND signed_by IS NULL AND signed_at IS NULL))
);
CREATE INDEX clinical_version_document ON clinical_document_version(tenant_id,document_id,version);

CREATE TABLE clinical_document_addendum (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  content jsonb NOT NULL,
  content_hash text NOT NULL,
  authored_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branch(tenant_id,id),
  FOREIGN KEY (tenant_id,document_id) REFERENCES clinical_document(tenant_id,id),
  FOREIGN KEY (tenant_id,version_id) REFERENCES clinical_document_version(tenant_id,id)
);
CREATE INDEX clinical_addendum_document ON clinical_document_addendum(tenant_id,document_id,created_at);

-- Append-only guard: clinical history cannot be updated or deleted, even by the owner.
CREATE FUNCTION reject_immutable_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Immutable clinical history: % is append-only', TG_TABLE_NAME USING ERRCODE='42501';
END $$;
CREATE TRIGGER clinical_document_version_immutable BEFORE UPDATE OR DELETE ON clinical_document_version
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER clinical_document_addendum_immutable BEFORE UPDATE OR DELETE ON clinical_document_addendum
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

-- Row-level security (tenant + branch scope), matching 001.
ALTER TABLE visit ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit FORCE ROW LEVEL SECURITY;
CREATE POLICY visit_scope ON visit USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE clinical_document ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_document FORCE ROW LEVEL SECURITY;
CREATE POLICY clinical_document_scope ON clinical_document USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE clinical_document_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_document_version FORCE ROW LEVEL SECURITY;
CREATE POLICY clinical_document_version_scope ON clinical_document_version USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE clinical_document_addendum ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_document_addendum FORCE ROW LEVEL SECURITY;
CREATE POLICY clinical_document_addendum_scope ON clinical_document_addendum USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

-- Runtime role: visit/document state may change; signed history is SELECT/INSERT only.
REVOKE ALL ON visit,clinical_document,clinical_document_version,clinical_document_addendum FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON visit TO clinic_app;
GRANT SELECT,INSERT,UPDATE ON clinical_document TO clinic_app;
GRANT SELECT,INSERT ON clinical_document_version TO clinic_app;
GRANT SELECT,INSERT ON clinical_document_addendum TO clinic_app;
