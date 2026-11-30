ALTER TABLE "TravelGroupOperatorPayment"
  ADD COLUMN "excess_managed" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "GroupOperatorPayment_agency_payment_key"
  ON "TravelGroupOperatorPayment"("id_agency", "id_travel_group_operator_payment");

ALTER TABLE "CreditEntry" ADD COLUMN "travel_group_operator_payment_id" INTEGER;

ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_group_operator_payment_fkey"
  FOREIGN KEY ("id_agency", "travel_group_operator_payment_id")
  REFERENCES "TravelGroupOperatorPayment"("id_agency", "id_travel_group_operator_payment")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_group_operator_payment_source_check" CHECK (
  "travel_group_operator_payment_id" IS NULL OR (
    num_nonnulls("receipt_id", "travel_group_receipt_id", "booking_id", "investment_id", "operator_due_id") = 0
    AND "doc_type" IS NOT DISTINCT FROM 'investment' AND "amount" > 0
  )
);

CREATE UNIQUE INDEX "CreditEntry_group_operator_payment_key"
  ON "CreditEntry"("id_agency", "travel_group_operator_payment_id");

CREATE TABLE "TravelGroupOperatorPaymentRequest" (
  "id_agency" INTEGER NOT NULL,
  "request_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "travel_group_id" INTEGER NOT NULL,
  "payment_id" INTEGER,
  CONSTRAINT "TravelGroupOperatorPaymentRequest_pkey" PRIMARY KEY ("id_agency", "request_key"),
  CONSTRAINT "TravelGroupOperatorPaymentRequest_id_agency_fkey"
    FOREIGN KEY ("id_agency") REFERENCES "Agency"("id_agency") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TravelGroupOperatorPaymentRequest_payment_id_fkey"
    FOREIGN KEY ("payment_id") REFERENCES "TravelGroupOperatorPayment"("id_travel_group_operator_payment")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "TravelGroupOperatorPaymentRequest_payment_id_idx" ON "TravelGroupOperatorPaymentRequest"("payment_id");
