-- Keep all existing reservation invoices and their fiscal numbering intact.
-- Group invoices use the same ledger and issuance recovery workflow.
ALTER TABLE "Invoice" ALTER COLUMN "bookingId_booking" DROP NOT NULL;
ALTER TABLE "Invoice" ADD COLUMN "travel_group_id" INTEGER;
ALTER TABLE "Invoice" ADD COLUMN "travel_group_passenger_id" INTEGER;
ALTER TABLE "InvoiceItem" ADD COLUMN "group_service_ref" INTEGER;
ALTER TABLE "InvoiceIssuanceAttempt" ALTER COLUMN "booking_id" DROP NOT NULL;
ALTER TABLE "InvoiceIssuanceAttempt" ADD COLUMN "travel_group_passenger_id" INTEGER;

ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_travel_group_id_fkey"
  FOREIGN KEY ("travel_group_id") REFERENCES "TravelGroup"("id_travel_group") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_travel_group_passenger_id_fkey"
  FOREIGN KEY ("travel_group_passenger_id") REFERENCES "TravelGroupPassenger"("id_travel_group_passenger") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceIssuanceAttempt" ADD CONSTRAINT "InvoiceIssuanceAttempt_travel_group_passenger_id_fkey"
  FOREIGN KEY ("travel_group_passenger_id") REFERENCES "TravelGroupPassenger"("id_travel_group_passenger") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_source_check" CHECK (
  ("bookingId_booking" IS NOT NULL AND "travel_group_id" IS NULL AND "travel_group_passenger_id" IS NULL)
  OR ("bookingId_booking" IS NULL AND "travel_group_id" IS NOT NULL AND "travel_group_passenger_id" IS NOT NULL)
) NOT VALID;
ALTER TABLE "InvoiceIssuanceAttempt" ADD CONSTRAINT "InvoiceIssuanceAttempt_source_check"
  CHECK (num_nonnulls("booking_id", "travel_group_passenger_id") = 1);
CREATE INDEX "Invoice_id_agency_travel_group_id_idx" ON "Invoice"("id_agency", "travel_group_id");
CREATE INDEX "Invoice_travel_group_passenger_id_idx" ON "Invoice"("travel_group_passenger_id");
CREATE INDEX "InvoiceIssuanceAttempt_travel_group_passenger_id_idx" ON "InvoiceIssuanceAttempt"("travel_group_passenger_id");
