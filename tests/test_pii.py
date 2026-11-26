"""Unit tests for tax-code normalization and HMAC-SHA256 PII masking."""

from __future__ import annotations

import pytest

from pipeline.config import REDACTED_PERSON_NAME
from pipeline.pii import (
    classify_tax_code,
    is_natural_person_cf,
    load_hmac_salt,
    mask_entity,
    mask_person_tax_code,
    normalize_tax_code,
)


def test_normalize_tax_code_strips_excel_apostrophe_and_case() -> None:
    assert normalize_tax_code(" '01234567890 ") == "01234567890"
    assert normalize_tax_code("rssmra80a01f205x") == "RSSMRA80A01F205X"
    assert normalize_tax_code(None) == ""


def test_classify_tax_code() -> None:
    assert classify_tax_code("01234567890") == "CORP_11D"
    assert classify_tax_code("RSSMRA80A01F205X") == "PERSON_16A"
    assert classify_tax_code("CFAVCP-000077C") == "OTHER"
    assert classify_tax_code("") == "EMPTY"
    assert is_natural_person_cf("RSSMRA80A01F205X") is True
    assert is_natural_person_cf("01234567890") is False


def test_mask_entity_pseudonymizes_16_char_person_and_redacts_name() -> None:
    salt = b"unit-test-salt-value-123456"
    key1, name1, cls1, is_p1 = mask_entity("rssmra80a01f205x", "ROSSI MARIO", salt)
    key2, name2, cls2, is_p2 = mask_entity("RSSMRA80A01F205X", "ROSSI MARIO", salt)
    other_key = mask_person_tax_code("RSSMRA80A01F205X", b"different-salt-value-999999")

    assert cls1 == "PERSON_16A"
    assert is_p1 is True and is_p2 is True
    assert key1 == key2
    assert key1.startswith("PERSON_")
    assert len(key1) == len("PERSON_") + 10
    assert key1 != other_key
    assert "RSSMRA" not in key1
    assert name1 == REDACTED_PERSON_NAME
    assert name2 == REDACTED_PERSON_NAME


def test_mask_entity_preserves_corporate_11_digit() -> None:
    salt = b"unit-test-salt-value-123456"
    key, name, cls, is_p = mask_entity("'01234567890", "ACME S.R.L.", salt)
    assert key == "01234567890"
    assert name == "ACME S.R.L."
    assert cls == "CORP_11D"
    assert is_p is False


def test_load_hmac_salt_env_and_ephemeral(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("APPALTI_HMAC_SALT", raising=False)
    salt, src = load_hmac_salt()
    assert len(salt) == 32
    assert src == "ephemeral_csprng"

    monkeypatch.setenv("APPALTI_HMAC_SALT", "short")
    with pytest.raises(ValueError, match="at least 16"):
        load_hmac_salt()

    monkeypatch.setenv("APPALTI_HMAC_SALT", "test-secret-salt-0123456789")
    salt2, src2 = load_hmac_salt()
    assert salt2 == b"test-secret-salt-0123456789"
    assert src2 == "env:APPALTI_HMAC_SALT"
