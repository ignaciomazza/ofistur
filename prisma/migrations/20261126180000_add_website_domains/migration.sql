CREATE TABLE "WebsiteDomain" (
    "website_id" INTEGER NOT NULL,
    "hostname" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "verified_hostname" TEXT,
    "verified_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "WebsiteDomain_pkey" PRIMARY KEY ("website_id")
);

CREATE UNIQUE INDEX "WebsiteDomain_challenge_key" ON "WebsiteDomain"("challenge");
CREATE UNIQUE INDEX "WebsiteDomain_verified_hostname_key" ON "WebsiteDomain"("verified_hostname");

ALTER TABLE "WebsiteDomain" ADD CONSTRAINT "WebsiteDomain_website_id_fkey"
    FOREIGN KEY ("website_id") REFERENCES "Website"("id_website") ON DELETE CASCADE ON UPDATE CASCADE;
