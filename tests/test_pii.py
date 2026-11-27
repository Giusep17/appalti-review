"""Unit tests for hardened tax-code normalization, PII detection, free-text redaction, and salt guard."""

from __future__ import annotations

from pathlib import Path

import pytest

from pipeline.config import REDACTED_CF_TEXT, REDACTED_PERSON_NAME, REDACTED_PROFESSIONAL_TEXT
from pipeline.pii import (
    classify_tax_code,
    contains_embedded_personal_cf,
    has_freetext_title_leak,
    is_bare_probable_person_name,
    is_natural_person_buyer,
    is_natural_person_entity,
    is_title_prefixed_entity_name,
    load_hmac_salt,
    mask_entity,
    mask_person_tax_code,
    normalize_tax_code,
    redact_free_text,
)


def test_normalize_and_classify_tax_code() -> None:
    assert normalize_tax_code(" '01234567890 ") == "01234567890"
    assert classify_tax_code("01234567890") == "CORP_11D"
    assert classify_tax_code("RSSMRA80A01F205X") == "PERSON_16A"
    assert classify_tax_code("RSSMRA80A01F205X/01963200355") == "OTHER"
    assert classify_tax_code("CFAVCP-000077C") == "OTHER"
    assert classify_tax_code("") == "EMPTY"


def test_embedded_personal_cf_in_other_class_and_free_text() -> None:
    assert contains_embedded_personal_cf("RSSMRA80A01F205X/01963200355", strict_key_mode=True)
    assert contains_embedded_personal_cf("MRSSMRA80A01F205X", strict_key_mode=True)
    assert contains_embedded_personal_cf(".RSSMRA80A01F205X", strict_key_mode=True)
    # Omocodia digit replacement (L/M in year/day positions)
    assert contains_embedded_personal_cf("RSSMRA8LA01F205X,", strict_key_mode=True)
    # Free-text avoids false-positive on concatenated pure-alpha Italian words
    assert not contains_embedded_personal_cf("CONSOLIDAMENTOSTRUTTURALE DEL PONTE", strict_key_mode=False)
    assert contains_embedded_personal_cf("INCARICO (C.F. RSSMRA80A01F205X) PER LAVORI", strict_key_mode=False)


def test_natural_person_entity_rules() -> None:
    # 1. 16-char CF
    assert is_natural_person_entity("RSSMRA80A01F205X", "ROSSI MARIO", "IMPRESA")
    # 2. Embedded CF in OTHER-class code
    assert is_natural_person_entity("RSSMRA80A01F205X/01963200355", "DITTA TEST", "IMPRESA")
    # 3. 11-digit DITTA INDIVIDUALE
    assert is_natural_person_entity("01234567890", "OFFICINA ALFA", "DITTA INDIVIDUALE")
    # 4. 11-digit title-prefixed or mid-name titled professional
    assert is_natural_person_entity("01234567890", "ING. MARIO ROSSI", "IMPRESA")
    assert is_natural_person_entity("01234567890", "DOTT.SSA LAURA BIANCHI", "IMPRESA")
    assert is_natural_person_entity("01234567890", "PER. IND. LUIGI VERDI", "IMPRESA")
    assert is_natural_person_entity("01234567890", "BIANCHI GEOM. LUCA", "IMPRESA")
    # 5. Bare 2-3 word pure-alpha 11-digit probable sole trader
    assert is_bare_probable_person_name("CORP_11D", "ROSSI MARIO")
    assert is_bare_probable_person_name("CORP_11D", "STUDIO TECNICO BIANCHI")
    # 6. Corporate / institutional 11-digit entities stay unmasked
    assert not is_natural_person_entity("01234567890", "ACME S.R.L.", "IMPRESA")
    assert not is_natural_person_entity("97103880585", "POSTE ITALIANE", "IMPRESA")
    assert not is_natural_person_entity("01234567890", "REALE MUTUA ASSICURAZIONI", "IMPRESA")
    assert not is_natural_person_entity("01234567890", "STUDIO MERLINI ASSOCIATI", "IMPRESA")


def test_mask_entity_pseudonymizes_and_redacts() -> None:
    salt = b"unit-test-salt-value-123456"
    key, name, cls, is_p = mask_entity("01234567890", "AVV. MARIO ROSSI", salt, "IMPRESA")
    assert is_p is True
    assert cls == "CORP_11D"
    assert key == mask_person_tax_code("01234567890", salt)
    assert name == REDACTED_PERSON_NAME


def test_redact_free_text_scrubs_titles_and_embedded_cfs() -> None:
    salt = b"unit-test-salt-value-123456"
    s1 = "INCARICO ALL'AVV. MARIO ROSSI (C.F. RSSMRA80A01F205X) E AVV.BIANCHI PER DIFESA"
    out1 = redact_free_text(s1)
    assert "ROSSI" not in out1
    assert "BIANCHI" not in out1
    assert "RSSMRA80A01F205X" not in out1
    assert REDACTED_PROFESSIONAL_TEXT in out1
    assert REDACTED_CF_TEXT in out1
    assert not has_freetext_title_leak(out1)

    # numero_gara preserves deterministic distinction via HMAC token (case-insensitive)
    ng1 = redact_free_text("002-LAVORI-rssmra80a01f205x", salt=salt, preserve_key=True)
    ng2 = redact_free_text("002-LAVORI-BNCLGU75B02F205Y", salt=salt, preserve_key=True)
    assert "rssmra80a01f205x" not in ng1.lower()
    assert ng1.startswith("002-LAVORI-PERSON_")
    assert ng1 != ng2


