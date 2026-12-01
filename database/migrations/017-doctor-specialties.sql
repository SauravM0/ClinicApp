-- Branch-specific clinician specialties support multi-specialty clinics without hard-coded doctor types.
CREATE TABLE clinical_specialty (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z][A-Z0-9_]{1,47}$'),
  display_name text NOT NULL UNIQUE CHECK (length(display_name) BETWEEN 2 AND 100),
  category text NOT NULL CHECK (category IN ('MEDICAL','ALLIED_HEALTH','MENTAL_HEALTH','DENTAL')),
  sort_order integer NOT NULL DEFAULT 100 CHECK (sort_order >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO clinical_specialty(code,display_name,category,sort_order) VALUES
  ('GENERAL_PRACTICE','General Practice','MEDICAL',10),
  ('INTERNAL_MEDICINE','Internal Medicine','MEDICAL',20),
  ('CARDIOLOGY','Cardiology','MEDICAL',30),
  ('ENDOCRINOLOGY','Endocrinology','MEDICAL',40),
  ('DIABETOLOGY','Diabetology','MEDICAL',50),
  ('DERMATOLOGY','Dermatology','MEDICAL',60),
  ('ORTHOPAEDICS','Orthopaedics','MEDICAL',70),
  ('NEUROLOGY','Neurology','MEDICAL',80),
  ('GASTROENTEROLOGY','Gastroenterology','MEDICAL',90),
  ('PULMONOLOGY','Pulmonology','MEDICAL',100),
  ('NEPHROLOGY','Nephrology','MEDICAL',110),
  ('ONCOLOGY','Oncology','MEDICAL',120),
  ('UROLOGY','Urology','MEDICAL',130),
  ('PAEDIATRICS','Paediatrics','MEDICAL',140),
  ('OBSTETRICS_GYNAECOLOGY','Obstetrics and Gynaecology','MEDICAL',150),
  ('ENT','Ear, Nose and Throat','MEDICAL',160),
  ('OPHTHALMOLOGY','Ophthalmology','MEDICAL',170),
  ('RHEUMATOLOGY','Rheumatology','MEDICAL',180),
  ('PSYCHIATRY','Psychiatry','MENTAL_HEALTH',190),
  ('PSYCHOLOGY','Psychology','MENTAL_HEALTH',200),
  ('DENTISTRY','Dentistry','DENTAL',210),
  ('PHYSIOTHERAPY','Physiotherapy','ALLIED_HEALTH',220)
ON CONFLICT(code) DO NOTHING;

CREATE TABLE doctor_specialty (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  doctor_id uuid NOT NULL,
  specialty_code text NOT NULL REFERENCES clinical_specialty(code) ON DELETE RESTRICT,
  is_primary boolean NOT NULL DEFAULT false,
  verification_status text NOT NULL DEFAULT 'LOCAL_CAPTURE'
    CHECK (verification_status IN ('LOCAL_CAPTURE','VERIFIED')),
  captured_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,branch_id,doctor_id,specialty_code),
  FOREIGN KEY (tenant_id,branch_id,doctor_id) REFERENCES membership(tenant_id,branch_id,user_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id,branch_id) REFERENCES branch(tenant_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (captured_by) REFERENCES staff_user(id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX doctor_specialty_one_primary
  ON doctor_specialty(tenant_id,branch_id,doctor_id) WHERE is_primary;
CREATE INDEX doctor_specialty_filter
  ON doctor_specialty(tenant_id,branch_id,specialty_code,doctor_id);

ALTER TABLE doctor_specialty ENABLE ROW LEVEL SECURITY;
ALTER TABLE doctor_specialty FORCE ROW LEVEL SECURITY;
CREATE POLICY doctor_specialty_scope ON doctor_specialty USING (
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid
) WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid AND
  branch_id = nullif(current_setting('app.branch_id',true),'')::uuid
);

REVOKE ALL ON clinical_specialty,doctor_specialty FROM PUBLIC;
GRANT SELECT ON clinical_specialty TO clinic_app;
GRANT SELECT,INSERT,DELETE ON doctor_specialty TO clinic_app;
