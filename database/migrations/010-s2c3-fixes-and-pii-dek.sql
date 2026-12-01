-- 010-s2c3-fixes-and-pii-dek.sql
-- Sprint 2 Cycle 3 bugfixes (S2C3-BUG-01..03) and patient PII DEK/HMAC columns.

-- S2C3-BUG-01: Allow separate OPD, PHARMACY, LAB, and IPD invoices per visit.
DROP INDEX IF EXISTS invoice_visit_once;
ALTER TABLE invoice ADD COLUMN invoice_type text NOT NULL DEFAULT 'OPD'
  CHECK (invoice_type IN ('OPD','PHARMACY','LAB','IPD'));
CREATE UNIQUE INDEX invoice_visit_type_once ON invoice(tenant_id, visit_id, invoice_type)
  WHERE status <> 'VOIDED' AND invoice_type IN ('OPD','IPD');

-- S2C3-BUG-02: Dual-KEK custody, encrypted Fidelius private key, and patient PII blind indexes.
ALTER TABLE tenant_key ADD COLUMN kek_version integer NOT NULL DEFAULT 1 CHECK (kek_version > 0);
ALTER TABLE tenant_key ADD COLUMN fidelius_private_key_encrypted text;
ALTER TABLE tenant_key ALTER COLUMN fidelius_private_key DROP NOT NULL;

REVOKE SELECT ON tenant_key FROM clinic_app;
GRANT SELECT(
  tenant_id,
  key_version,
  encrypted_dek,
  kek_version,
  fidelius_private_key_encrypted,
  fidelius_public_key,
  fidelius_nonce,
  active,
  created_at
) ON tenant_key TO clinic_app;

ALTER TABLE patient ADD COLUMN phone_cipher text;
ALTER TABLE patient ADD COLUMN phone_hmac text;
ALTER TABLE patient ADD COLUMN abha_cipher text;
ALTER TABLE patient ADD COLUMN abha_hmac text;
ALTER TABLE patient ADD COLUMN pii_key_version integer CHECK (pii_key_version IS NULL OR pii_key_version > 0);

CREATE INDEX patient_phone_hmac ON patient(tenant_id, phone_hmac)
  WHERE phone_hmac IS NOT NULL;
CREATE UNIQUE INDEX patient_verified_abha_hmac ON patient(tenant_id, abha_hmac)
  WHERE abha_verified AND abha_hmac IS NOT NULL;

GRANT UPDATE(phone_cipher, phone_hmac, abha_cipher, abha_hmac, pii_key_version) ON patient TO clinic_app;

-- S2C3-BUG-03: Prevent re-inspecting an already inspected return quarantine record.
CREATE OR REPLACE FUNCTION return_quarantine_before_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'QUARANTINED' THEN
      RAISE EXCEPTION 'Return already inspected' USING ERRCODE='42501';
    END IF;
    IF NEW.status <> OLD.status THEN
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
  END IF;
  RETURN NEW;
END $$;
