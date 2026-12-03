-- Enterprise module availability is configurable per active branch.
CREATE TABLE branch_module_config (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  module_key text NOT NULL CHECK (module_key IN ('LAB','PHARMACY','IPD')),
  enabled boolean NOT NULL,
  config_version integer NOT NULL DEFAULT 1 CHECK (config_version > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, branch_id, module_key),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id, updated_by) REFERENCES membership(tenant_id, branch_id, user_id)
);

ALTER TABLE branch_module_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE branch_module_config FORCE ROW LEVEL SECURITY;
CREATE POLICY branch_module_config_scope ON branch_module_config
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND branch_id = nullif(current_setting('app.branch_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND branch_id = nullif(current_setting('app.branch_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON branch_module_config TO clinic_app;
