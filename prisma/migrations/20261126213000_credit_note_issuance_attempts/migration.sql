CREATE TABLE "CreditNoteIssuanceAttempt" (
  "id" SERIAL PRIMARY KEY,
  "id_agency" INTEGER NOT NULL REFERENCES "Agency"("id_agency") ON DELETE CASCADE ON UPDATE CASCADE,
  "invoice_id" INTEGER NOT NULL REFERENCES "Invoice"("id_invoice") ON DELETE CASCADE ON UPDATE CASCADE,
  "request_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "active_series" TEXT,
  "active_invoice_id" INTEGER,
  "issuer_cuit" TEXT,
  "issuer_environment" TEXT,
  "prepared_payload" JSONB,
  "credit_note_id" INTEGER REFERENCES "CreditNote"("id_credit_note") ON DELETE SET NULL ON UPDATE CASCADE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX "CreditNoteIssuanceAttempt_id_agency_request_key_key" ON "CreditNoteIssuanceAttempt"("id_agency", "request_key");
CREATE UNIQUE INDEX "CreditNoteIssuanceAttempt_active_series_key" ON "CreditNoteIssuanceAttempt"("active_series");
CREATE UNIQUE INDEX "CreditNoteIssuanceAttempt_active_invoice_id_key" ON "CreditNoteIssuanceAttempt"("active_invoice_id");
CREATE UNIQUE INDEX "CreditNoteIssuanceAttempt_credit_note_id_key" ON "CreditNoteIssuanceAttempt"("credit_note_id");
CREATE INDEX "CreditNoteIssuanceAttempt_invoice_id_idx" ON "CreditNoteIssuanceAttempt"("invoice_id");
