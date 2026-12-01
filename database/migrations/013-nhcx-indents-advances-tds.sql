-- 013-nhcx-indents-advances-tds.sql
-- Sprint 3 Cycle 2: S3C1-BUG-01..03 schema fixes, ward indent FEFO lines & returns,
-- IPD advances, package unbundling, Sec 194J TDS withholding, and NHCX/TPA claim ledger.

-- S3C1-BUG-02: Keep bed reserved while admission is in TPA_PENDING or BILL_SETTLED.
DROP INDEX IF EXISTS admission_bed_active;
CREATE UNIQUE INDEX admission_bed_active ON admission(tenant_id, current_bed_id)
  WHERE status IN ('ADMITTED','CLINICALLY_DISCHARGED','TPA_PENDING','BILL_SETTLED');

-- S3C1-BUG-01: Batch-level ward pharmacy indent issues and return credits.
CREATE TABLE ward_indent_line (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  indent_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  returned_qty integer NOT NULL DEFAULT 0 CHECK (returned_qty >= 0 AND returned_qty <= quantity),
  unit_price_paise integer NOT NULL CHECK (unit_price_paise >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, indent_id) REFERENCES ward_indent(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES pharmacy_item(tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES pharmacy_batch(tenant_id, id)
);
CREATE INDEX ward_indent_line_indent ON ward_indent_line(tenant_id, branch_id, indent_id);

CREATE OR REPLACE FUNCTION ward_indent_line_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  batch_item_id uuid;
  batch_qty integer;
  batch_expiry date;
  batch_quarantined boolean;
  indent_branch_id uuid;
  indent_item_id uuid;
BEGIN
  IF NEW.returned_qty <> 0 THEN
    RAISE EXCEPTION 'Initial ward indent line cannot have returned quantity' USING ERRCODE='23514';
  END IF;
  SELECT w.branch_id, w.item_id INTO indent_branch_id, indent_item_id
    FROM ward_indent w WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.indent_id;
  IF NOT FOUND OR indent_branch_id <> NEW.branch_id OR indent_item_id <> NEW.item_id THEN
    RAISE EXCEPTION 'Ward indent line does not match parent indent branch or item' USING ERRCODE='23514';
  END IF;
  SELECT b.item_id, b.qty_on_hand, b.expiry_date, b.quarantined
    INTO batch_item_id, batch_qty, batch_expiry, batch_quarantined
    FROM pharmacy_batch b
    WHERE b.tenant_id = NEW.tenant_id AND b.branch_id = NEW.branch_id AND b.id = NEW.batch_id
    FOR UPDATE;
  IF NOT FOUND OR batch_item_id <> NEW.item_id THEN
    RAISE EXCEPTION 'Batch does not match the indented item' USING ERRCODE='23514';
  END IF;
  IF batch_quarantined THEN
    RAISE EXCEPTION 'Quarantined batch cannot be issued' USING ERRCODE='23514';
  END IF;
  IF batch_expiry <= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Expired batch cannot be issued' USING ERRCODE='23514';
  END IF;
  IF batch_qty < NEW.quantity THEN
    RAISE EXCEPTION 'Insufficient sellable stock' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ward_indent_line_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE pharmacy_batch SET qty_on_hand = qty_on_hand - NEW.quantity
    WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND id = NEW.batch_id;
  INSERT INTO stock_ledger(id, tenant_id, branch_id, batch_id, delta_qty, reason, ref_id)
    VALUES (gen_random_uuid(), NEW.tenant_id, NEW.branch_id, NEW.batch_id, -NEW.quantity, 'DISPENSE', NEW.id);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ward_indent_line_before_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.branch_id <> OLD.branch_id
    OR NEW.indent_id <> OLD.indent_id OR NEW.item_id <> OLD.item_id OR NEW.batch_id <> OLD.batch_id
    OR NEW.quantity <> OLD.quantity OR NEW.unit_price_paise <> OLD.unit_price_paise
    OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Immutable ward indent line fields cannot be modified' USING ERRCODE='42501';
  END IF;
  IF NEW.returned_qty < OLD.returned_qty THEN
    RAISE EXCEPTION 'Returned quantity cannot be decreased' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ward_indent_line_after_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delta integer;
BEGIN
  delta := NEW.returned_qty - OLD.returned_qty;
  IF delta > 0 THEN
    UPDATE pharmacy_batch SET qty_on_hand = qty_on_hand + delta
      WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND id = NEW.batch_id;
    INSERT INTO stock_ledger(id, tenant_id, branch_id, batch_id, delta_qty, reason, ref_id)
      VALUES (gen_random_uuid(), NEW.tenant_id, NEW.branch_id, NEW.batch_id, delta, 'RETURN_APPROVED', NEW.id);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER ward_indent_line_before_insert BEFORE INSERT ON ward_indent_line
  FOR EACH ROW EXECUTE FUNCTION ward_indent_line_before_insert();
CREATE TRIGGER ward_indent_line_after_insert AFTER INSERT ON ward_indent_line
  FOR EACH ROW EXECUTE FUNCTION ward_indent_line_after_insert();
CREATE TRIGGER ward_indent_line_before_update BEFORE UPDATE ON ward_indent_line
  FOR EACH ROW EXECUTE FUNCTION ward_indent_line_before_update();
CREATE TRIGGER ward_indent_line_after_update AFTER UPDATE ON ward_indent_line
  FOR EACH ROW EXECUTE FUNCTION ward_indent_line_after_update();
CREATE TRIGGER ward_indent_line_no_delete BEFORE DELETE ON ward_indent_line
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

-- IPD patient advance deposits and invoice offset tracking.
CREATE TABLE ipd_advance (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  method text NOT NULL CHECK (method IN ('CASH','UPI','CARD')),
  applied_invoice_id uuid,
  applied_paise integer NOT NULL DEFAULT 0 CHECK (applied_paise >= 0 AND applied_paise <= amount_paise),
  received_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, admission_id) REFERENCES admission(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, applied_invoice_id) REFERENCES invoice(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, received_by) REFERENCES membership(tenant_id, branch_id, user_id),
  CHECK (applied_paise = 0 OR applied_invoice_id IS NOT NULL)
);
CREATE INDEX ipd_advance_admission ON ipd_advance(tenant_id, branch_id, admission_id, created_at);

-- Extend payment methods for NHCX/TPA credit and IPD advance offsets; keep VOIDED allowed before numbering.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'payment'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%method%'
  LOOP
    EXECUTE format('ALTER TABLE payment DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE payment ADD CONSTRAINT payment_method_check
  CHECK (method IN ('CASH','UPI','CARD','TPA_CREDIT','ADVANCE'));

ALTER TABLE invoice DROP CONSTRAINT IF EXISTS invoice_finalized_number_check;
ALTER TABLE invoice ADD CONSTRAINT invoice_finalized_number_check
  CHECK (status IN ('DRAFT','PROVISIONAL','VOIDED') OR (invoice_no IS NOT NULL AND fy IS NOT NULL));

-- Package unbundling components with per-component SAC/HSN & effective-dated GST rules.
CREATE TABLE package_component (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  package_code text NOT NULL,
  item_type text NOT NULL CHECK (item_type IN ('ROOM','OT','SURGEON','LAB','PHARMA_IPD','RETAIL_CONSUMABLE')),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 240),
  sac_hsn text NOT NULL,
  tax_rule_code text NOT NULL,
  allocated_amount_paise integer NOT NULL CHECK (allocated_amount_paise >= 0),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, package_code) REFERENCES service_catalog(tenant_id, code),
  FOREIGN KEY (tenant_id, tax_rule_code) REFERENCES tax_rule(tenant_id, code)
);
CREATE INDEX package_component_lookup ON package_component(tenant_id, package_code) WHERE active;

