ALTER TABLE membership DROP CONSTRAINT IF EXISTS membership_role_check;
ALTER TABLE membership ADD CONSTRAINT membership_role_check
  CHECK (role IN ('reception','doctor','admin','billing','lab_tech','pharmacist'));

ALTER TABLE visit ADD COLUMN teleconsult boolean NOT NULL DEFAULT false;

CREATE TABLE lab_test_catalog (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  code text NOT NULL,
  loinc_code text,
  name text NOT NULL,
  sample_type text NOT NULL,
  tat_target_minutes integer NOT NULL CHECK (tat_target_minutes > 0),
  critical_low numeric,
  critical_high numeric,
  unit text NOT NULL,
  ref_range_text text,
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE lab_order (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  test_code text NOT NULL,
  status text NOT NULL DEFAULT 'ORDERED'
    CHECK (status IN ('ORDERED','SAMPLE_COLLECTED','IN_PROCESS','RESULT_DRAFT','VERIFIED','CANCELLED')),
  sample_barcode text,
  collected_at timestamptz,
  tat_due_at timestamptz,
  ordered_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, visit_id) REFERENCES visit(tenant_id, id),
  FOREIGN KEY (tenant_id, test_code) REFERENCES lab_test_catalog(tenant_id, code),
  CHECK ((status = 'ORDERED') OR (collected_at IS NOT NULL AND tat_due_at IS NOT NULL))
);
CREATE UNIQUE INDEX lab_order_sample_barcode_unique ON lab_order(tenant_id, branch_id, sample_barcode)
  WHERE sample_barcode IS NOT NULL;
CREATE INDEX lab_order_tat ON lab_order(tenant_id, branch_id, status, tat_due_at);

CREATE TABLE lab_result (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  order_id uuid NOT NULL,
  result_value numeric,
  result_text text,
  unit text NOT NULL,
  is_critical boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','VERIFIED')),
  created_by uuid NOT NULL,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES lab_order(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, created_by) REFERENCES membership(tenant_id, branch_id, user_id),
  CHECK (result_value IS NOT NULL OR (result_text IS NOT NULL AND length(trim(result_text)) > 0))
);

CREATE TABLE lab_critical_alert (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  order_id uuid NOT NULL,
  result_id uuid NOT NULL,
  critical_value numeric NOT NULL,
  acknowledged_by_doctor_id uuid,
  acknowledged_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, result_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES lab_order(tenant_id, id),
  FOREIGN KEY (tenant_id, result_id) REFERENCES lab_result(tenant_id, id)
);

CREATE FUNCTION lab_result_before_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  critical_low numeric;
  critical_high numeric;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'VERIFIED' THEN
    RAISE EXCEPTION 'Immutable verified lab result: % is locked', TG_TABLE_NAME USING ERRCODE='42501';
  END IF;
  IF NEW.status = 'VERIFIED' THEN
    IF TG_OP = 'INSERT' OR OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Lab result must be DRAFT before verification' USING ERRCODE='42501';
    END IF;
    IF NEW.verified_by IS NULL OR NEW.verified_at IS NULL THEN
      RAISE EXCEPTION 'Verified lab result requires doctor signature' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM membership m JOIN staff_user s ON s.id = m.user_id
      WHERE m.tenant_id = NEW.tenant_id AND m.branch_id = NEW.branch_id
        AND m.user_id = NEW.verified_by AND m.role = 'doctor'
        AND s.reg_no IS NOT NULL AND length(trim(s.reg_no)) > 0) THEN
      RAISE EXCEPTION 'Only a registered doctor may verify a lab result' USING ERRCODE='42501';
    END IF;
  END IF;
  SELECT c.critical_low, c.critical_high INTO critical_low, critical_high
    FROM lab_order o JOIN lab_test_catalog c ON c.tenant_id = o.tenant_id AND c.code = o.test_code
    WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.order_id;
  NEW.is_critical := NEW.result_value IS NOT NULL AND (
    (critical_low IS NOT NULL AND NEW.result_value < critical_low) OR
    (critical_high IS NOT NULL AND NEW.result_value > critical_high));
  RETURN NEW;
