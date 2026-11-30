-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'MANAGER', 'COLLABORATOR');

-- CreateEnum
CREATE TYPE "FolderType" AS ENUM ('CONTAINER', 'IMAGE', 'TABLE', 'PDF');

-- CreateEnum
CREATE TYPE "FolderPermission" AS ENUM ('READ', 'EDIT');

-- CreateTable
CREATE TABLE "api_clients" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "key_prefix" VARCHAR(16) NOT NULL,
    "key_hash" TEXT NOT NULL,
    "rate_limit" INTEGER NOT NULL DEFAULT 100,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "images_registry" (
    "id" UUID NOT NULL,
    "short_code" VARCHAR(12) NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "metadata_card" JSONB,
    "storage_path" TEXT NOT NULL,
    "folder_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "images_registry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tables_registry" (
    "id" UUID NOT NULL,
    "short_code" VARCHAR(12) NOT NULL,
    "table_name" TEXT NOT NULL,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "columns_schema" JSONB,
    "metadata_card" JSONB,
    "size_bytes" INTEGER NOT NULL,
    "storage_path" TEXT NOT NULL,
    "folder_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tables_registry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pdf_registry" (
    "id" UUID NOT NULL,
    "short_code" VARCHAR(12) NOT NULL,
    "original_name" TEXT NOT NULL,
    "storage_path" TEXT NOT NULL,
    "text_artifact_path" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "page_count" INTEGER NOT NULL DEFAULT 0,
    "is_scanned" BOOLEAN NOT NULL DEFAULT false,
    "metadata_card" JSONB,
    "folder_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pdf_registry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "username" VARCHAR(50) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'MANAGER',
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "folders" (
    "id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "type" "FolderType" NOT NULL,
    "color" VARCHAR(20),
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "parent_id" UUID,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "folder_members" (
    "id" UUID NOT NULL,
    "folder_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "permission" "FolderPermission" NOT NULL DEFAULT 'READ',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "folder_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "actor_username" VARCHAR(50) NOT NULL,
    "action" VARCHAR(60) NOT NULL,
    "resource_type" VARCHAR(40) NOT NULL,
    "resource_id" VARCHAR(80),
    "folder_id" UUID,
    "metadata" JSONB,
    "ip_address" VARCHAR(60),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_definitions" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "entry_fields_schema" JSONB NOT NULL,
    "resolution_fields_schema" JSONB NOT NULL,
    "allowed_resolution_states" TEXT[] DEFAULT ARRAY['VALID', 'INVALID']::TEXT[],
    "auto_resolve_with_ai" BOOLEAN NOT NULL DEFAULT false,
    "external_target_url" TEXT,
    "folder_id" UUID NOT NULL,
    "linked_table_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_entries" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "entry_payload" JSONB NOT NULL,
    "status" VARCHAR(50) NOT NULL DEFAULT 'NEW',
    "resolution_payload" JSONB,
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "notify_on_new_entry" BOOLEAN NOT NULL DEFAULT true,
    "notify_on_resolution" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "message" TEXT NOT NULL,
    "type" VARCHAR(50) NOT NULL,
    "resource_id" VARCHAR(80),
    "read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "api_clients_key_hash_key" ON "api_clients"("key_hash");
CREATE INDEX "api_clients_key_hash_idx" ON "api_clients"("key_hash");
CREATE UNIQUE INDEX "images_registry_short_code_key" ON "images_registry"("short_code");
CREATE INDEX "images_registry_short_code_idx" ON "images_registry"("short_code");
CREATE INDEX "images_registry_folder_id_idx" ON "images_registry"("folder_id");
CREATE UNIQUE INDEX "tables_registry_short_code_key" ON "tables_registry"("short_code");
CREATE INDEX "tables_registry_short_code_idx" ON "tables_registry"("short_code");
CREATE INDEX "tables_registry_folder_id_idx" ON "tables_registry"("folder_id");
CREATE UNIQUE INDEX "pdf_registry_short_code_key" ON "pdf_registry"("short_code");
CREATE INDEX "pdf_registry_short_code_idx" ON "pdf_registry"("short_code");
CREATE INDEX "pdf_registry_folder_id_idx" ON "pdf_registry"("folder_id");
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
CREATE INDEX "users_username_idx" ON "users"("username");
CREATE INDEX "users_created_by_id_idx" ON "users"("created_by_id");
CREATE INDEX "folders_type_idx" ON "folders"("type");
CREATE INDEX "folders_user_id_idx" ON "folders"("user_id");
CREATE INDEX "folders_parent_id_idx" ON "folders"("parent_id");
CREATE INDEX "folders_is_system_idx" ON "folders"("is_system");
CREATE INDEX "folders_is_private_idx" ON "folders"("is_private");
CREATE INDEX "folder_members_folder_id_idx" ON "folder_members"("folder_id");
CREATE INDEX "folder_members_user_id_idx" ON "folder_members"("user_id");
CREATE UNIQUE INDEX "folder_members_folder_id_user_id_key" ON "folder_members"("folder_id", "user_id");
CREATE INDEX "audit_logs_actor_id_idx" ON "audit_logs"("actor_id");
CREATE INDEX "audit_logs_folder_id_idx" ON "audit_logs"("folder_id");
CREATE INDEX "audit_logs_resource_type_resource_id_idx" ON "audit_logs"("resource_type", "resource_id");
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);
CREATE UNIQUE INDEX "form_definitions_slug_key" ON "form_definitions"("slug");
CREATE UNIQUE INDEX "form_definitions_linked_table_id_key" ON "form_definitions"("linked_table_id");
CREATE INDEX "form_definitions_slug_idx" ON "form_definitions"("slug");
CREATE INDEX "form_definitions_folder_id_idx" ON "form_definitions"("folder_id");
CREATE INDEX "form_entries_form_id_idx" ON "form_entries"("form_id");
CREATE INDEX "form_entries_status_idx" ON "form_entries"("status");
CREATE INDEX "form_entries_created_at_idx" ON "form_entries"("created_at");
CREATE INDEX "form_subscriptions_user_id_idx" ON "form_subscriptions"("user_id");
CREATE INDEX "form_subscriptions_form_id_idx" ON "form_subscriptions"("form_id");
CREATE UNIQUE INDEX "form_subscriptions_user_id_form_id_key" ON "form_subscriptions"("user_id", "form_id");
CREATE INDEX "notifications_user_id_read_idx" ON "notifications"("user_id", "read");
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "images_registry" ADD CONSTRAINT "images_registry_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tables_registry" ADD CONSTRAINT "tables_registry_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pdf_registry" ADD CONSTRAINT "pdf_registry_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "users" ADD CONSTRAINT "users_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "folders" ADD CONSTRAINT "folders_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "folders" ADD CONSTRAINT "folders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "folder_members" ADD CONSTRAINT "folder_members_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "folder_members" ADD CONSTRAINT "folder_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_definitions" ADD CONSTRAINT "form_definitions_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_definitions" ADD CONSTRAINT "form_definitions_linked_table_id_fkey" FOREIGN KEY ("linked_table_id") REFERENCES "tables_registry"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "form_entries" ADD CONSTRAINT "form_entries_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "form_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_entries" ADD CONSTRAINT "form_entries_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "form_subscriptions" ADD CONSTRAINT "form_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_subscriptions" ADD CONSTRAINT "form_subscriptions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "form_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
