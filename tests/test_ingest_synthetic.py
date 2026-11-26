"""Fast synthetic multi-month (N=2) unit tests for M1 ingest invariants."""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path

import duckdb
import pytest

from pipeline.build_snapshot import build_snapshot
from pipeline.config import ITALIAN_PERSON_CF_STRICT_REGEX, REDACTED_PERSON_NAME

CIG_HEADERS = [
    "cig", "cig_accordo_quadro", "numero_gara", "oggetto_gara", "importo_complessivo_gara",
    "n_lotti_componenti", "oggetto_lotto", "importo_lotto", "oggetto_principale_contratto",
    "stato", "settore", "luogo_istat", "provincia", "data_pubblicazione", "data_scadenza_offerta",
    "cod_tipo_scelta_contraente", "tipo_scelta_contraente", "cod_modalita_realizzazione",
    "modalita_realizzazione", "codice_ausa", "cf_amministrazione_appaltante",
    "denominazione_amministrazione_appaltante", "sezione_regionale", "id_centro_costo",
    "denominazione_centro_costo", "anno_pubblicazione", "mese_pubblicazione", "cod_cpv",
    "descrizione_cpv", "flag_prevalente", "FLAG_URGENZA", "MOTIVO_URGENZA",
    "IMPORTO_SICUREZZA", "FLAG_PNRR_PNC",
]

AGG_HEADERS = [
    "cig", "data_aggiudicazione_definitiva", "esito", "criterio_aggiudicazione",
    "numero_offerte_ammesse", "numero_offerte_escluse", "importo_aggiudicazione",
    "ribasso_aggiudicazione", "num_imprese_offerenti", "id_aggiudicazione",
    "num_imprese_invitate", "FLAG_PROC_ACCELERATA",
]

WIN_HEADERS = ["cig", "ruolo", "codice_fiscale", "denominazione", "tipo_soggetto", "id_aggiudicazione"]
PART_HEADERS = ["cig", "ruolo", "codice_fiscale", "denominazione", "tipo_soggetto"]
VAR_HEADERS = [
    "id_variante", "cod_motivo_variante", "motivo_variante", "data_approvazione_variante",
    "cig", "id_aggiudicazione", "CIG_PROROGA", "DATA_ATTO_AGGIUNTIVO",
]
SUB_HEADERS = [
    "cig", "id_subappalto", "cf_subappaltante", "data_autorizzazione", "oggetto",
    "classe_importo", "cod_cpv", "codice_fiscale", "denominazione", "ruolo", "tipo_soggetto",
]
CUP_HEADERS = ["CIG", "CUP"]


def _write_csv(path: Path, headers: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=headers, delimiter=";", quotechar='"', quoting=csv.QUOTE_MINIMAL)
        w.writeheader()
        for r in rows:
            w.writerow({h: r.get(h, "") for h in headers})


def _make_cig_row(
    cig: str,
    month: str,
    *,
    buyer_cf: str = "01234567890",
    buyer_name: str = "COMUNE DI TEST",
    proc: str = "AFFIDAMENTO DIRETTO",
    mod_real: str = "CONTRATTO D'APPALTO",
    cig_aq: str = "",
    cpv: str = "45000000-7",
    flag_prev: str = "1",
    lotto: str = "139000.0",
    settore: str = "SETTORI ORDINARI",
    pub: str = "2024-01-10",
    scad: str = "2024-01-10",
    pnrr: str = "0",
) -> dict[str, str]:
    return {
        "cig": cig,
        "cig_accordo_quadro": cig_aq,
        "numero_gara": f"G_{cig}",
        "oggetto_gara": f"GARA {cig}",
        "importo_complessivo_gara": lotto,
        "n_lotti_componenti": "1",
        "oggetto_lotto": f"LOTTO {cig}",
        "importo_lotto": lotto,
        "oggetto_principale_contratto": "SERVIZI",
        "stato": "ATTIVO",
        "settore": settore,
        "data_pubblicazione": pub,
        "data_scadenza_offerta": scad,
        "tipo_scelta_contraente": proc,
        "modalita_realizzazione": mod_real,
        "cf_amministrazione_appaltante": buyer_cf,
        "denominazione_amministrazione_appaltante": buyer_name,
        "sezione_regionale": "SEZIONE REGIONALE LOMBARDIA",
        "anno_pubblicazione": "2024",
        "mese_pubblicazione": month,
        "cod_cpv": cpv,
        "descrizione_cpv": "DESC",
        "flag_prevalente": flag_prev,
        "FLAG_URGENZA": "1",
        "MOTIVO_URGENZA": "NON APPLICABILE",
        "IMPORTO_SICUREZZA": "0",
        "FLAG_PNRR_PNC": pnrr,
    }


