-- Bind every review disposition to the data snapshot and rule version it was made against,
-- and extend the append-only guarantee of `review_events` to TRUNCATE.
--
-- Existing rows predate snapshot binding and are labelled explicitly as legacy.

ALTER TABLE "review_cases"
    ADD COLUMN IF NOT EXISTS "snapshot_id" TEXT NOT NULL DEFAULT 'legacy-pre-snapshot-binding',
    ADD COLUMN IF NOT EXISTS "rule_version" TEXT NOT NULL DEFAULT 'legacy';

ALTER TABLE "review_events"
    ADD COLUMN IF NOT EXISTS "snapshot_id" TEXT NOT NULL DEFAULT 'legacy-pre-snapshot-binding',
    ADD COLUMN IF NOT EXISTS "rule_version" TEXT NOT NULL DEFAULT 'legacy';

-- Row-level BEFORE UPDATE OR DELETE triggers do not fire on TRUNCATE. Block it explicitly
-- for the audit log (and for review_cases, whose rows are referenced by the audit log).
CREATE OR REPLACE FUNCTION prevent_review_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: TRUNCATE is forbidden', TG_TABLE_NAME
        USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_review_events_no_truncate ON "review_events";
CREATE TRIGGER trg_review_events_no_truncate
    BEFORE TRUNCATE ON "review_events"
    FOR EACH STATEMENT
    EXECUTE FUNCTION prevent_review_truncate();

DROP TRIGGER IF EXISTS trg_review_cases_no_truncate ON "review_cases";
CREATE TRIGGER trg_review_cases_no_truncate
    BEFORE TRUNCATE ON "review_cases"
    FOR EACH STATEMENT
    EXECUTE FUNCTION prevent_review_truncate();

-- Least-privilege runtime role (run manually as the Neon owner; NOT executed by this migration
-- because role management is environment-specific). The Vercel runtime should connect as
-- `appalti_app`; migrations and `pipeline/seed_postgres.py` use the owner via DIRECT_URL.
--
--   CREATE ROLE appalti_app LOGIN PASSWORD '<generated>';
--   GRANT USAGE ON SCHEMA public TO appalti_app;
--   GRANT SELECT ON triage_tenders, flag_events, buyer_d1_patterns, buyer_supplier_patterns,
--                   tender_winners, tender_variants, metadata_artifacts TO appalti_app;
--   GRANT SELECT, INSERT, UPDATE ON review_cases TO appalti_app;
--   GRANT SELECT, INSERT ON review_events TO appalti_app;
--   -- DELETE only for the 7-day sandbox purge (the trigger still rejects official / fresh rows):
--   GRANT DELETE ON review_cases, review_events TO appalti_app;
--   -- No TRUNCATE, no DDL, no access to _prisma_migrations.
--   REVOKE ALL ON _prisma_migrations FROM appalti_app;
