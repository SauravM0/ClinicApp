-- Append-only evidence for pharmacist-approved partial ward stock returns.
CREATE TABLE ward_indent_return_event (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  indent_line_id uuid NOT NULL,
  returned_qty integer NOT NULL CHECK (returned_qty > 0),
  reason text,
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id,id),
  FOREIGN KEY (tenant_id, indent_line_id) REFERENCES ward_indent_line(tenant_id,id),
  FOREIGN KEY (tenant_id, branch_id, actor_id) REFERENCES membership(tenant_id,branch_id,user_id)
);
CREATE INDEX ward_indent_return_history ON ward_indent_return_event(tenant_id,branch_id,indent_line_id,created_at,id);
CREATE TRIGGER ward_indent_return_event_immutable BEFORE UPDATE OR DELETE ON ward_indent_return_event
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();
ALTER TABLE ward_indent_return_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE ward_indent_return_event FORCE ROW LEVEL SECURITY;
CREATE POLICY ward_indent_return_scope ON ward_indent_return_event USING(
  tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id=nullif(current_setting('app.branch_id',true),'')::uuid)
  WITH CHECK(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id=nullif(current_setting('app.branch_id',true),'')::uuid);
REVOKE ALL ON ward_indent_return_event FROM PUBLIC;
GRANT SELECT,INSERT ON ward_indent_return_event TO clinic_app;
