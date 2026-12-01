ALTER TABLE refund ADD COLUMN credit_note_id uuid;
ALTER TABLE refund ADD CONSTRAINT refund_credit_note_fk
  FOREIGN KEY (tenant_id,credit_note_id) REFERENCES credit_note(tenant_id,id) ON DELETE RESTRICT;
CREATE INDEX refund_credit_note_lookup ON refund(tenant_id,branch_id,credit_note_id,created_at,id);

CREATE TABLE credit_note_line (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  credit_note_id uuid NOT NULL,
  invoice_line_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  line_subtotal_paise integer NOT NULL CHECK (line_subtotal_paise >= 0),
  line_tax_paise integer NOT NULL CHECK (line_tax_paise >= 0),
  line_total_paise integer NOT NULL CHECK (line_total_paise = line_subtotal_paise + line_tax_paise),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,credit_note_id,invoice_line_id),
  FOREIGN KEY (tenant_id,credit_note_id) REFERENCES credit_note(tenant_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id,invoice_line_id) REFERENCES invoice_line(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX credit_note_line_invoice ON credit_note_line(tenant_id,invoice_line_id);
CREATE TRIGGER credit_note_line_immutable BEFORE UPDATE OR DELETE ON credit_note_line
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

CREATE TABLE refund_event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  refund_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('SUCCEEDED','FAILED')),
  provider_reference text,
  actor_id uuid NOT NULL REFERENCES staff_user(id),
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,refund_id) REFERENCES refund(tenant_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id,branch_id,actor_id) REFERENCES membership(tenant_id,branch_id,user_id) ON DELETE RESTRICT,
  CHECK (decision <> 'SUCCEEDED' OR provider_reference IS NOT NULL)
);
CREATE UNIQUE INDEX refund_event_provider_reference
  ON refund_event(tenant_id,provider_reference) WHERE provider_reference IS NOT NULL;
CREATE INDEX refund_event_latest ON refund_event(tenant_id,branch_id,refund_id,created_at DESC,id DESC);
CREATE TRIGGER refund_event_immutable BEFORE UPDATE OR DELETE ON refund_event
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();

ALTER TABLE credit_note_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_note_line FORCE ROW LEVEL SECURITY;
CREATE POLICY credit_note_line_scope ON credit_note_line USING (
  tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id=nullif(current_setting('app.branch_id',true),'')::uuid
) WITH CHECK (
  tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id=nullif(current_setting('app.branch_id',true),'')::uuid
);

ALTER TABLE refund_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE refund_event FORCE ROW LEVEL SECURITY;
CREATE POLICY refund_event_scope ON refund_event USING (
  tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id=nullif(current_setting('app.branch_id',true),'')::uuid
) WITH CHECK (
  tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id=nullif(current_setting('app.branch_id',true),'')::uuid
);

REVOKE ALL ON credit_note_line,refund_event FROM PUBLIC;
GRANT SELECT,INSERT ON credit_note_line,refund_event TO clinic_app;