END $$;

CREATE FUNCTION lab_critical_alert_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_critical THEN
    INSERT INTO lab_critical_alert(id, tenant_id, branch_id, order_id, result_id, critical_value)
      VALUES (gen_random_uuid(), NEW.tenant_id, NEW.branch_id, NEW.order_id, NEW.id, NEW.result_value)
      ON CONFLICT (tenant_id, result_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION lab_critical_alert_before_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.closed_at IS NOT NULL THEN
    IF NEW.acknowledged_by_doctor_id IS NULL OR NEW.acknowledged_at IS NULL THEN
      RAISE EXCEPTION 'Critical lab alert requires doctor acknowledgement' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM membership m JOIN staff_user s ON s.id = m.user_id
      WHERE m.tenant_id = NEW.tenant_id AND m.branch_id = NEW.branch_id
        AND m.user_id = NEW.acknowledged_by_doctor_id AND m.role = 'doctor'
        AND s.reg_no IS NOT NULL AND length(trim(s.reg_no)) > 0) THEN
      RAISE EXCEPTION 'Critical lab alert must be acknowledged by a registered doctor' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER lab_result_before_write BEFORE INSERT OR UPDATE ON lab_result
  FOR EACH ROW EXECUTE FUNCTION lab_result_before_write();
CREATE TRIGGER lab_critical_alert_sync AFTER INSERT OR UPDATE ON lab_result
  FOR EACH ROW EXECUTE FUNCTION lab_critical_alert_sync();
CREATE TRIGGER lab_critical_alert_before_write BEFORE UPDATE ON lab_critical_alert
  FOR EACH ROW EXECUTE FUNCTION lab_critical_alert_before_write();

CREATE TABLE pharmacy_item (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  sku text NOT NULL,
  generic_name text NOT NULL,
  brand_name text NOT NULL,
  hsn_code text NOT NULL,
  tax_rule_code text NOT NULL,
  schedule_class text NOT NULL CHECK (schedule_class IN ('OTC','H','H1','X')),
  reorder_level integer NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sku),
  FOREIGN KEY (tenant_id, tax_rule_code) REFERENCES tax_rule(tenant_id, code)
);

CREATE TABLE pharmacy_batch (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_no text NOT NULL,
  expiry_date date NOT NULL,
  mrp_paise integer NOT NULL CHECK (mrp_paise > 0),
  purchase_paise integer NOT NULL CHECK (purchase_paise >= 0),
  qty_on_hand integer NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
  quarantined boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, branch_id, item_id, batch_no),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES pharmacy_item(tenant_id, id)
);
CREATE INDEX pharmacy_batch_fefo ON pharmacy_batch(tenant_id, branch_id, item_id, expiry_date, id);

CREATE TABLE dispense (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  patient_address text NOT NULL,
  dispensed_by uuid NOT NULL,
  dispensed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, visit_id) REFERENCES visit(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, dispensed_by) REFERENCES membership(tenant_id, branch_id, user_id)
);

CREATE TABLE dispense_line (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  dispense_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_paise integer NOT NULL CHECK (unit_price_paise >= 0),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, dispense_id) REFERENCES dispense(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES pharmacy_item(tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES pharmacy_batch(tenant_id, id)
);

CREATE TABLE stock_ledger (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  delta_qty integer NOT NULL CHECK (delta_qty <> 0),
  reason text NOT NULL CHECK (reason IN ('DISPENSE','RETURN_APPROVED','RECEIPT','ADJUSTMENT')),
  ref_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES pharmacy_batch(tenant_id, id)
);

CREATE TABLE schedule_h1_register (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  dispense_line_id uuid NOT NULL,
  patient_name text NOT NULL,
  patient_address text NOT NULL,
  doctor_reg_no text NOT NULL,
  drug_name text NOT NULL,
  batch_no text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, dispense_line_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, dispense_line_id) REFERENCES dispense_line(tenant_id, id)
);

