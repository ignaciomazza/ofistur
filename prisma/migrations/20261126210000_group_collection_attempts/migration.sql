ALTER TABLE "TravelGroupReceiptCreditRequest"
  ADD COLUMN "operation" TEXT NOT NULL DEFAULT 'receipt',
  ADD COLUMN "requires_operator_credit" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "receipt_ids" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "result" JSONB;

UPDATE "TravelGroupReceiptCreditRequest"
   SET "receipt_ids" = ARRAY["receipt_id"]
 WHERE "receipt_id" IS NOT NULL;
