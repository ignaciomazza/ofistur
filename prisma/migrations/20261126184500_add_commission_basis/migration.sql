CREATE TYPE "CommissionBasis" AS ENUM ('PROFIT', 'SALE', 'COST');

ALTER TABLE "CommissionRuleSet"
ADD COLUMN "basis" "CommissionBasis" NOT NULL DEFAULT 'PROFIT';