CREATE TABLE return_quarantine (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  patient_id uuid NOT NULL,
  returned_by uuid NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'QUARANTINED' CHECK (status IN ('QUARANTINED','APPROVED','REJECTED')),
  inspected_by uuid,
  inspected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES pharmacy_batch(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, returned_by) REFERENCES membership(tenant_id, branch_id, user_id)
);

CREATE FUNCTION dispense_line_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  schedule_class text;
  batch_item_id uuid;
  batch_qty integer;
  batch_expiry date;
  batch_quarantined boolean;
  is_teleconsult boolean;
BEGIN
  SELECT i.schedule_class, b.item_id, b.qty_on_hand, b.expiry_date, b.quarantined
    INTO schedule_class, batch_item_id, batch_qty, batch_expiry, batch_quarantined
    FROM pharmacy_batch b JOIN pharmacy_item i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
    WHERE b.tenant_id = NEW.tenant_id AND b.branch_id = NEW.branch_id AND b.id = NEW.batch_id;
  IF NOT FOUND OR batch_item_id <> NEW.item_id THEN
    RAISE EXCEPTION 'Batch does not match the dispensed item' USING ERRCODE='23514';
  END IF;
  IF batch_quarantined THEN
    RAISE EXCEPTION 'Quarantined batch cannot be dispensed' USING ERRCODE='23514';
  END IF;
  IF batch_expiry <= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Expired batch cannot be dispensed' USING ERRCODE='23514';
  END IF;
  IF batch_qty < NEW.quantity THEN
    RAISE EXCEPTION 'Insufficient sellable stock' USING ERRCODE='23514';
  END IF;
  SELECT v.teleconsult INTO is_teleconsult
    FROM dispense d JOIN visit v ON v.tenant_id = d.tenant_id AND v.id = d.visit_id
    WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.dispense_id;
  IF schedule_class = 'X' AND is_teleconsult THEN
    RAISE EXCEPTION 'Schedule X drugs cannot be dispensed on teleconsult' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION dispense_line_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  schedule_class text;
  patient_name text;
  patient_address text;
  doctor_reg_no text;
  batch_no text;
  drug_name text;
BEGIN
  SELECT i.schedule_class, i.brand_name, b.batch_no INTO schedule_class, drug_name, batch_no
    FROM pharmacy_batch b JOIN pharmacy_item i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
    WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id;
  UPDATE pharmacy_batch SET qty_on_hand = qty_on_hand - NEW.quantity
    WHERE tenant_id = NEW.tenant_id AND id = NEW.batch_id;
  INSERT INTO stock_ledger(id, tenant_id, branch_id, batch_id, delta_qty, reason, ref_id)
    VALUES (gen_random_uuid(), NEW.tenant_id, NEW.branch_id, NEW.batch_id, -NEW.quantity, 'DISPENSE', NEW.id);
  IF schedule_class = 'H1' THEN
    SELECT p.name, d.patient_address, COALESCE(s.reg_no, 'UNVERIFIED')
      INTO patient_name, patient_address, doctor_reg_no
      FROM dispense d
      JOIN patient p ON p.tenant_id = d.tenant_id AND p.id = d.patient_id
      LEFT JOIN visit v ON v.tenant_id = d.tenant_id AND v.id = d.visit_id
      LEFT JOIN staff_user s ON s.id = v.doctor_id
      WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.dispense_id;
    INSERT INTO schedule_h1_register(id, tenant_id, branch_id, dispense_line_id, patient_name,
      patient_address, doctor_reg_no, drug_name, batch_no, quantity)
      VALUES (gen_random_uuid(), NEW.tenant_id, NEW.branch_id, NEW.id, patient_name,
        patient_address, doctor_reg_no, drug_name, batch_no, NEW.quantity);
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION return_quarantine_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE pharmacy_batch SET quarantined = true
    WHERE tenant_id = NEW.tenant_id AND id = NEW.batch_id;
  RETURN NEW;
END $$;

