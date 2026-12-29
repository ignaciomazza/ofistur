-- Links issued before this migration are filled in on the next successful
-- exchange of the original fragment. The digest still controls guest access.
ALTER TABLE "WebsitePreviewLink" ADD COLUMN "token_encrypted" TEXT;
