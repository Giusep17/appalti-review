.PHONY: help setup init-salt lint test ingest-march ingest-2024 lineage rules-march rules-2024 seed-dry-run verify-m1 verify-m2 verify-m3

PYTHON ?= .venv/bin/python
PYTEST ?= .venv/bin/pytest
RUFF ?= .venv/bin/ruff
DATA_DIR ?= $(HOME)/Downloads/anac_test
OUT_DIR ?= data

help:
	@echo "Targets:"
	@echo "  setup         Create .venv and install offline pipeline dependencies"
	@echo "  init-salt     Generate persistent gitignored .local/hmac_salt (never commit)"
	@echo "  ingest-march  Build March 2024 (N=1 regression fixture) silver snapshot"
	@echo "  ingest-2024   Build full-year 2024 (N=12) silver snapshot"
	@echo "  lineage       Run M2 counts-only delta lineage demo (parent-base guard + regen log)"
	@echo "  rules-march   Evaluate M3 red-flag rules on March 2024 regression fixture"
	@echo "  rules-2024    Evaluate M3 red-flag rules on full-year 2024 Lombardia snapshot"
	@echo "  seed-dry-run  Export PII-verified Postgres seed bundle to data/pg_seed_dry_run"
	@echo "  test          Run pytest suite (unit + integration if built snapshots exist)"
	@echo "  lint          Run ruff check"
	@echo "  verify-m1     Run ingest-march, ingest-2024, lint, and full pytest"
	@echo "  verify-m2     Run lineage, lint, and full pytest"
	@echo "  verify-m3     Run rules-march, rules-2024, seed-dry-run, lint, and full pytest"

setup:
	python3 -m venv .venv
	.venv/bin/pip install --upgrade pip
	.venv/bin/pip install -e ".[dev]"

init-salt:
	mkdir -p .local
	test -f .local/hmac_salt || (openssl rand -hex 32 > .local/hmac_salt && chmod 600 .local/hmac_salt)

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

lint:
	$(RUFF) check pipeline tests

test:
	$(PYTEST)

verify-m1: ingest-march ingest-2024 lint test

verify-m2: lineage lint test

verify-m3: rules-march rules-2024 seed-dry-run lint test
