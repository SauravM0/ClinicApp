CREATE OR REPLACE FUNCTION dispense_line_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  schedule_class text;
  batch_item_id uuid;
  batch_qty integer;
  batch_expiry date;
  batch_quarantined boolean;
  is_teleconsult boolean;
  prescriber_reg_no text;
BEGIN
  SELECT i.schedule_class, b.item_id, b.qty_on_hand, b.expiry_date, b.quarantined
    INTO schedule_class, batch_item_id, batch_qty, batch_expiry, batch_quarantined
    FROM pharmacy_batch b JOIN pharmacy_item i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
    WHERE b.tenant_id = NEW.tenant_id AND b.branch_id = NEW.branch_id AND b.id = NEW.batch_id
    FOR UPDATE OF b;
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
  IF schedule_class = 'H1' THEN
    SELECT nullif(btrim(COALESCE(s.reg_no,'')),'') INTO prescriber_reg_no
      FROM dispense d
      LEFT JOIN visit v ON v.tenant_id = d.tenant_id AND v.id = d.visit_id
      LEFT JOIN staff_user s ON s.id = v.doctor_id
      WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.dispense_id;
    IF prescriber_reg_no IS NULL THEN
      RAISE EXCEPTION 'Schedule H1 requires a registered prescriber' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION dispense_line_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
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
    SELECT p.name, d.patient_address, s.reg_no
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

CREATE OR REPLACE FUNCTION return_quarantine_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION return_quarantine_before_update() RETURNS trigger LANGUAGE plpgsql AS $$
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
      UPDATE pharmacy_batch SET qty_on_hand = qty_on_hand + OLD.quantity
        WHERE tenant_id = NEW.tenant_id AND id = NEW.batch_id;
      INSERT INTO stock_ledger(id, tenant_id, branch_id, batch_id, delta_qty, reason, ref_id)
        VALUES (gen_random_uuid(), NEW.tenant_id, NEW.branch_id, NEW.batch_id, OLD.quantity, 'RETURN_APPROVED', NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
