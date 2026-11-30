-- Preserve previously issued vouchers and their original snapshots.
ALTER TABLE "InvoiceIssuanceAttempt"
  ADD COLUMN "active_series" TEXT,
  ADD COLUMN "alternate_request_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "issuer_cuit" TEXT,
  ADD COLUMN "issuer_environment" TEXT,
  ADD COLUMN "fiscal_context" JSONB;

CREATE UNIQUE INDEX "InvoiceIssuanceAttempt_active_series_key"
  ON "InvoiceIssuanceAttempt"("active_series");
