-- Append-only security & authentication audit log (separate from domain audit_event).
CREATE TABLE security_audit_event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  branch_id uuid,
  actor_id uuid REFERENCES staff_user(id),
  actor_role text,
  event_type text NOT NULL,
  target_email text,
  client_ip text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX security_audit_lookup ON security_audit_event(tenant_id, occurred_at DESC, id);

ALTER TABLE security_audit_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_audit_event FORCE ROW LEVEL SECURITY;
CREATE POLICY security_audit_scope ON security_audit_event
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON security_audit_event FROM PUBLIC;
GRANT SELECT, INSERT ON security_audit_event TO clinic_app;
