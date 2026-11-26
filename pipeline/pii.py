"""Tax-code normalization and HMAC-SHA256 PII masking for natural persons (16-char CF)."""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets

from pipeline.config import (
    CF_CORP_11D_REGEX,
    CF_PERSON_16A_REGEX,
    REDACTED_PERSON_NAME,
)

_RE_CORP_11D = re.compile(CF_CORP_11D_REGEX)
_RE_PERSON_16A = re.compile(CF_PERSON_16A_REGEX)


def normalize_tax_code(raw: str | None) -> str:
    """Trim whitespace, strip leading Excel single-quote artifacts, and uppercase."""
    if raw is None:
        return ""
    cleaned = raw.strip().lstrip("'").strip().upper()
    return cleaned


def classify_tax_code(normalized: str) -> str:
    """Classify a normalized tax code into CORP_11D, PERSON_16A, EMPTY, or OTHER."""
    if not normalized:
        return "EMPTY"
    if _RE_CORP_11D.match(normalized):
        return "CORP_11D"
    if _RE_PERSON_16A.match(normalized):
        return "PERSON_16A"
    return "OTHER"


def is_natural_person_cf(normalized: str) -> bool:
    """Return True if a normalized tax code is a 16-char natural-person Codice Fiscale."""
    return bool(_RE_PERSON_16A.match(normalized))


def mask_person_tax_code(normalized: str, salt: bytes) -> str:
    """Pseudonymize a 16-char natural-person tax code via keyed HMAC-SHA256."""
    digest = hmac.new(salt, normalized.encode("utf-8"), hashlib.sha256).hexdigest()[:10]
    return f"PERSON_{digest}"


def mask_entity(raw_cf: str | None, raw_name: str | None, salt: bytes) -> tuple[str, str, str, bool]:
    """Return (masked_key, masked_name, cf_class, is_natural_person)."""
    norm = normalize_tax_code(raw_cf)
    cf_class = classify_tax_code(norm)
    if cf_class == "PERSON_16A":
        return mask_person_tax_code(norm, salt), REDACTED_PERSON_NAME, cf_class, True
    name_clean = (raw_name or "").strip()
    return norm, name_clean, cf_class, False


def load_hmac_salt(env_var: str = "APPALTI_HMAC_SALT") -> tuple[bytes, str]:
    """Load HMAC salt from env var, or generate an ephemeral CSPRNG build salt.

    The salt value is never written into the database or snapshot manifest.
    """
    env_val = os.environ.get(env_var, "").strip()
    if env_val:
        if len(env_val) < 16:
            raise ValueError(f"{env_var} must be at least 16 characters long")
        return env_val.encode("utf-8"), f"env:{env_var}"
    return secrets.token_bytes(32), "ephemeral_csprng"
