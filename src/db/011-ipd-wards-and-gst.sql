-- 011-ipd-wards-and-gst.sql
-- Sprint 3 Cycle 1: IPD wards, beds, admissions, mid-stay bed transfers, nursing MAR,
-- ward pharmacy indents, nurse role, and provisional/admission-linked invoices.

ALTER TABLE membership DROP CONSTRAINT IF EXISTS membership_role_check;
ALTER TABLE membership ADD CONSTRAINT membership_role_check
  CHECK (role IN ('reception','doctor','admin','billing','lab_tech','pharmacist','nurse'));

CREATE TABLE ward (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  ward_type text NOT NULL CHECK (ward_type IN ('GENERAL','SEMI_PRIVATE','PRIVATE','DELUXE','ICU','CCU','NICU','ISOLATION','DAYCARE')),
  daily_tariff_paise integer NOT NULL CHECK (daily_tariff_paise >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, branch_id, id),
  UNIQUE (tenant_id, branch_id, code),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id)
);

CREATE TABLE bed (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  ward_id uuid NOT NULL,
  bed_code text NOT NULL,
  status text NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE','RESERVED','OCCUPIED','TRANSFER_PENDING','CLEANING','MAINTENANCE')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, branch_id, id),
  UNIQUE (tenant_id, branch_id, bed_code),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, ward_id) REFERENCES ward(tenant_id, branch_id, id)
);
CREATE INDEX bed_ward_status ON bed(tenant_id, branch_id, ward_id, status);

CREATE TABLE admission (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  doctor_id uuid NOT NULL,
  visit_id uuid,
  current_bed_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'ADMITTED'
    CHECK (status IN ('ADMITTED','CLINICALLY_DISCHARGED','BILL_SETTLED','TPA_PENDING','DISCHARGED','CANCELLED')),
  admission_reason text NOT NULL CHECK (length(trim(admission_reason)) BETWEEN 1 AND 500),
  is_mlc boolean NOT NULL DEFAULT false,
  admitted_at timestamptz NOT NULL DEFAULT now(),
  clinically_discharged_at timestamptz,
  clinically_discharged_by uuid,
  discharged_at timestamptz,
  discharge_summary jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, doctor_id) REFERENCES membership(tenant_id, branch_id, user_id),
  FOREIGN KEY (tenant_id, visit_id) REFERENCES visit(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, current_bed_id) REFERENCES bed(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, branch_id, clinically_discharged_by) REFERENCES membership(tenant_id, branch_id, user_id),
  CHECK (status <> 'CLINICALLY_DISCHARGED' OR (clinically_discharged_at IS NOT NULL AND clinically_discharged_by IS NOT NULL))
);
CREATE UNIQUE INDEX admission_bed_active ON admission(tenant_id, current_bed_id)
  WHERE status IN ('ADMITTED','CLINICALLY_DISCHARGED');
CREATE INDEX admission_branch_status ON admission(tenant_id, branch_id, status, admitted_at DESC);

CREATE TABLE admission_bed_stay (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  bed_id uuid NOT NULL,
  ward_id uuid NOT NULL,
  ward_type text NOT NULL CHECK (ward_type IN ('GENERAL','SEMI_PRIVATE','PRIVATE','DELUXE','ICU','CCU','NICU','ISOLATION','DAYCARE')),
  daily_tariff_paise integer NOT NULL CHECK (daily_tariff_paise >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, admission_id) REFERENCES admission(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, branch_id, bed_id) REFERENCES bed(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, branch_id, ward_id) REFERENCES ward(tenant_id, branch_id, id),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX admission_bed_stay_open ON admission_bed_stay(tenant_id, admission_id)
  WHERE ended_at IS NULL;
CREATE INDEX admission_bed_stay_lookup ON admission_bed_stay(tenant_id, branch_id, admission_id, started_at);

CREATE TABLE nursing_mar (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  medication_name text NOT NULL CHECK (length(trim(medication_name)) BETWEEN 1 AND 200),
  dose text NOT NULL CHECK (length(trim(dose)) BETWEEN 1 AND 100),
  route text NOT NULL CHECK (length(trim(route)) BETWEEN 1 AND 50),
  scheduled_at timestamptz NOT NULL,
  administered_at timestamptz,
  nurse_id uuid,
  ordered_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','GIVEN','HELD','REFUSED')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, admission_id) REFERENCES admission(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, ordered_by) REFERENCES membership(tenant_id, branch_id, user_id),
  FOREIGN KEY (tenant_id, branch_id, nurse_id) REFERENCES membership(tenant_id, branch_id, user_id),
  CHECK (status = 'SCHEDULED' OR (administered_at IS NOT NULL AND nurse_id IS NOT NULL))
);
CREATE INDEX nursing_mar_admission ON nursing_mar(tenant_id, branch_id, admission_id, scheduled_at);

CREATE OR REPLACE FUNCTION nursing_mar_before_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Immutable nursing MAR entry: % cannot be deleted', TG_TABLE_NAME USING ERRCODE='42501';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'SCHEDULED' THEN
    RAISE EXCEPTION 'Immutable nursing MAR entry: % is locked after administration decision', TG_TABLE_NAME USING ERRCODE='42501';
  END IF;
  IF NEW.status <> 'SCHEDULED' THEN
    IF NEW.administered_at IS NULL OR NEW.nurse_id IS NULL THEN
      RAISE EXCEPTION 'MAR administration requires nurse and timestamp' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM membership m WHERE m.tenant_id = NEW.tenant_id AND m.branch_id = NEW.branch_id
        AND m.user_id = NEW.nurse_id AND m.role IN ('nurse','doctor')) THEN
      RAISE EXCEPTION 'Only nurse or doctor may record MAR administration' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER nursing_mar_before_write BEFORE INSERT OR UPDATE OR DELETE ON nursing_mar
  FOR EACH ROW EXECUTE FUNCTION nursing_mar_before_write();

