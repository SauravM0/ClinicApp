-- Branch clinic configuration and admin doctor onboarding privileges.
CREATE TABLE clinic_config (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  legal_name text NOT NULL,
  gstin text,
  address text,
  phone text,
  upi_vpa text NOT NULL DEFAULT 'sandbox@upi',
  invoice_footer text,
  default_slot_minutes integer NOT NULL DEFAULT 15 CHECK (default_slot_minutes BETWEEN 5 AND 120),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, branch_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch(tenant_id, id)
);

ALTER TABLE clinic_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_config FORCE ROW LEVEL SECURITY;
CREATE POLICY clinic_config_scope ON clinic_config
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND branch_id = nullif(current_setting('app.branch_id', true), '')::uuid
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND branch_id = nullif(current_setting('app.branch_id', true), '')::uuid
  );

REVOKE ALL ON clinic_config FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON clinic_config TO clinic_app;

-- Allow admin onboarding of branch staff/doctors via Store.onboardDoctor (enforced role='admin').
GRANT INSERT, UPDATE (display_name, reg_no, active) ON staff_user TO clinic_app;
GRANT INSERT, UPDATE (role) ON membership TO clinic_app;
