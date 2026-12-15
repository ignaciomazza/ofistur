-- No inferir conversiones ni titulares de operaciones históricas.
ALTER TABLE "ReceiptServiceAllocation"
  ADD COLUMN "amount_payment" DECIMAL(18,2),
  ADD COLUMN "payment_currency" TEXT,
  ADD COLUMN "fx_rate" DECIMAL(18,6);
ALTER TABLE "ReceiptPayment"
  ADD COLUMN "credit_account_id" INTEGER,
  ADD COLUMN "client_id" INTEGER,
  ADD COLUMN "operator_id" INTEGER,
  ADD COLUMN "client_credit_mode" TEXT;
CREATE TABLE "ReceiptWriteRequest" (
  "id_agency" INTEGER NOT NULL,
  "request_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "receipt_id" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReceiptWriteRequest_pkey" PRIMARY KEY ("id_agency", "request_key"),
  CONSTRAINT "ReceiptWriteRequest_id_agency_fkey" FOREIGN KEY ("id_agency")
    REFERENCES "Agency"("id_agency") ON DELETE CASCADE ON UPDATE CASCADE
);
