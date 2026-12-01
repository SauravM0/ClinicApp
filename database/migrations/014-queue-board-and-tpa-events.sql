-- Durable one-use queue board capability and append-only payer integration history.
CREATE TABLE queue_ws_ticket (
  jti uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_token_hash text NOT NULL,
  role text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id, user_id) REFERENCES membership(tenant_id, branch_id, user_id),
  FOREIGN KEY (session_token_hash) REFERENCES staff_session(token_hash) ON DELETE CASCADE
);
CREATE INDEX queue_ws_ticket_expiry ON queue_ws_ticket(expires_at);
ALTER TABLE queue_ws_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_ws_ticket FORCE ROW LEVEL SECURITY;
CREATE POLICY queue_ws_ticket_scope ON queue_ws_ticket USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

CREATE TABLE tpa_claim_event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('SUBMITTED','ADJUDICATED','SETTLED')),
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES tpa_claim_ledger(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, actor_id) REFERENCES membership(tenant_id, branch_id, user_id)
);
CREATE INDEX tpa_claim_event_history ON tpa_claim_event(tenant_id, branch_id, claim_id, created_at, id);
CREATE UNIQUE INDEX tpa_claim_utr_once ON tpa_claim_ledger(tenant_id, utr_no) WHERE utr_no IS NOT NULL;
CREATE TRIGGER tpa_claim_event_immutable BEFORE UPDATE OR DELETE ON tpa_claim_event
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
ALTER TABLE tpa_claim_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE tpa_claim_event FORCE ROW LEVEL SECURITY;
CREATE POLICY tpa_claim_event_scope ON tpa_claim_event USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid);

REVOKE ALL ON queue_ws_ticket, tpa_claim_event FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON queue_ws_ticket TO clinic_app;
GRANT SELECT, INSERT ON tpa_claim_event TO clinic_app;
