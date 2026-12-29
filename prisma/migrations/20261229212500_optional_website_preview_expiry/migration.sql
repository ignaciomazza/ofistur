-- Existing links keep their deadline. Only an explicit publisher action
-- can remove it from a still-active link.
ALTER TABLE "WebsitePreviewLink" ALTER COLUMN "expires_at" DROP NOT NULL;