CREATE TABLE ward_indent (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  item_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  returned_qty integer NOT NULL DEFAULT 0 CHECK (returned_qty >= 0 AND returned_qty <= quantity),
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','ISSUED','RETURNED','CLEARED','CANCELLED')),
  requested_by uuid NOT NULL,
  issued_by uuid,
  cleared_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, admission_id) REFERENCES admission(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES pharmacy_item(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, requested_by) REFERENCES membership(tenant_id, branch_id, user_id),
  FOREIGN KEY (tenant_id, branch_id, issued_by) REFERENCES membership(tenant_id, branch_id, user_id),
  FOREIGN KEY (tenant_id, branch_id, cleared_by) REFERENCES membership(tenant_id, branch_id, user_id)
);
CREATE INDEX ward_indent_admission ON ward_indent(tenant_id, branch_id, admission_id, status);

-- Extend invoice for PROVISIONAL IPD bills and admission_id linkage.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'invoice'::regclass AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%FINALIZED%' OR pg_get_constraintdef(oid) LIKE '%invoice_no%')
  LOOP
    EXECUTE format('ALTER TABLE invoice DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE invoice ADD CONSTRAINT invoice_status_check
  CHECK (status IN ('DRAFT','PROVISIONAL','FINALIZED','PARTIALLY_PAID','PAID','REFUNDED','VOIDED'));
ALTER TABLE invoice ADD CONSTRAINT invoice_finalized_number_check
  CHECK (status IN ('DRAFT','PROVISIONAL') OR (invoice_no IS NOT NULL AND fy IS NOT NULL));
ALTER TABLE invoice ALTER COLUMN visit_id DROP NOT NULL;
ALTER TABLE invoice ADD COLUMN admission_id uuid;
ALTER TABLE invoice ADD CONSTRAINT invoice_admission_fk
  FOREIGN KEY (tenant_id, admission_id) REFERENCES admission(tenant_id, id);
ALTER TABLE invoice ADD CONSTRAINT invoice_visit_or_admission_check
  CHECK (visit_id IS NOT NULL OR admission_id IS NOT NULL);
CREATE INDEX invoice_admission ON invoice(tenant_id, admission_id) WHERE admission_id IS NOT NULL;

-- Row-level security (tenant + branch scope with FORCE RLS).
ALTER TABLE ward ENABLE ROW LEVEL SECURITY;
ALTER TABLE ward FORCE ROW LEVEL SECURITY;
CREATE POLICY ward_scope ON ward USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE bed ENABLE ROW LEVEL SECURITY;
ALTER TABLE bed FORCE ROW LEVEL SECURITY;
CREATE POLICY bed_scope ON bed USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE admission ENABLE ROW LEVEL SECURITY;
ALTER TABLE admission FORCE ROW LEVEL SECURITY;
CREATE POLICY admission_scope ON admission USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE admission_bed_stay ENABLE ROW LEVEL SECURITY;
ALTER TABLE admission_bed_stay FORCE ROW LEVEL SECURITY;
CREATE POLICY admission_bed_stay_scope ON admission_bed_stay USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE nursing_mar ENABLE ROW LEVEL SECURITY;
ALTER TABLE nursing_mar FORCE ROW LEVEL SECURITY;
CREATE POLICY nursing_mar_scope ON nursing_mar USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE ward_indent ENABLE ROW LEVEL SECURITY;
ALTER TABLE ward_indent FORCE ROW LEVEL SECURITY;
CREATE POLICY ward_indent_scope ON ward_indent USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

REVOKE ALL ON ward,bed,admission,admission_bed_stay,nursing_mar,ward_indent FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON ward,bed,admission,admission_bed_stay,nursing_mar,ward_indent TO clinic_app;
