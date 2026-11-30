-- CreateTable
CREATE TABLE "Website" (
    "id_website" SERIAL NOT NULL,
    "public_id" TEXT NOT NULL,
    "id_agency" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "draft_revision_id" INTEGER,
    "published_revision_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Website_pkey" PRIMARY KEY ("id_website")
);

-- CreateTable
CREATE TABLE "WebsiteRevision" (
    "id_revision" SERIAL NOT NULL,
    "public_id" TEXT NOT NULL,
    "website_id" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteRevision_pkey" PRIMARY KEY ("id_revision")
);

-- CreateTable
CREATE TABLE "WebMediaAsset" (
    "id_asset" SERIAL NOT NULL,
    "public_id" TEXT NOT NULL,
    "id_agency" INTEGER NOT NULL,
    "website_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "library_key" TEXT,
    "storage_key" TEXT,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebMediaAsset_pkey" PRIMARY KEY ("id_asset")
);

-- CreateIndex
CREATE UNIQUE INDEX "Website_public_id_key" ON "Website"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "Website_id_agency_key" ON "Website"("id_agency");

-- CreateIndex
CREATE UNIQUE INDEX "Website_draft_revision_id_key" ON "Website"("draft_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "Website_published_revision_id_key" ON "Website"("published_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteRevision_public_id_key" ON "WebsiteRevision"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteRevision_website_id_number_key" ON "WebsiteRevision"("website_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "WebMediaAsset_public_id_key" ON "WebMediaAsset"("public_id");

-- CreateIndex
CREATE INDEX "WebMediaAsset_id_agency_website_id_status_idx" ON "WebMediaAsset"("id_agency", "website_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WebMediaAsset_website_id_library_key_key" ON "WebMediaAsset"("website_id", "library_key");

-- AddForeignKey
ALTER TABLE "Website" ADD CONSTRAINT "Website_id_agency_fkey" FOREIGN KEY ("id_agency") REFERENCES "Agency"("id_agency") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Website" ADD CONSTRAINT "Website_draft_revision_id_fkey" FOREIGN KEY ("draft_revision_id") REFERENCES "WebsiteRevision"("id_revision") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Website" ADD CONSTRAINT "Website_published_revision_id_fkey" FOREIGN KEY ("published_revision_id") REFERENCES "WebsiteRevision"("id_revision") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteRevision" ADD CONSTRAINT "WebsiteRevision_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "Website"("id_website") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteRevision" ADD CONSTRAINT "WebsiteRevision_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "User"("id_user") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebMediaAsset" ADD CONSTRAINT "WebMediaAsset_id_agency_fkey" FOREIGN KEY ("id_agency") REFERENCES "Agency"("id_agency") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebMediaAsset" ADD CONSTRAINT "WebMediaAsset_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "Website"("id_website") ON DELETE CASCADE ON UPDATE CASCADE;