def _build_synthetic_fixture(tmp_path: Path) -> Path:
    data_dir = tmp_path / "anac"
    data_dir.mkdir()

    # Month 1: 1 standalone direct (with multi-CPV), 1 health buyer (ASST), 1 multi-CPV health leak test
    m1_rows = [
        _make_cig_row("B000000001", "01", cpv="50000000-5", flag_prev="1", pnrr="1"),
        _make_cig_row("B000000001", "01", cpv="50100000-6", flag_prev="0", pnrr="1"),
        _make_cig_row("B000000002", "01", buyer_name="AZIENDA SOCIO-SANITARIA TERRITORIALE TEST"),
        _make_cig_row("B000000003", "01", cpv="33100000-1", flag_prev="0"),
        _make_cig_row("B000000003", "01", cpv="72000000-5", flag_prev="1"),
    ]
    # Month 2: 1 competitive open tender (with RTI consortium participants), 1 framework call-off
    m2_rows = [
        _make_cig_row(
            "B000000004", "02", proc="PROCEDURA APERTA", lotto="500000.0",
            pub="2024-02-01", scad="2024-02-15",
        ),
        _make_cig_row(
            "B000000005", "02", proc="AFFIDAMENTO DIRETTO", cig_aq="9999999999",
            mod_real="CONTRATTO D'APPALTO DISCENDENTE DA ACCORDO QUADRO/CONVENZIONE SENZA SUCCESSIVO CONFRONTO COMPETITIVO",
        ),
    ]
    _write_csv(data_dir / "cig_csv_2024_01.csv", CIG_HEADERS, m1_rows)
    _write_csv(data_dir / "cig_csv_2024_02.csv", CIG_HEADERS, m2_rows)

    # Awards: notice B000000001 and B000000004 SHARE the same id_aggiudicazione '9001'
    _write_csv(data_dir / "aggiudicazioni_csv.csv", AGG_HEADERS, [
        {
            "cig": "B000000001", "id_aggiudicazione": "9001", "importo_aggiudicazione": "139000.0",
            "data_aggiudicazione_definitiva": "2024-01-12", "num_imprese_offerenti": "",
            "numero_offerte_ammesse": "", "numero_offerte_escluse": "",
        },
        {
            "cig": "B000000004", "id_aggiudicazione": "9001", "importo_aggiudicazione": "450000.0",
            "data_aggiudicazione_definitiva": "2024-03-01", "num_imprese_offerenti": "1",
            "numero_offerte_ammesse": "2", "numero_offerte_escluse": "",
        },
    ])

    # Winners: 1 sole trader (16-char CF!) on B000000001, 1 corporate with leading apostrophe on B000000004,
    # and 1 orphan row with wrong id_aggiudicazione '9999'
    _write_csv(data_dir / "aggiudicatari_csv.csv", WIN_HEADERS, [
        {
            "cig": "B000000001", "id_aggiudicazione": "9001", "codice_fiscale": "RSSMRA80A01F205X",
            "denominazione": "ROSSI MARIO DITTA INDIVIDUALE", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO",
            "tipo_soggetto": "IMPRESA",
        },
        {
            "cig": "B000000004", "id_aggiudicazione": "9001", "codice_fiscale": "'09876543210",
            "denominazione": "COSTRUZIONI ALPHA S.R.L.", "ruolo": "MANDATARIA", "tipo_soggetto": "IMPRESA",
        },
        {
            "cig": "B000000004", "id_aggiudicazione": "9999", "codice_fiscale": "11111111111",
            "denominazione": "ORPHAN CO", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "tipo_soggetto": "IMPRESA",
        },
    ])

    # Participants on B000000004: 2 real offers (1 RTI of 3 firms + 1 standalone sole trader) + 1 exact dup
    _write_csv(data_dir / "partecipanti_csv.csv", PART_HEADERS, [
        {"cig": "B000000004", "ruolo": "MANDATARIA", "codice_fiscale": "09876543210", "denominazione": "ALPHA", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "MANDANTE", "codice_fiscale": "22222222222", "denominazione": "BETA", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "IMPRESA AUSILIARIA", "codice_fiscale": "33333333333", "denominazione": "GAMMA", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "codice_fiscale": "BNCLGU75B02F205Y", "denominazione": "BIANCHI LUIGI", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "codice_fiscale": "BNCLGU75B02F205Y", "denominazione": "BIANCHI LUIGI", "tipo_soggetto": "IMPRESA"},
    ])

    # Variants: 1 valid with NELLU2019APPALTO corruption + 1 orphan
    _write_csv(data_dir / "varianti_csv.csv", VAR_HEADERS, [
        {
            "id_variante": "V1", "cod_motivo_variante": "1",
            "motivo_variante": "LAVORI SUPPLEMENTARI NON INCLUSI NELLU2019APPALTO INIZIALE",
            "data_approvazione_variante": "2024-06-01", "cig": "B000000004", "id_aggiudicazione": "9001",
        },
        {
            "id_variante": "V_ORPH", "cod_motivo_variante": "1",
            "motivo_variante": "ORPHAN", "data_approvazione_variante": "2024-06-01",
            "cig": "B000000004", "id_aggiudicazione": "9999",
        },
    ])

    _write_csv(data_dir / "subappalti_csv.csv", SUB_HEADERS, [
        {
            "cig": "B000000004", "id_subappalto": "S1", "cf_subappaltante": "09876543210",
            "data_autorizzazione": "2024-05-01", "oggetto": "SCAVI", "classe_importo": "A",
            "cod_cpv": "45112000-5", "codice_fiscale": "VRDGPP85C03F205Z",
            "denominazione": "VERDI GIUSEPPE", "ruolo": "SUBAPPALTATORE", "tipo_soggetto": "IMPRESA",
        }
    ])

    _write_csv(data_dir / "cup_csv.csv", CUP_HEADERS, [
        {"CIG": "B000000001", "CUP": "J12B24000010001"},
    ])
    return data_dir