CREATE FUNCTION return_quarantine_before_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status <> OLD.status THEN
    IF NEW.inspected_by IS NULL OR NEW.inspected_at IS NULL THEN
      RAISE EXCEPTION 'Return quarantine decision requires inspector' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM membership m WHERE m.tenant_id = NEW.tenant_id AND m.branch_id = NEW.branch_id
        AND m.user_id = NEW.inspected_by AND m.role IN ('pharmacist','admin')) THEN
      RAISE EXCEPTION 'Only pharmacist or admin may inspect returns' USING ERRCODE='42501';
    END IF;
    IF NEW.status = 'APPROVED' THEN
      UPDATE pharmacy_batch SET quarantined = false, qty_on_hand = qty_on_hand + OLD.quantity
        WHERE tenant_id = NEW.tenant_id AND id = NEW.batch_id;
      INSERT INTO stock_ledger(id, tenant_id, branch_id, batch_id, delta_qty, reason, ref_id)
        VALUES (gen_random_uuid(), NEW.tenant_id, NEW.branch_id, NEW.batch_id, OLD.quantity, 'RETURN_APPROVED', NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER dispense_line_before_insert BEFORE INSERT ON dispense_line
  FOR EACH ROW EXECUTE FUNCTION dispense_line_before_insert();
CREATE TRIGGER dispense_line_after_insert AFTER INSERT ON dispense_line
  FOR EACH ROW EXECUTE FUNCTION dispense_line_after_insert();
CREATE TRIGGER return_quarantine_after_insert AFTER INSERT ON return_quarantine
  FOR EACH ROW EXECUTE FUNCTION return_quarantine_after_insert();
CREATE TRIGGER return_quarantine_before_update BEFORE UPDATE ON return_quarantine
  FOR EACH ROW EXECUTE FUNCTION return_quarantine_before_update();
CREATE TRIGGER dispense_line_immutable BEFORE UPDATE OR DELETE ON dispense_line
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER stock_ledger_immutable BEFORE UPDATE OR DELETE ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER schedule_h1_register_immutable BEFORE UPDATE OR DELETE ON schedule_h1_register
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

ALTER TABLE lab_test_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_test_catalog FORCE ROW LEVEL SECURITY;
CREATE POLICY lab_test_catalog_scope ON lab_test_catalog USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE lab_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_order FORCE ROW LEVEL SECURITY;
CREATE POLICY lab_order_scope ON lab_order USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE lab_result ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_result FORCE ROW LEVEL SECURITY;
CREATE POLICY lab_result_scope ON lab_result USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE lab_critical_alert ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_critical_alert FORCE ROW LEVEL SECURITY;
CREATE POLICY lab_critical_alert_scope ON lab_critical_alert USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE pharmacy_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmacy_item FORCE ROW LEVEL SECURITY;
CREATE POLICY pharmacy_item_scope ON pharmacy_item USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE pharmacy_batch ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmacy_batch FORCE ROW LEVEL SECURITY;
CREATE POLICY pharmacy_batch_scope ON pharmacy_batch USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE dispense ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispense FORCE ROW LEVEL SECURITY;
CREATE POLICY dispense_scope ON dispense USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE dispense_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispense_line FORCE ROW LEVEL SECURITY;
CREATE POLICY dispense_line_scope ON dispense_line USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE stock_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY stock_ledger_scope ON stock_ledger USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE schedule_h1_register ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_h1_register FORCE ROW LEVEL SECURITY;
CREATE POLICY schedule_h1_register_scope ON schedule_h1_register USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE return_quarantine ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_quarantine FORCE ROW LEVEL SECURITY;
CREATE POLICY return_quarantine_scope ON return_quarantine USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

REVOKE ALL ON lab_test_catalog,lab_order,lab_result,lab_critical_alert FROM PUBLIC;
REVOKE ALL ON pharmacy_item,pharmacy_batch,dispense,dispense_line,stock_ledger,schedule_h1_register,return_quarantine FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON lab_test_catalog,lab_order,lab_result,lab_critical_alert TO clinic_app;
GRANT SELECT,INSERT,UPDATE ON pharmacy_item,pharmacy_batch,dispense,return_quarantine TO clinic_app;
GRANT SELECT,INSERT ON dispense_line,stock_ledger,schedule_h1_register TO clinic_app;
