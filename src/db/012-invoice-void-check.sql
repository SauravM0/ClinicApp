-- 012-invoice-void-check.sql
-- Allow voiding unfinalized DRAFT or PROVISIONAL invoices before a final invoice number is assigned.

ALTER TABLE invoice DROP CONSTRAINT IF EXISTS invoice_finalized_number_check;
ALTER TABLE invoice ADD CONSTRAINT invoice_finalized_number_check
  CHECK (status IN ('DRAFT','PROVISIONAL','VOIDED') OR (invoice_no IS NOT NULL AND fy IS NOT NULL));
