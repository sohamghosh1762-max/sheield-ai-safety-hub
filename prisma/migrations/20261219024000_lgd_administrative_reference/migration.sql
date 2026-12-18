-- CreateTable
CREATE TABLE "AdministrativeUnit" (
    "id" TEXT NOT NULL,
    "lgd_code" INTEGER NOT NULL,
    "state_lgd_code" INTEGER NOT NULL,
    "state_name" TEXT NOT NULL,
    "district_lgd_code" INTEGER,
    "district_name" TEXT,
    "subdistrict_lgd_code" INTEGER,
    "subdistrict_name" TEXT,
    "admin_unit_original_name" TEXT NOT NULL,
    "admin_unit_normalized_name" TEXT NOT NULL,
    "admin_level" TEXT NOT NULL,
    "admin_unit_type" TEXT NOT NULL,
    "census_2001_code" INTEGER,
    "census_2011_code" INTEGER,
    "snapshot_date" TEXT NOT NULL,
    "verification_status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "record_status" TEXT,
    "effective_from" TEXT,
    "effective_to" TEXT,
    "source_filename" TEXT NOT NULL,
    "source_sheet" TEXT,
    "source_row" INTEGER,
    "source_modified_date" TEXT,
    "hierarchy_valid" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdministrativeUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdministrativeAlias" (
    "id" TEXT NOT NULL,
    "administrative_unit_id" TEXT NOT NULL,
    "alias_original" TEXT NOT NULL,
    "normalized_alias" TEXT NOT NULL,
    "source_system" TEXT NOT NULL,
    "review_status" TEXT NOT NULL DEFAULT 'APPROVED',
    "evidence_source" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdministrativeAlias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdministrativeMapping" (
    "id" TEXT NOT NULL,
    "source_system" TEXT NOT NULL,
    "source_record_key" TEXT NOT NULL,
    "source_name" TEXT NOT NULL,
    "source_normalized_name" TEXT NOT NULL,
    "source_unit_type" TEXT,
    "target_level" TEXT NOT NULL,
    "administrative_unit_id" TEXT,
    "matched_lgd_code" INTEGER,
    "matching_method" TEXT,
    "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "mapping_status" TEXT NOT NULL,
    "review_status" TEXT NOT NULL,
    "evidence_source" TEXT,
    "candidates_json" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdministrativeMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdministrativeMappingReview" (
    "id" TEXT NOT NULL,
    "administrative_mapping_id" TEXT NOT NULL,
    "reviewer_id" TEXT,
    "decision" TEXT NOT NULL,
    "notes" TEXT,
    "reviewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdministrativeMappingReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdministrativeBoundaryReference" (
    "id" TEXT NOT NULL,
    "administrative_unit_id" TEXT NOT NULL,
    "boundary_vintage" TEXT NOT NULL,
    "geometry_source" TEXT NOT NULL,
    "geometry_valid" BOOLEAN NOT NULL DEFAULT false,
    "feature_lgd_code" INTEGER,
    "validation_status" TEXT NOT NULL DEFAULT 'PENDING_BOUNDARY_IMPORT',
    "validation_notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdministrativeBoundaryReference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdministrativeUnit_lgd_code_idx" ON "AdministrativeUnit"("lgd_code");

-- CreateIndex
CREATE INDEX "AdministrativeUnit_state_lgd_code_idx" ON "AdministrativeUnit"("state_lgd_code");

-- CreateIndex
CREATE INDEX "AdministrativeUnit_district_lgd_code_idx" ON "AdministrativeUnit"("district_lgd_code");

-- CreateIndex
CREATE INDEX "AdministrativeUnit_subdistrict_lgd_code_idx" ON "AdministrativeUnit"("subdistrict_lgd_code");

-- CreateIndex
CREATE INDEX "AdministrativeUnit_admin_unit_normalized_name_idx" ON "AdministrativeUnit"("admin_unit_normalized_name");

-- CreateIndex
CREATE INDEX "AdministrativeUnit_verification_status_idx" ON "AdministrativeUnit"("verification_status");

-- CreateIndex
CREATE UNIQUE INDEX "AdministrativeUnit_admin_level_lgd_code_snapshot_date_key" ON "AdministrativeUnit"("admin_level", "lgd_code", "snapshot_date");

-- CreateIndex
CREATE INDEX "AdministrativeAlias_normalized_alias_idx" ON "AdministrativeAlias"("normalized_alias");

-- CreateIndex
CREATE UNIQUE INDEX "AdministrativeAlias_administrative_unit_id_normalized_alias_key" ON "AdministrativeAlias"("administrative_unit_id", "normalized_alias", "source_system");

-- CreateIndex
CREATE INDEX "AdministrativeMapping_mapping_status_idx" ON "AdministrativeMapping"("mapping_status");

-- CreateIndex
CREATE INDEX "AdministrativeMapping_matched_lgd_code_idx" ON "AdministrativeMapping"("matched_lgd_code");

-- CreateIndex
CREATE UNIQUE INDEX "AdministrativeMapping_source_system_source_record_key_targe_key" ON "AdministrativeMapping"("source_system", "source_record_key", "target_level");

-- CreateIndex
CREATE INDEX "AdministrativeMappingReview_administrative_mapping_id_idx" ON "AdministrativeMappingReview"("administrative_mapping_id");

-- CreateIndex
CREATE INDEX "AdministrativeBoundaryReference_feature_lgd_code_idx" ON "AdministrativeBoundaryReference"("feature_lgd_code");

-- CreateIndex
CREATE UNIQUE INDEX "AdministrativeBoundaryReference_administrative_unit_id_boun_key" ON "AdministrativeBoundaryReference"("administrative_unit_id", "boundary_vintage");

-- AddForeignKey
ALTER TABLE "AdministrativeAlias" ADD CONSTRAINT "AdministrativeAlias_administrative_unit_id_fkey" FOREIGN KEY ("administrative_unit_id") REFERENCES "AdministrativeUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdministrativeMapping" ADD CONSTRAINT "AdministrativeMapping_administrative_unit_id_fkey" FOREIGN KEY ("administrative_unit_id") REFERENCES "AdministrativeUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdministrativeMappingReview" ADD CONSTRAINT "AdministrativeMappingReview_administrative_mapping_id_fkey" FOREIGN KEY ("administrative_mapping_id") REFERENCES "AdministrativeMapping"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdministrativeBoundaryReference" ADD CONSTRAINT "AdministrativeBoundaryReference_administrative_unit_id_fkey" FOREIGN KEY ("administrative_unit_id") REFERENCES "AdministrativeUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

