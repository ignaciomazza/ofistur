-- CreateTable
CREATE TABLE "WebPackage" (
    "id_package" SERIAL NOT NULL,
    "public_id" TEXT NOT NULL,
    "website_id" INTEGER NOT NULL,
    "slug" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "draft_revision_id" INTEGER,
    "published_revision_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebPackage_pkey" PRIMARY KEY ("id_package")
);

-- CreateTable
CREATE TABLE "WebPackageRevision" (
    "id_revision" SERIAL NOT NULL,
    "public_id" TEXT NOT NULL,
    "package_id" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebPackageRevision_pkey" PRIMARY KEY ("id_revision")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebPackage_public_id_key" ON "WebPackage"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "WebPackage_draft_revision_id_key" ON "WebPackage"("draft_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "WebPackage_published_revision_id_key" ON "WebPackage"("published_revision_id");

-- CreateIndex
CREATE INDEX "WebPackage_website_id_status_idx" ON "WebPackage"("website_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WebPackage_website_id_slug_key" ON "WebPackage"("website_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "WebPackageRevision_public_id_key" ON "WebPackageRevision"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "WebPackageRevision_package_id_number_key" ON "WebPackageRevision"("package_id", "number");

-- AddForeignKey
ALTER TABLE "WebPackage" ADD CONSTRAINT "WebPackage_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "Website"("id_website") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebPackage" ADD CONSTRAINT "WebPackage_draft_revision_id_fkey" FOREIGN KEY ("draft_revision_id") REFERENCES "WebPackageRevision"("id_revision") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebPackage" ADD CONSTRAINT "WebPackage_published_revision_id_fkey" FOREIGN KEY ("published_revision_id") REFERENCES "WebPackageRevision"("id_revision") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebPackageRevision" ADD CONSTRAINT "WebPackageRevision_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "WebPackage"("id_package") ON DELETE CASCADE ON UPDATE CASCADE;
