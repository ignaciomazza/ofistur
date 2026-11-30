ALTER TABLE "CreditEntry" ADD COLUMN "travel_group_receipt_id" INTEGER;

ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_travel_group_receipt_id_fkey"
  FOREIGN KEY ("travel_group_receipt_id") REFERENCES "TravelGroupReceipt"("id_travel_group_receipt")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_group_receipt_source_check" CHECK (
  "travel_group_receipt_id" IS NULL OR (
    num_nonnulls("receipt_id", "booking_id", "investment_id", "operator_due_id") = 0
    AND "doc_type" IS NOT DISTINCT FROM 'receipt' AND "amount" > 0
  )
);

CREATE UNIQUE INDEX "CreditEntry_travel_group_receipt_id_account_id_key"
  ON "CreditEntry"("travel_group_receipt_id", "account_id");

CREATE TABLE "TravelGroupReceiptCreditRequest" (
  "id_agency" INTEGER NOT NULL,
  "request_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "travel_group_id" INTEGER NOT NULL,
  "receipt_id" INTEGER,
  CONSTRAINT "TravelGroupReceiptCreditRequest_pkey" PRIMARY KEY ("id_agency", "request_key"),
  CONSTRAINT "TravelGroupReceiptCreditRequest_id_agency_fkey"
    FOREIGN KEY ("id_agency") REFERENCES "Agency"("id_agency") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TravelGroupReceiptCreditRequest_receipt_id_fkey"
    FOREIGN KEY ("receipt_id") REFERENCES "TravelGroupReceipt"("id_travel_group_receipt")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "TravelGroupReceiptCreditRequest_receipt_id_idx" ON "TravelGroupReceiptCreditRequest"("receipt_id");
