"""Fast synthetic multi-month (N=2) unit tests for M1 ingest + hardened PII invariants."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import duckdb
import pytest

from pipeline.build_snapshot import build_snapshot
from pipeline.config import REDACTED_PERSON_NAME, REDACTED_PROFESSIONAL_TEXT
from pipeline.pii import (
    contains_embedded_personal_cf,
    has_freetext_title_leak,
    is_title_prefixed_entity_name,
)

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
    numero_gara: str | None = None,
    oggetto_lotto: str | None = None,
    oggetto_gara: str | None = None,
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
        "numero_gara": numero_gara or f"G_{cig}",
        "oggetto_gara": oggetto_gara or f"GARA {cig}",
        "importo_complessivo_gara": lotto,
        "n_lotti_componenti": "1",
        "oggetto_lotto": oggetto_lotto or f"LOTTO {cig}",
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

    # Month 1:
    # - B1: multi-CPV + free-text professional name & embedded CF + numero_gara embedded CF
    # - B2: health buyer (excluded)
    # - B3: multi-CPV health leak test (excluded)
    # - B6: standalone direct for 11d DITTA INDIVIDUALE + title-prefix + bare-name + OTHER embedded CF tests
    m1_rows = [
        _make_cig_row(
            "B000000001", "01", cpv="50000000-5", flag_prev="1", pnrr="1",
            numero_gara="001-RSSMRA80A01F205X",
            oggetto_gara="INCARICO ALL'AVV. MARIO ROSSI (C.F. RSSMRA80A01F205X) PER DIFESA",
            oggetto_lotto="SERVIZIO TECNICO ING. PAOLO BIANCHI E GEOM.VERDI",
        ),
        _make_cig_row("B000000001", "01", cpv="50100000-6", flag_prev="0", pnrr="1"),
        _make_cig_row("B000000002", "01", buyer_name="AZIENDA SOCIO-SANITARIA TERRITORIALE TEST"),
        _make_cig_row("B000000003", "01", cpv="33100000-1", flag_prev="0"),
        _make_cig_row("B000000003", "01", cpv="72000000-5", flag_prev="1"),
        _make_cig_row("B000000006", "01", cpv="71000000-8", flag_prev="1"),
    ]
    # Month 2:
    # - B4: competitive open tender (RTI consortium participants + embedded OTHER CF + title-prefix)
    # - B5: framework call-off
    m2_rows = [
        _make_cig_row(
            "B000000004", "02", proc="PROCEDURA APERTA", lotto="500000.0",
            pub="2024-02-01", scad="2024-02-15",
            oggetto_lotto="ATTO DI NOMINA AL NOTAIO MARIO FERRARI PER ROGITO",
        ),
        # Public body with a bare 3-word name: must NOT be masked as a sole trader
        _make_cig_row(
            "B000000005", "02", proc="AFFIDAMENTO DIRETTO", cig_aq="9999999999",
            mod_real="CONTRATTO D'APPALTO DISCENDENTE DA ACCORDO QUADRO/CONVENZIONE SENZA SUCCESSIVO CONFRONTO COMPETITIVO",
            buyer_cf="02345678901", buyer_name="AUTOMOBILE CLUB TEST",
        ),
    ]
    _write_csv(data_dir / "cig_csv_2024_01.csv", CIG_HEADERS, m1_rows)
    _write_csv(data_dir / "cig_csv_2024_02.csv", CIG_HEADERS, m2_rows)

    # Awards: B1 and B4 share id_aggiudicazione '9001'
    _write_csv(data_dir / "aggiudicazioni_csv.csv", AGG_HEADERS, [
        {
            "cig": "B000000001", "id_aggiudicazione": "9001", "importo_aggiudicazione": "139000.0",
            "data_aggiudicazione_definitiva": "2024-01-12", "num_imprese_offerenti": "",
            "numero_offerte_ammesse": "", "numero_offerte_escluse": "",
        },
        {
            "cig": "B000000006", "id_aggiudicazione": "9006", "importo_aggiudicazione": "20000.0",
            "data_aggiudicazione_definitiva": "2024-01-15", "num_imprese_offerenti": "",
            "numero_offerte_ammesse": "", "numero_offerte_escluse": "",
        },
        {
            "cig": "B000000004", "id_aggiudicazione": "9001", "importo_aggiudicazione": "450000.0",
            "data_aggiudicazione_definitiva": "2024-03-01", "num_imprese_offerenti": "1",
            "numero_offerte_ammesse": "2", "numero_offerte_escluse": "",
        },
    ])

    # Winners covering ALL 5 PII cases:
    # - 16-char CF (RSSMRA80A01F205X) on B1
    # - 11-digit DITTA INDIVIDUALE (11111111112) on B6 -> propagates even if IMPRESA on B4
    # - 11-digit title-prefixed name (ARCH. CARLO NERI) on B6
    # - Embedded personal CF inside OTHER-class code (FRNGPP70D04F205K/01963200355) on B6
    # - 11-digit bare 2-word natural person name (FERRARI LUCA) on B6
    # - Corporate with leading apostrophe ('09876543210, COSTRUZIONI ALPHA S.R.L.) on B4 -> unmasked
    # - Orphan row (id_aggiudicazione 9999) -> quarantined
    _write_csv(data_dir / "aggiudicatari_csv.csv", WIN_HEADERS, [
        {
            "cig": "B000000001", "id_aggiudicazione": "9001", "codice_fiscale": "RSSMRA80A01F205X",
            "denominazione": "ROSSI MARIO DITTA INDIVIDUALE", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO",
            "tipo_soggetto": "IMPRESA",
        },
        {
            "cig": "B000000006", "id_aggiudicazione": "9006", "codice_fiscale": "11111111112",
            "denominazione": "OFFICINA BIANCHI", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO",
            "tipo_soggetto": "DITTA INDIVIDUALE",
        },
        {
            "cig": "B000000006", "id_aggiudicazione": "9006", "codice_fiscale": "11111111113",
            "denominazione": "ARCH. CARLO NERI", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO",
            "tipo_soggetto": "IMPRESA",
        },
        {
            "cig": "B000000006", "id_aggiudicazione": "9006",
            "codice_fiscale": "FRNGPP70D04F205K/01963200355",
            "denominazione": "STUDIO FRANCO", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO",
            "tipo_soggetto": "IMPRESA",
        },
        {
            "cig": "B000000006", "id_aggiudicazione": "9006", "codice_fiscale": "11111111114",
            "denominazione": "FERRARI LUCA", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO",
            "tipo_soggetto": "IMPRESA",
        },
        {
            "cig": "B000000004", "id_aggiudicazione": "9001", "codice_fiscale": "'09876543210",
            "denominazione": "COSTRUZIONI ALPHA S.R.L.", "ruolo": "MANDATARIA", "tipo_soggetto": "IMPRESA",
        },
        {
            "cig": "B000000004", "id_aggiudicazione": "9999", "codice_fiscale": "11111111111",
            "denominazione": "ORPHAN CO S.R.L.", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "tipo_soggetto": "IMPRESA",
        },
    ])

    # Participants on B4: 2 real offers (1 RTI of 3 firms + 1 standalone 16-char sole trader) + dup
    # Also include 11111111112 as IMPRESA on B1 to verify key-level propagation from DITTA INDIVIDUALE!
    _write_csv(data_dir / "partecipanti_csv.csv", PART_HEADERS, [
        {"cig": "B000000001", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "codice_fiscale": "11111111112", "denominazione": "OFFICINA BIANCHI", "tipo_soggetto": "IMPRESA"},
        # Full-word title on an 11-digit key must be masked like the abbreviated form
        {"cig": "B000000001", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "codice_fiscale": "11111111115", "denominazione": "ARCHITETTO LUCA NERI", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "MANDATARIA", "codice_fiscale": "09876543210", "denominazione": "COSTRUZIONI ALPHA S.R.L.", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "MANDANTE", "codice_fiscale": "22222222222", "denominazione": "BETA S.R.L.", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "IMPRESA AUSILIARIA", "codice_fiscale": "33333333333", "denominazione": "GAMMA S.P.A.", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "codice_fiscale": "BNCLGU75B02F205Y", "denominazione": "BIANCHI LUIGI", "tipo_soggetto": "IMPRESA"},
        {"cig": "B000000004", "ruolo": "OPERATORE ECONOMICO MONOSOGGETTIVO", "codice_fiscale": "BNCLGU75B02F205Y", "denominazione": "BIANCHI LUIGI", "tipo_soggetto": "IMPRESA"},
    ])

    # Variants: 1 valid with NELLU2019APPALTO + title mention, 1 orphan
    _write_csv(data_dir / "varianti_csv.csv", VAR_HEADERS, [
        {
            "id_variante": "V1", "cod_motivo_variante": "1",
            "motivo_variante": "PERIZIA DOTT. MARIO ROSSI NON INCLUSI NELLU2019APPALTO INIZIALE",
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


def test_synthetic_multi_month_ingest_and_hardened_pii(tmp_path: Path) -> None:
    data_dir = _build_synthetic_fixture(tmp_path)
    out_db = tmp_path / "silver.duckdb"
    out_manifest = tmp_path / "manifest.json"
    salt_file = tmp_path / "test_hmac_salt"
    salt_file.write_text("synthetic-persistent-salt-1234567890", encoding="utf-8")

    payload = build_snapshot(
        data_dir=data_dir,
        out_db=out_db,
        out_manifest=out_manifest,
        salt_file=salt_file,
        allow_ephemeral_salt=False,
    )

    assert payload["months_loaded"] == ["2024_01", "2024_02"]
    assert payload["silver_counts"]["tenders"] == 4  # B1, B4, B5, B6 (B2 & B3 health excluded)
    assert payload["silver_counts"]["direct_standalone_non_ordinary_settore"] == 0
    assert payload["silver_counts"]["join_orphans"] == 2
    assert payload["pii_masking"]["salt_source"] == "file:test_hmac_salt"
    assert payload["silver_counts"]["tenders_freetext_redacted"] == 2
    assert payload["silver_counts"]["buyers_masked_natural_person"] == 0
    assert payload["silver_counts"]["tenders_numero_gara_redacted"] == 1

    con = duckdb.connect(str(out_db), read_only=True)

    # All 5 natural-person winners on B1/B6 are masked; corporate winner on B4 stays intact
    b4_win = con.execute("SELECT supplier_key, supplier_name, is_natural_person FROM winners WHERE cig='B000000004'").fetchone()
    assert b4_win == ("09876543210", "COSTRUZIONI ALPHA S.R.L.", False)

    b6_wins = con.execute("SELECT supplier_key, supplier_name, is_natural_person FROM winners WHERE cig='B000000006'").fetchall()
    assert len(b6_wins) == 4
    for key, name, is_p in b6_wins:
        assert is_p is True
        assert key.startswith("PERSON_")
        assert name == REDACTED_PERSON_NAME

    # Key-level propagation: 11111111112 (DITTA INDIVIDUALE on B6) is ALSO masked in participants on B1 (where tipo=IMPRESA)
    p_b1 = con.execute("SELECT participant_key, participant_name, is_natural_person FROM participants WHERE cig='B000000001'").fetchone()
    assert p_b1[0].startswith("PERSON_")
    assert p_b1[1] == REDACTED_PERSON_NAME
    assert p_b1[2] is True

    # Full-word titled participant is masked
    p_arch = con.execute(
        "SELECT COUNT(*) FROM participants WHERE cig='B000000001' AND is_natural_person = TRUE"
    ).fetchone()[0]
    assert p_arch == 2
    assert con.execute("SELECT COUNT(*) FROM participants WHERE participant_name LIKE '%NERI%'").fetchone()[0] == 0

    # Contracting authorities are never masked by supplier name heuristics
    b5_buyer = con.execute(
        "SELECT buyer_key, buyer_name, buyer_is_natural_person FROM tenders WHERE cig='B000000005'"
    ).fetchone()
    assert b5_buyer == ("02345678901", "AUTOMOBILE CLUB TEST", False)
    assert con.execute("SELECT COUNT(*) FROM tenders WHERE buyer_is_natural_person").fetchone()[0] == 0

    # Full-word title in object text is redacted
    b4_ol = con.execute("SELECT oggetto_lotto FROM tenders WHERE cig='B000000004'").fetchone()[0]
    assert "FERRARI" not in b4_ol and REDACTED_PROFESSIONAL_TEXT in b4_ol

    # Consortium-aware offer count on B4: 4 distinct CFs -> 2 offers
    ps = con.execute(
        "SELECT part_cf_count, part_offer_count, part_secondary_member_count FROM participant_summary WHERE cig='B000000004'"
    ).fetchone()
    assert ps == (4, 2, 2)

    # Free-text redaction in tenders & variants
    ng, og, ol = con.execute("SELECT numero_gara, oggetto_gara, oggetto_lotto FROM tenders WHERE cig='B000000001'").fetchone()
    assert "RSSMRA80A01F205X" not in ng and ng.startswith("001-PERSON_")
    assert REDACTED_PROFESSIONAL_TEXT in og and REDACTED_PROFESSIONAL_TEXT in ol
    assert "ROSSI" not in og and "BIANCHI" not in ol and "VERDI" not in ol

    mv = con.execute("SELECT motivo_variante FROM variants WHERE cig='B000000004'").fetchone()[0]
    assert "NELL'APPALTO" in mv and "NELLU2019APPALTO" not in mv and "ROSSI" not in mv

    # Exhaustive zero-PII leak scan over EVERY text column of EVERY table
    for (tbl,) in con.execute("SHOW TABLES").fetchall():
        text_cols = [r[0] for r in con.execute(f"DESCRIBE {tbl}").fetchall() if "VARCHAR" in r[1]]
        for col in text_cols:
            is_key = col.endswith("_key") or col == "numero_gara"
            for (val,) in con.execute(f"SELECT {col} FROM {tbl} WHERE {col} IS NOT NULL").fetchall():
                assert not contains_embedded_personal_cf(val, strict_key_mode=is_key), f"CF leak in {tbl}.{col}: {val}"
                if col in ("oggetto_lotto", "oggetto_gara", "motivo_variante", "motivo_variante_raw"):
                    assert not has_freetext_title_leak(val), f"Title leak in {tbl}.{col}: {val}"
                # buyer_name is a public body (schools are often named "IST. PROF. ..."): CF check only
                if col in ("supplier_name", "participant_name", "subcontractor_name"):
                    assert not is_title_prefixed_entity_name(val), f"Title-prefixed entity leak in {tbl}.{col}: {val}"

    assert con.execute("SELECT COUNT(*) FROM winners WHERE is_natural_person = FALSE AND tipo_soggetto = 'DITTA INDIVIDUALE'").fetchone()[0] == 0
    assert con.execute("SELECT COUNT(*) FROM participants WHERE is_natural_person = FALSE AND tipo_soggetto = 'DITTA INDIVIDUALE'").fetchone()[0] == 0

    manifest_txt = out_manifest.read_text(encoding="utf-8")
    assert not contains_embedded_personal_cf(manifest_txt, strict_key_mode=False)
    assert json.loads(manifest_txt)["silver_counts"]["tenders"] == 4
    con.close()


def test_missing_persistent_salt_fails_build(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("APPALTI_HMAC_SALT", raising=False)
    data_dir = _build_synthetic_fixture(tmp_path)
    with pytest.raises(RuntimeError, match="Persistent HMAC salt required"):
        build_snapshot(
            data_dir=data_dir,
            out_db=tmp_path / "fail.duckdb",
            out_manifest=tmp_path / "fail.json",
            salt_file=tmp_path / "nonexistent_salt",
            allow_ephemeral_salt=False,
        )


def test_month_consistency_mismatch_raises(tmp_path: Path) -> None:
    data_dir = _build_synthetic_fixture(tmp_path)
    bad_rows = [_make_cig_row("B000000099", "02")]
    _write_csv(data_dir / "cig_csv_2024_01.csv", CIG_HEADERS, bad_rows)
    with pytest.raises(ValueError, match="Month consistency violation"):
        build_snapshot(
            data_dir=data_dir,
            out_db=tmp_path / "bad.duckdb",
            out_manifest=tmp_path / "bad.json",
            months=["2024_01"],
            allow_ephemeral_salt=True,
        )
