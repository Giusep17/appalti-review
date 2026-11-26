-- Initial Appalti Review Postgres schema
-- Matches `pipeline/seed_postgres.py` (`POSTGRES_ANALYTIC_DDL`) + transactional writeback tables.
-- Deliberately omits a FK from `review_cases.cig` -> `triage_tenders.cig` so offline snapshot
-- re-seeding (`TRUNCATE TABLE triage_tenders`) never disrupts analyst review history.

CREATE TYPE "ReviewStatus" AS ENUM (
    'NEW',
    'UNDER_REVIEW',
    'DISMISSED_BENIGN',
    'REQUEST_DOCS',
    'ESCALATE_AUDIT'
);

CREATE TABLE IF NOT EXISTS "triage_tenders" (
    "cig" TEXT NOT NULL,
    "source_month" TEXT NOT NULL,
    "proc_bucket" TEXT NOT NULL,
    "tipo_scelta_contraente" TEXT NOT NULL,
    "oggetto_principale_contratto" TEXT NOT NULL,
    "oggetto_lotto" TEXT NOT NULL,
    "cod_cpv" TEXT NOT NULL,
    "cpv_division" TEXT NOT NULL,
    "cpv_group" TEXT NOT NULL,
    "importo_complessivo_gara" DOUBLE PRECISION,
    "importo_lotto" DOUBLE PRECISION,
    "importo_aggiudicazione" DOUBLE PRECISION,
    "effective_value" DOUBLE PRECISION NOT NULL,
    "data_pubblicazione" DATE,
    "data_scadenza_offerta" DATE,
    "window_days" INTEGER,
    "data_aggiudicazione_definitiva" DATE,
    "buyer_key" TEXT NOT NULL,
    "buyer_name" TEXT NOT NULL,
    "winner_count" INTEGER,
    "primary_supplier_key" TEXT,
    "primary_supplier_name" TEXT,
    "has_natural_person_winner" BOOLEAN NOT NULL,
    "is_pnrr_pnc" BOOLEAN NOT NULL,
    "cup_count" INTEGER NOT NULL,
    "has_single_offer_attr" BOOLEAN NOT NULL,
    "c1_provenance_badge" TEXT NOT NULL,
    "c1_structural_tag" TEXT NOT NULL,
    "has_false_single_bid_conflict" BOOLEAN NOT NULL,
    "is_near_cap_attr" BOOLEAN NOT NULL,
    "has_repeat_supplier_attr" BOOLEAN NOT NULL,
    "c3_below_30d_tier" TEXT NOT NULL,
    "variant_count" INTEGER NOT NULL,
    "cig_flag_count" INTEGER NOT NULL,
    "pair_buyer_flag_count" INTEGER NOT NULL,
    "secondary_flag_count" INTEGER NOT NULL,
    "c1_cooccurrence_count" INTEGER NOT NULL,
    "total_triage_signals" INTEGER NOT NULL,
    "ui_rule_ids_json" JSONB NOT NULL,

    CONSTRAINT "triage_tenders_pkey" PRIMARY KEY ("cig")
);

CREATE TABLE IF NOT EXISTS "flag_events" (
    "cig" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "rule_scope" TEXT NOT NULL,
    "ui_role" TEXT NOT NULL,
    "show_in_ui" BOOLEAN NOT NULL,
    "statutory_ref" TEXT NOT NULL,
    "evidence_json" JSONB NOT NULL,
    "benign_explanation" TEXT NOT NULL,

    CONSTRAINT "flag_events_pkey" PRIMARY KEY ("cig", "rule_id")
);

CREATE TABLE IF NOT EXISTS "buyer_d1_patterns" (
    "buyer_key" TEXT NOT NULL,
    "buyer_name" TEXT NOT NULL,
    "standalone_awards" INTEGER NOT NULL,
    "near_cap_90_count" INTEGER NOT NULL,
    "near_cap_95_count" INTEGER NOT NULL,
    "over_cap_count" INTEGER NOT NULL,
    "total_standalone_value" DOUBLE PRECISION NOT NULL,
    "near_cap_value" DOUBLE PRECISION NOT NULL,
    "near_cap_share" DOUBLE PRECISION NOT NULL,
    "ratio_vs_regional_base" DOUBLE PRECISION,
    "is_buyer_bunching_flagged" BOOLEAN NOT NULL,

    CONSTRAINT "buyer_d1_patterns_pkey" PRIMARY KEY ("buyer_key")
);

