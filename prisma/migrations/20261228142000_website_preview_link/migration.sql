-- One revocable review link per website. Keep only the token digest and
-- immutable revision references, without changing either publication pointer.
CREATE TABLE "WebsitePreviewLink" (
    "website_id" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "revision_id" INTEGER NOT NULL,
    "packages" JSONB NOT NULL,
    "asset_ids" TEXT[] NOT NULL,
    "created_by" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WebsitePreviewLink_pkey" PRIMARY KEY ("website_id"),
    CONSTRAINT "WebsitePreviewLink_website_id_fkey" FOREIGN KEY ("website_id")
        REFERENCES "Website"("id_website") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WebsitePreviewLink_id_key" ON "WebsitePreviewLink"("id");
CREATE UNIQUE INDEX "WebsitePreviewLink_token_hash_key" ON "WebsitePreviewLink"("token_hash");
