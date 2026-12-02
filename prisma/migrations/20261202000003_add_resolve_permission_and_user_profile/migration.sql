-- Non-destructive migration: add RESOLVE permission to FolderPermission enum and generic JSONB profile to users
ALTER TYPE "FolderPermission" ADD VALUE IF NOT EXISTS 'RESOLVE';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "profile" JSONB;