CREATE TABLE IF NOT EXISTS "buyer_supplier_patterns" (
    "pattern_family" TEXT NOT NULL,
    "pattern_type" TEXT NOT NULL,
    "buyer_key" TEXT NOT NULL,
    "buyer_name" TEXT NOT NULL,
    "supplier_key" TEXT NOT NULL,
    "supplier_name" TEXT NOT NULL,
    "supplier_is_natural_person" BOOLEAN NOT NULL,
    "detail_bucket" TEXT NOT NULL,
    "cig_count" INTEGER NOT NULL,
    "metric_count" INTEGER NOT NULL,
    "consecutive_cig_count" INTEGER,
    "is_flagged" BOOLEAN NOT NULL,
    "total_value" DOUBLE PRECISION NOT NULL,
    "spend_share" DOUBLE PRECISION,
    "cigs_json" JSONB NOT NULL,
    "flagged_cigs_json" JSONB NOT NULL,

    CONSTRAINT "buyer_supplier_patterns_pkey" PRIMARY KEY ("pattern_family", "pattern_type", "buyer_key", "supplier_key", "detail_bucket")
);

CREATE TABLE IF NOT EXISTS "tender_winners" (
    "id" SERIAL NOT NULL,
    "cig" TEXT NOT NULL,
    "id_aggiudicazione" TEXT NOT NULL,
    "supplier_key" TEXT NOT NULL,
    "supplier_cf_class" TEXT NOT NULL,
    "is_natural_person" BOOLEAN NOT NULL,
    "supplier_name" TEXT NOT NULL,
    "ruolo" TEXT NOT NULL,
    "tipo_soggetto" TEXT NOT NULL,

    CONSTRAINT "tender_winners_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "tender_variants" (
    "id" SERIAL NOT NULL,
    "cig" TEXT NOT NULL,
    "id_aggiudicazione" TEXT NOT NULL,
    "variant_key" TEXT NOT NULL,
    "cod_motivo_variante" TEXT NOT NULL,
    "motivo_variante" TEXT NOT NULL,
    "data_approvazione_variante" DATE,
    "data_atto_aggiuntivo" DATE,

    CONSTRAINT "tender_variants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "metadata_artifacts" (
    "artifact_key" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metadata_artifacts_pkey" PRIMARY KEY ("artifact_key")
);

CREATE TABLE IF NOT EXISTS "review_cases" (
    "id" TEXT NOT NULL,
    "cig" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL DEFAULT 'official',
    "status" "ReviewStatus" NOT NULL DEFAULT 'NEW',
    "reason_code" TEXT,
    "benign_checks_json" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT NOT NULL DEFAULT '',
    "actor_label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "review_cases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "review_events" (
    "id" TEXT NOT NULL,
    "review_case_id" TEXT NOT NULL,
    "cig" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "from_status" "ReviewStatus",
    "to_status" "ReviewStatus" NOT NULL,
    "reason_code" TEXT,
    "benign_checks_json" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT NOT NULL DEFAULT '',
    "actor_mode" TEXT NOT NULL,
    "actor_label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_triage_queue_rank"
    ON "triage_tenders"("total_triage_signals" DESC, "secondary_flag_count" DESC, "effective_value" DESC, "cig" ASC);
CREATE INDEX IF NOT EXISTS "idx_triage_bucket" ON "triage_tenders"("proc_bucket");
CREATE INDEX IF NOT EXISTS "idx_triage_buyer" ON "triage_tenders"("buyer_key");
CREATE INDEX IF NOT EXISTS "idx_flag_events_rule" ON "flag_events"("rule_id");
CREATE INDEX IF NOT EXISTS "idx_winners_cig" ON "tender_winners"("cig");
CREATE INDEX IF NOT EXISTS "idx_variants_cig" ON "tender_variants"("cig");

CREATE UNIQUE INDEX IF NOT EXISTS "review_cases_cig_scope_key_key" ON "review_cases"("cig", "scope_key");
CREATE INDEX IF NOT EXISTS "review_cases_scope_key_status_idx" ON "review_cases"("scope_key", "status");
CREATE INDEX IF NOT EXISTS "review_cases_cig_idx" ON "review_cases"("cig");
CREATE INDEX IF NOT EXISTS "review_events_cig_scope_key_created_at_idx" ON "review_events"("cig", "scope_key", "created_at");

ALTER TABLE "review_events"
    ADD CONSTRAINT "review_events_review_case_id_fkey"
    FOREIGN KEY ("review_case_id") REFERENCES "review_cases"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