def test_synthetic_multi_month_ingest_invariants(tmp_path: Path) -> None:
    data_dir = _build_synthetic_fixture(tmp_path)
    out_db = tmp_path / "silver.duckdb"
    out_manifest = tmp_path / "manifest.json"

    payload = build_snapshot(data_dir=data_dir, out_db=out_db, out_manifest=out_manifest)

    # Multi-month manifest checks
    assert payload["months_loaded"] == ["2024_01", "2024_02"]
    assert len(payload["per_month_counts"]) == 2
    assert payload["silver_counts"]["tenders"] == 3  # B1, B4, B5 (B2 health name, B3 multi-CPV 33*)
    assert payload["silver_counts"]["direct_standalone_non_ordinary_settore"] == 0
    assert payload["silver_counts"]["join_orphans"] == 2  # 1 winner orphan + 1 variant orphan
    assert payload["silver_counts"]["distinct_natural_persons_masked"] == 3

    con = duckdb.connect(str(out_db), read_only=True)
    # Health filter excluded B2 and B3; B1 deduped with prevalent CPV 50000000-5 and aux 50100000-6
    cigs = [r[0] for r in con.execute("SELECT cig FROM tenders ORDER BY cig").fetchall()]
    assert cigs == ["B000000001", "B000000004", "B000000005"]
    assert con.execute("SELECT cod_cpv FROM tenders WHERE cig='B000000001'").fetchone()[0] == "50000000-5"
    assert con.execute("SELECT cod_cpv FROM tender_cpv_aux WHERE cig='B000000001'").fetchone()[0] == "50100000-6"

    # Composite join prevented Cartesian explosion across shared id_aggiudicazione '9001'
    assert con.execute("SELECT COUNT(*) FROM winners").fetchone()[0] == 2
    assert con.execute("SELECT supplier_key FROM winners WHERE cig='B000000004'").fetchone()[0] == "09876543210"

    # Consortium-aware offer count on B4: 4 distinct CFs -> 2 offers (MANDATARIA + MONOSOGGETTIVO)
    ps = con.execute(
        "SELECT part_cf_count, part_offer_count, part_secondary_member_count FROM participant_summary WHERE cig='B000000004'"
    ).fetchone()
    assert ps == (4, 2, 2)

    # Variant encoding normalization
    motivo = con.execute("SELECT motivo_variante FROM variants WHERE cig='B000000004'").fetchone()[0]
    assert "NELL'APPALTO" in motivo and "NELLU2019APPALTO" not in motivo

    # Zero 16-char natural-person CF or sole-trader name leakage anywhere in DB or manifest
    strict_cf = re.compile(ITALIAN_PERSON_CF_STRICT_REGEX)
    for (tbl,) in con.execute("SHOW TABLES").fetchall():
        for row in con.execute(f"SELECT * FROM {tbl}").fetchall():
            row_str = " ".join("" if v is None else str(v) for v in row)
            assert not strict_cf.search(row_str), f"PII leak in {tbl}: {row_str}"
            assert "ROSSI MARIO" not in row_str
            assert "BIANCHI LUIGI" not in row_str
            assert "VERDI GIUSEPPE" not in row_str

    w_person = con.execute(
        "SELECT supplier_key, supplier_name, is_natural_person FROM winners WHERE cig='B000000001'"
    ).fetchone()
    assert w_person[0].startswith("PERSON_")
    assert w_person[1] == REDACTED_PERSON_NAME
    assert w_person[2] is True

    manifest_txt = out_manifest.read_text(encoding="utf-8")
    assert not strict_cf.search(manifest_txt)
    assert json.loads(manifest_txt)["silver_counts"]["tenders"] == 3
    con.close()


def test_month_consistency_mismatch_raises(tmp_path: Path) -> None:
    data_dir = _build_synthetic_fixture(tmp_path)
    # Corrupt month column in cig_csv_2024_01.csv
    bad_rows = [_make_cig_row("B000000099", "02")]
    _write_csv(data_dir / "cig_csv_2024_01.csv", CIG_HEADERS, bad_rows)
    with pytest.raises(ValueError, match="Month consistency violation"):
        build_snapshot(
            data_dir=data_dir,
            out_db=tmp_path / "bad.duckdb",
            out_manifest=tmp_path / "bad.json",
            months=["2024_01"],
        )
