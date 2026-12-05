-- Allow appointment reschedule/cancellation, patient demographic updates, and single active check-in per appointment.
GRANT UPDATE (starts_at, ends_at, doctor_id, status) ON appointment TO clinic_app;
GRANT UPDATE (name, dob, dob_precision, gender, phone_cipher, phone_hmac, abha_cipher, abha_hmac, pii_key_version) ON patient TO clinic_app;

CREATE UNIQUE INDEX IF NOT EXISTS visit_unique_active_appointment
  ON visit(tenant_id, appointment_id)
  WHERE appointment_id IS NOT NULL AND state <> 'NO_SHOW';
