-- Reuse the index so both existing foreign keys keep their referenced key.
ALTER TABLE "document_folders" ADD CONSTRAINT "document_folders_owner_id_unique" UNIQUE USING INDEX "document_folders_owner_id_idx";