-- S3C1-BUG-03: Separate Sec 194J TDS withholding from Output GST tax_rule & service_catalog.
CREATE TABLE withholding_rule (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  code text NOT NULL,
  section_code text NOT NULL,
  description text NOT NULL,
  rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  effective_from date NOT NULL,
  effective_to date,
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE doctor_payout (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  admission_id uuid,
  invoice_id uuid,
  doctor_id uuid NOT NULL,
  base_fee_paise integer NOT NULL CHECK (base_fee_paise > 0),
  withholding_code text NOT NULL,
  tds_rate_bps integer NOT NULL CHECK (tds_rate_bps BETWEEN 0 AND 10000),
  tds_paise integer NOT NULL CHECK (tds_paise >= 0 AND tds_paise <= base_fee_paise),
  net_payable_paise integer NOT NULL CHECK (net_payable_paise >= 0 AND tds_paise + net_payable_paise = base_fee_paise),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, admission_id) REFERENCES admission(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, doctor_id) REFERENCES membership(tenant_id, branch_id, user_id),
  FOREIGN KEY (tenant_id, withholding_code) REFERENCES withholding_rule(tenant_id, code),
  FOREIGN KEY (tenant_id, branch_id, created_by) REFERENCES membership(tenant_id, branch_id, user_id),
  CHECK (admission_id IS NOT NULL OR invoice_id IS NOT NULL)
);
CREATE INDEX doctor_payout_lookup ON doctor_payout(tenant_id, branch_id, doctor_id, created_at DESC);

