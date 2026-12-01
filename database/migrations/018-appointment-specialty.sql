ALTER TABLE appointment ADD COLUMN specialty_code text REFERENCES clinical_specialty(code) ON DELETE RESTRICT;
CREATE INDEX appointment_specialty_schedule
  ON appointment(tenant_id,branch_id,specialty_code,starts_at,id)
  WHERE status='BOOKED' AND specialty_code IS NOT NULL;
