-- 003-opd-billing-and-gst.sql
-- Cycle 3: effective-dated GST, invoices, split-tender payments, sandbox UPI webhooks,
-- doctor reassignment and TallyPrime export support.

-- Dedicated cashier role from P-02 (finalize/payment permissions live in the app map).
ALTER TABLE membership DROP CONSTRAINT IF EXISTS membership_role_check;
ALTER TABLE membership ADD CONSTRAINT membership_role_check
  CHECK (role IN ('reception','doctor','admin','billing'));

-- A visit may be linked to at most one appointment; repair any legacy orphans first.
UPDATE visit SET appointment_id = NULL
 WHERE appointment_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM appointment a WHERE a.tenant_id = visit.tenant_id AND a.id = visit.appointment_id);
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY tenant_id, appointment_id ORDER BY created_at, id) AS rn
  FROM visit WHERE appointment_id IS NOT NULL
)
UPDATE visit SET appointment_id = NULL FROM ranked
 WHERE visit.id = ranked.id AND ranked.rn > 1;
ALTER TABLE appointment ADD CONSTRAINT appointment_tenant_id_key UNIQUE (tenant_id, id);
ALTER TABLE visit ADD CONSTRAINT visit_appointment_fk
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointment(tenant_id, id);
CREATE UNIQUE INDEX visit_appointment_once ON visit(tenant_id, appointment_id)
  WHERE appointment_id IS NOT NULL;

-- Effective-dated tax configuration. No GST rate is hardcoded in application code.
CREATE TABLE tax_rule (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  code text NOT NULL,
  sac_hsn text NOT NULL,
  description text NOT NULL,
  rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 2800),
  itc_eligible boolean NOT NULL DEFAULT false,
  effective_from date NOT NULL,
  effective_to date,
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

-- Server-side price list so payment amounts are derived, never trusted from the client.
CREATE TABLE service_catalog (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  code text NOT NULL,
  description text NOT NULL,
  tax_rule_code text NOT NULL,
  default_price_paise integer NOT NULL CHECK (default_price_paise >= 0),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, tax_rule_code) REFERENCES tax_rule(tenant_id, code)
);

-- Fiscal-year document counters for INV/<BRANCH>/<FY>/<SEQ> and CN/...
CREATE TABLE document_sequence (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  doc_type text NOT NULL CHECK (doc_type IN ('INVOICE','CREDIT_NOTE')),
  fy text NOT NULL,
  next_no integer NOT NULL DEFAULT 1 CHECK (next_no > 0),
  PRIMARY KEY (tenant_id, branch_id, doc_type, fy),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id)
);

CREATE TABLE invoice (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','FINALIZED','PARTIALLY_PAID','PAID','REFUNDED','VOIDED')),
  invoice_no text,
  fy text,
  subtotal_paise integer NOT NULL DEFAULT 0 CHECK (subtotal_paise >= 0),
  tax_paise integer NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise integer NOT NULL DEFAULT 0 CHECK (total_paise >= 0),
  paid_paise integer NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finalized_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, invoice_no),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, visit_id) REFERENCES visit(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patient(tenant_id, id),
  CHECK (paid_paise <= total_paise),
  CHECK (status = 'DRAFT' OR (invoice_no IS NOT NULL AND fy IS NOT NULL))
);
CREATE UNIQUE INDEX invoice_visit_once ON invoice(tenant_id, visit_id) WHERE status <> 'VOIDED';
CREATE INDEX invoice_branch_date ON invoice(tenant_id, branch_id, finalized_at, id);

CREATE TABLE invoice_line (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  service_code text NOT NULL,
  description text NOT NULL,
  sac_hsn text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_paise integer NOT NULL CHECK (unit_price_paise >= 0),
  tax_rate_bps integer NOT NULL CHECK (tax_rate_bps BETWEEN 0 AND 2800),
  line_subtotal_paise integer NOT NULL CHECK (line_subtotal_paise >= 0),
  line_tax_paise integer NOT NULL CHECK (line_tax_paise >= 0),
  line_total_paise integer NOT NULL CHECK (line_total_paise >= 0),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice(tenant_id, id)
);
CREATE INDEX invoice_line_invoice ON invoice_line(tenant_id, invoice_id);

CREATE TABLE payment (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  method text NOT NULL CHECK (method IN ('CASH','UPI','CARD')),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('CREATED','PENDING','AUTHORIZED','CAPTURED','PARTIALLY_REFUNDED','REFUNDED','FAILED')),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  provider text,
  provider_order_id text,
  provider_payment_id text,
  upi_uri text,
  created_at timestamptz NOT NULL DEFAULT now(),
  captured_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (provider, provider_order_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice(tenant_id, id)
);
CREATE INDEX payment_invoice ON payment(tenant_id, invoice_id);

CREATE TABLE payment_allocation (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (payment_id, invoice_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payment(tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice(tenant_id, id)
);

CREATE TABLE credit_note (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  credit_note_no text NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, credit_note_no),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoice(tenant_id, id)
);

CREATE TABLE refund (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SUCCEEDED','FAILED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payment(tenant_id, id)
);

-- Unauthenticated provider webhooks are deduplicated here before any state change.
CREATE TABLE webhook_inbox (
  id uuid PRIMARY KEY,
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  outcome text,
  UNIQUE (provider, provider_event_id)
);

-- Append-only financial history (corrections use credit notes / refunds).
CREATE TRIGGER invoice_line_immutable BEFORE UPDATE OR DELETE ON invoice_line
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER credit_note_immutable BEFORE UPDATE OR DELETE ON credit_note
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
CREATE TRIGGER refund_immutable BEFORE UPDATE OR DELETE ON refund
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

-- Row-level security.
ALTER TABLE tax_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_rule FORCE ROW LEVEL SECURITY;
CREATE POLICY tax_rule_scope ON tax_rule USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE service_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_catalog FORCE ROW LEVEL SECURITY;
CREATE POLICY service_catalog_scope ON service_catalog USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE document_sequence ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_sequence FORCE ROW LEVEL SECURITY;
CREATE POLICY document_sequence_scope ON document_sequence USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE invoice ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice FORCE ROW LEVEL SECURITY;
CREATE POLICY invoice_scope ON invoice USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE invoice_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_line FORCE ROW LEVEL SECURITY;
CREATE POLICY invoice_line_scope ON invoice_line USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE payment ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment FORCE ROW LEVEL SECURITY;
CREATE POLICY payment_scope ON payment USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE payment_allocation ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocation FORCE ROW LEVEL SECURITY;
CREATE POLICY payment_allocation_scope ON payment_allocation USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE credit_note ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_note FORCE ROW LEVEL SECURITY;
CREATE POLICY credit_note_scope ON credit_note USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

ALTER TABLE refund ENABLE ROW LEVEL SECURITY;
ALTER TABLE refund FORCE ROW LEVEL SECURITY;
CREATE POLICY refund_scope ON refund USING(
 tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
 WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
 branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

-- Runtime grants. Webhook inbox is processed by the migration/admin connection only.
REVOKE ALL ON tax_rule,service_catalog,document_sequence,invoice,invoice_line,payment,payment_allocation,credit_note,refund,webhook_inbox FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON tax_rule,service_catalog,document_sequence TO clinic_app;
GRANT SELECT,INSERT,UPDATE ON invoice TO clinic_app;
GRANT SELECT,INSERT ON invoice_line TO clinic_app;
GRANT SELECT,INSERT,UPDATE ON payment TO clinic_app;
GRANT SELECT,INSERT ON payment_allocation,credit_note,refund TO clinic_app;