def test_persistent_salt_required_for_non_test_builds(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("APPALTI_HMAC_SALT", raising=False)
    missing_file = tmp_path / "no_salt"

    # Must fail loudly when allow_ephemeral=False and no persistent salt exists
    with pytest.raises(RuntimeError, match="Persistent HMAC salt required"):
        load_hmac_salt(salt_file=missing_file, allow_ephemeral=False)

    # Ephemeral allowed strictly when explicitly opted in (tests)
    salt_e, src_e = load_hmac_salt(salt_file=missing_file, allow_ephemeral=True)
    assert len(salt_e) == 32 and src_e == "ephemeral_test_only"

    # Persistent salt file works and is deterministic
    salt_path = tmp_path / "hmac_salt"
    salt_path.write_text("0123456789abcdef0123456789abcdef\n", encoding="utf-8")
    s1, src1 = load_hmac_salt(salt_file=salt_path, allow_ephemeral=False)
    s2, _ = load_hmac_salt(salt_file=salt_path, allow_ephemeral=False)
    assert s1 == s2 and src1 == "file:hmac_salt"

    # Env var overrides salt file
    monkeypatch.setenv("APPALTI_HMAC_SALT", "env-persistent-salt-value-9999")
    s3, src3 = load_hmac_salt(salt_file=salt_path, allow_ephemeral=False)
    assert s3 == b"env-persistent-salt-value-9999" and src3 == "env:APPALTI_HMAC_SALT"


def test_fullword_professional_titles_are_detected_in_entities() -> None:
    # Regression: full-word titles leaked through the abbreviation-only detector
    for name in (
        "NOTAIO MARIO ROSSI",
        "ARCHITETTO LUCA BIANCHI",
        "AVVOCATO GIULIA VERDI",
        "INGEGNERE PAOLO NERI",
        "GEOMETRA CARLO NERI",
        "GEOLOGO SERGIO PAOLI",
        "DOTTORESSA ANNA RIVA",
        "PROFESSORE LUIGI SALA",
        "RAGIONIERE ENZO FUMAGALLI",
        "AGRONOMO PIETRO COLOMBO",
        "PERITO INDUSTRIALE MARCO VILLA",
        "DOTTORE COMMERCIALISTA ELENA GALLI",
        "STUDIO DEL NOTAIO PAOLO BRAMBILLA",
        "BRAMBILLA GEOMETRA MARCO",
    ):
        assert is_title_prefixed_entity_name(name), name
        assert is_natural_person_entity("01234567890", name, "IMPRESA"), name
    assert is_natural_person_entity("01234567890", "STUDIO NOTARILE BRAMBILLA", "IMPRESA")
    # Plurals and nouns never match
    for name in (
        "ORDINE DEGLI ARCHITETTI DI MILANO",
        "SOCIETA DI INGEGNERIA S.R.L.",
        "ARCHITETTURA E PAESAGGIO S.R.L.",
        "COLLEGIO DEI GEOMETRI",
    ):
        assert not is_title_prefixed_entity_name(name), name


def test_fullword_professional_titles_are_redacted_in_free_text() -> None:
    cases = {
        "DECRETO DI NOMINA AL NOTAIO MARIO FERRARI PER ROGITO": ("FERRARI",),
        "INCARICO ALL'ARCHITETTO LUCA BIANCHI PROGETTO": ("BIANCHI",),
        "PATROCINIO LEGALE AVVOCATO GIULIA VERDI": ("VERDI",),
        "COLLAUDO STATICO INGEGNERE PAOLO DI MARIA": ("MARIA",),
        "PERIZIA PERITO INDUSTRIALE MARCO VILLA": ("VILLA",),
        "RELAZIONE DOTTORE AGRONOMO PIETRO COLOMBO": ("COLOMBO",),
        "incarico geologo sergio paoli relazione": ("paoli",),
    }
    for text, names in cases.items():
        out = redact_free_text(text)
        assert REDACTED_PROFESSIONAL_TEXT in out, text
        for nm in names:
            assert nm not in out, text
        assert not has_freetext_title_leak(out), out
        assert has_freetext_title_leak(text), text

    # Generic professional phrasing stays readable (no name follows the title)
    for text in (
        "SERVIZI DI INGEGNERIA E ARCHITETTURA",
        "INCARICO A INGEGNERE PER LA PROGETTAZIONE ESECUTIVA",
        "NOMINA ARCHITETTO ESTERNO",
        "AFFIDAMENTO INCARICO GEOLOGO INCARICATO",
    ):
        assert redact_free_text(text) == text, text
        assert not has_freetext_title_leak(text), text


def test_contracting_authorities_exempt_from_name_heuristics() -> None:
    # Regression: 34 Lombardia authorities were masked as sole traders by the bare-name rule
    for name in (
        "AUTOMOBILE CLUB COMO",
        "PARCO NORD MILANO",
        "CITTA DI GOITO",
        "UNIONE COLLI MANTOVANI",
        "IST. PROF.STAT.PER I SERV.COMMERC. G. PESSINA",
    ):
        assert is_natural_person_entity("01234567890", name, "")  # supplier rule would mask
        assert not is_natural_person_buyer("01234567890", name), name
    # Hard CF evidence still masks a buyer
    assert is_natural_person_buyer("RSSMRA80A01F205X", "COMUNE DI TEST")
    assert is_natural_person_buyer("RSSMRA80A01F205X/01963200355", "ENTE TEST")
    assert is_natural_person_buyer("01234567890", "GESTIONE C.F. RSSMRA80A01F205X")
    assert not is_natural_person_buyer("", "")
