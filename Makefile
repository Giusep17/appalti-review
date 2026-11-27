.PHONY: help setup init-salt check-node lint test ingest-march ingest-2024 lineage rules-march rules-2024 seed-dry-run precision-sample web-verify verify-m1 verify-m2 verify-m3 verify-m4 verify

PYTHON ?= .venv/bin/python
PYTEST ?= .venv/bin/pytest
RUFF ?= .venv/bin/ruff
DATA_DIR ?= $(HOME)/Downloads/anac_test
OUT_DIR ?= data

help:
	@echo "Targets:"
	@echo "  setup         Create .venv and install offline pipeline dependencies"
	@echo "  init-salt     Generate persistent gitignored .local/hmac_salt (never commit)"
	@echo "  check-node    Verify Node 24.x is active on PATH"
	@echo "  ingest-march  Build March 2024 (N=1 regression fixture) silver snapshot"
	@echo "  ingest-2024   Build full-year 2024 (N=12) silver snapshot"
	@echo "  lineage       Run M2 counts-only delta lineage demo (parent-base guard + regen log)"
	@echo "  rules-march   Evaluate M3 red-flag rules on March 2024 regression fixture"
	@echo "  rules-2024    Evaluate M3 red-flag rules on full-year 2024 Lombardia snapshot"
	@echo "  seed-dry-run  Export PII-verified Postgres seed bundle to data/pg_seed_dry_run"
	@echo "  precision-sample  Export 30-case precision sheet to gitignored .local/precision_sample.csv"
	@echo "  test          Run full pytest suite"
	@echo "  lint          Run ruff check"
	@echo "  web-verify    Run Prisma validate/generate, tsc --noEmit, next lint, vitest, and next build"
	@echo "  verify-m1     Run M1 ingest + lint + M1 tests only"
	@echo "  verify-m2     Run M2 lineage + lint + M2 tests only"
	@echo "  verify-m3     Run M3 rules + seed-dry-run + lint + M3 tests only"
	@echo "  verify-m4     Run check-node + web-verify (Prisma, tsc, eslint, vitest, next build)"
	@echo "  verify        Full ordered verification: check-node -> ingest -> lineage -> rules -> seed-dry-run -> lint -> test -> web-verify"

setup:
	python3 -m venv .venv
	.venv/bin/pip install --upgrade pip
	.venv/bin/pip install -e ".[dev]"

init-salt:
	mkdir -p .local
	test -f .local/hmac_salt || (openssl rand -hex 32 > .local/hmac_salt && chmod 600 .local/hmac_salt)

check-node:
	@ver="$$(node -v 2>/dev/null || true)"; \
	case "$$ver" in \
		v24.*) echo "Node check OK: $$ver" ;; \
		"") echo "ERROR: node not found on PATH (required: Node 24.x). Install Node 24 or ensure it is on PATH." >&2; exit 1 ;; \
		*) echo "ERROR: Node 24.x required, found $$ver. Switch to Node 24.x before running make verify." >&2; exit 1 ;; \
	esac

ingest-march:
	$(PYTHON) -m pipeline.build_snapshot \
		--data-dir "$(DATA_DIR)" \
		--months 2024_03 \
		--out-db "$(OUT_DIR)/lombardia_2024_03.duckdb" \
		--out-manifest "$(OUT_DIR)/snapshot_manifest_2024_03.json"

ingest-2024:
	$(PYTHON) -m pipeline.build_snapshot \
		--data-dir "$(DATA_DIR)" \
		--out-db "$(OUT_DIR)/lombardia_2024.duckdb" \
		--out-manifest "$(OUT_DIR)/snapshot_manifest_2024.json"

lineage:
	$(PYTHON) -m pipeline.lineage_demo \
		--data-dir "$(DATA_DIR)" \
		--out-json "$(OUT_DIR)/lineage_summary.json" \
		--silver-db "$(OUT_DIR)/lombardia_2024.duckdb"

rules-march:
	$(PYTHON) -m pipeline.evaluate_rules \
		--silver-db "$(OUT_DIR)/lombardia_2024_03.duckdb" \
		--out-summary "$(OUT_DIR)/rule_summary_2024_03.json"

rules-2024:
	$(PYTHON) -m pipeline.evaluate_rules \
		--silver-db "$(OUT_DIR)/lombardia_2024.duckdb" \
		--out-summary "$(OUT_DIR)/rule_summary_2024.json"

seed-dry-run:
	$(PYTHON) -m pipeline.seed_postgres \
		--silver-db "$(OUT_DIR)/lombardia_2024.duckdb" \
		--manifest-json "$(OUT_DIR)/snapshot_manifest_2024.json" \
		--rule-summary-json "$(OUT_DIR)/rule_summary_2024.json" \
		--lineage-json "$(OUT_DIR)/lineage_summary.json" \
		--dry-run-dir "$(OUT_DIR)/pg_seed_dry_run"

precision-sample:
	$(PYTHON) -m pipeline.precision_sample \
		--silver-db "$(OUT_DIR)/lombardia_2024.duckdb" \
		--out-csv ".local/precision_sample.csv"

lint:
	$(RUFF) check pipeline tests

test:
	$(PYTEST)

VERIFY_DB_URL := postgresql://verify:verify@localhost:5432/appalti_review_verify
VERIFY_ENV = DATABASE_URL="$${DATABASE_URL:-$(VERIFY_DB_URL)}" DIRECT_URL="$${DIRECT_URL:-$${DATABASE_URL:-$(VERIFY_DB_URL)}}"

web-verify:
	$(VERIFY_ENV) npx prisma validate
	$(VERIFY_ENV) npx prisma generate
	npm run typecheck
	npm run lint
	npm test
	$(VERIFY_ENV) npm run build

verify-m1: ingest-march ingest-2024 lint
	$(PYTEST) tests/test_pii.py tests/test_ingest_synthetic.py tests/test_snapshot_integration.py

verify-m2: lineage lint
	$(PYTEST) tests/test_lineage.py

verify-m3: rules-march rules-2024 seed-dry-run lint
	$(PYTEST) tests/test_rules.py

verify-m4: check-node web-verify

verify: check-node ingest-march ingest-2024 lineage rules-march rules-2024 seed-dry-run lint test web-verify
