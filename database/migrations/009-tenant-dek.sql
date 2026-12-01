ALTER TABLE abdm_care_context ADD COLUMN payload_encrypted jsonb;

CREATE TABLE tenant_key (
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  key_version integer NOT NULL CHECK (key_version > 0),
  encrypted_dek text NOT NULL,
  fidelius_private_key text NOT NULL,
  fidelius_public_key text NOT NULL,
  fidelius_nonce text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,key_version)
);
CREATE UNIQUE INDEX tenant_key_active_once ON tenant_key(tenant_id) WHERE active;
ALTER TABLE tenant_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_key FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_key_scope ON tenant_key USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON tenant_key FROM PUBLIC;
GRANT SELECT ON tenant_key TO clinic_app;