CREATE TRIGGER doctor_payout_immutable BEFORE UPDATE OR DELETE ON doctor_payout
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

DELETE FROM service_catalog WHERE code = 'TDS_194J_PRO';
DELETE FROM tax_rule WHERE code = 'TDS_194J_PRO';

-- NHCX / TPA cashless pre-authorization, adjudication, and UTR settlement ledger.
CREATE TABLE tpa_claim_ledger (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  admission_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  insurer_name text NOT NULL CHECK (length(trim(insurer_name)) BETWEEN 1 AND 200),
  policy_no text NOT NULL CHECK (length(trim(policy_no)) BETWEEN 1 AND 80),
  claim_use text NOT NULL DEFAULT 'claim' CHECK (claim_use IN ('preauthorization','claim')),
  fhir_claim_id text NOT NULL,
  status text NOT NULL DEFAULT 'SUBMITTED'
    CHECK (status IN ('SUBMITTED','PREAUTH_APPROVED','QUERY','APPROVED','PARTIAL','SETTLED','REJECTED')),
  claimed_paise integer NOT NULL CHECK (claimed_paise > 0),
  approved_paise integer NOT NULL DEFAULT 0 CHECK (approved_paise >= 0),
  copay_paise integer NOT NULL DEFAULT 0 CHECK (copay_paise >= 0),
  disallowed_paise integer NOT NULL DEFAULT 0 CHECK (disallowed_paise >= 0),
  tds_194j_paise integer NOT NULL DEFAULT 0 CHECK (tds_194j_paise >= 0),
  net_settled_paise integer NOT NULL DEFAULT 0 CHECK (net_settled_paise >= 0),
  utr_no text,
  claim_bundle jsonb NOT NULL,
  response_bundle jsonb,
  payment_notice_bundle jsonb,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, fhir_claim_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, admission_id) REFERENCES admission(tenant_id, branch_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, created_by) REFERENCES membership(tenant_id, branch_id, user_id)
);
CREATE INDEX tpa_claim_ledger_admission ON tpa_claim_ledger(tenant_id, branch_id, admission_id, created_at DESC);

-- Row-level security (FORCE RLS) and runtime grants for clinic_app.
ALTER TABLE ward_indent_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE ward_indent_line FORCE ROW LEVEL SECURITY;
CREATE POLICY ward_indent_line_scope ON ward_indent_line USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE ipd_advance ENABLE ROW LEVEL SECURITY;
ALTER TABLE ipd_advance FORCE ROW LEVEL SECURITY;
CREATE POLICY ipd_advance_scope ON ipd_advance USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE package_component ENABLE ROW LEVEL SECURITY;
ALTER TABLE package_component FORCE ROW LEVEL SECURITY;
CREATE POLICY package_component_scope ON package_component USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE withholding_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE withholding_rule FORCE ROW LEVEL SECURITY;
CREATE POLICY withholding_rule_scope ON withholding_rule USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE doctor_payout ENABLE ROW LEVEL SECURITY;
ALTER TABLE doctor_payout FORCE ROW LEVEL SECURITY;
CREATE POLICY doctor_payout_scope ON doctor_payout USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE tpa_claim_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE tpa_claim_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY tpa_claim_ledger_scope ON tpa_claim_ledger USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

REVOKE ALL ON ward_indent_line,ipd_advance,package_component,withholding_rule,doctor_payout,tpa_claim_ledger FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON ward_indent_line,ipd_advance,tpa_claim_ledger TO clinic_app;
GRANT SELECT ON package_component,withholding_rule TO clinic_app;
GRANT SELECT,INSERT ON doctor_payout TO clinic_app;
