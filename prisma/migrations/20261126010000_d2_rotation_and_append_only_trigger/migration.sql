-- Add D2 rotation status column (NOT_EVALUABLE vs CONSECUTIVE_FLAGGED vs ROTATED_DIFFERENT_SUPPLIER vs EXEMPT_LT_5K)
-- and enforce append-only immutability on `review_events` at the Postgres trigger level.

ALTER TABLE "triage_tenders"
    ADD COLUMN IF NOT EXISTS "d2_rotation_status" TEXT NOT NULL DEFAULT 'NOT_APPLICABLE';

CREATE OR REPLACE FUNCTION prevent_review_events_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'review_events is append-only: UPDATE is forbidden (event_id=%)', OLD.id
            USING ERRCODE = '55000';
    END IF;

    IF TG_OP = 'DELETE' THEN
        -- Official audit records and active (<7 day) sandbox records can never be deleted.
        -- Only expired (>7 day) sandbox rows may be garbage-collected by the retention purge.
        IF OLD.scope_key LIKE 'sandbox_%'
           AND OLD.created_at < (NOW() - INTERVAL '7 days') THEN
            RETURN OLD;
        END IF;

        RAISE EXCEPTION 'review_events is append-only: DELETE is forbidden for scope_key=% (event_id=%)',
            OLD.scope_key, OLD.id
            USING ERRCODE = '55000';
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_review_events_append_only ON "review_events";

CREATE TRIGGER trg_review_events_append_only
    BEFORE UPDATE OR DELETE ON "review_events"
    FOR EACH ROW
    EXECUTE FUNCTION prevent_review_events_mutation();
