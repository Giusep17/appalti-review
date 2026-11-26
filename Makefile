.PHONY: help setup init-salt lint test ingest-march ingest-2024 verify-m1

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
	@echo "  test          Run pytest suite (unit + integration if built snapshots exist)"
	@echo "  lint          Run ruff check"
	@echo "  verify-m1     Run ingest-march, ingest-2024, lint, and full pytest"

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

lint:
	$(RUFF) check pipeline tests

test:
	$(PYTEST)

verify-m1: ingest-march ingest-2024 lint test
