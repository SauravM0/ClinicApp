-- Auditable STAT/emergency bypass without changing the monotonically allocated daily token.
ALTER TABLE visit ADD COLUMN triage_priority text NOT NULL DEFAULT 'ROUTINE'
  CHECK (triage_priority IN ('ROUTINE','STAT','EMERGENCY'));
ALTER TABLE visit ADD COLUMN triage_reason text;
ALTER TABLE visit ADD CONSTRAINT visit_triage_reason_required
  CHECK (triage_priority='ROUTINE' OR (triage_reason IS NOT NULL AND length(trim(triage_reason)) BETWEEN 1 AND 500));
CREATE INDEX visit_triage_queue ON visit(tenant_id,branch_id,service_date,triage_priority,token_no)
  WHERE state IN ('CHECKED_IN','WAITING_DOCTOR');
