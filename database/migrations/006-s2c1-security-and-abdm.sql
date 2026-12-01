ALTER TABLE patient DROP CONSTRAINT IF EXISTS patient_abha_verified_check;
CREATE UNIQUE INDEX patient_verified_abha_unique ON patient(tenant_id, abha) WHERE abha_verified AND abha IS NOT NULL;

ALTER TABLE patient_session ADD COLUMN active_patient_id uuid;
UPDATE patient_session SET active_patient_id = patient_id WHERE active_patient_id IS NULL;
ALTER TABLE patient_session ALTER COLUMN active_patient_id SET NOT NULL;
ALTER TABLE patient_session ADD CONSTRAINT patient_session_active_patient_fk
  FOREIGN KEY (tenant_id, active_patient_id) REFERENCES patient(tenant_id, id);

ALTER TABLE patient_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_session FORCE ROW LEVEL SECURITY;
CREATE POLICY patient_session_scope ON patient_session USING(
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  token_hash = nullif(current_setting('app.patient_token_hash',true),''))
  WITH CHECK(tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  token_hash = nullif(current_setting('app.patient_token_hash',true),''));

ALTER TABLE consent_event FORCE ROW LEVEL SECURITY;

GRANT SELECT ON patient_session TO clinic_app;
GRANT UPDATE(active_patient_id) ON patient_session TO clinic_app;
GRANT UPDATE(abha, abha_verified) ON patient TO clinic_app;
