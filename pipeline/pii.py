"""Tax-code normalization, Italian CF validation, HMAC-SHA256 masking, and free-text PII redaction."""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
from pathlib import Path

from pipeline.config import (
    CF_CORP_11D_REGEX,
    CF_PERSON_16A_REGEX,
    CF_PERSON_UNANCHORED_BROAD_REGEX,
    CF_PERSON_UNANCHORED_REGEX,
    FULLWORD_TITLE_CORE,
    LEGAL_FORM_OR_INSTITUTION_REGEX,
    REDACTED_CF_TEXT,
    REDACTED_PERSON_NAME,
    REDACTED_PROFESSIONAL_TEXT,
    TITLE_PREFIX_ENTITY_REGEX,
    TITLE_PREFIX_STRICT_START_REGEX,
)

_RE_CORP_11D = re.compile(CF_CORP_11D_REGEX)
_RE_PERSON_16A = re.compile(CF_PERSON_16A_REGEX)
_RE_CF_UNANCHORED = re.compile(CF_PERSON_UNANCHORED_REGEX)
_RE_CF_UNANCHORED_BROAD = re.compile(CF_PERSON_UNANCHORED_BROAD_REGEX)
_RE_CF_UNANCHORED_BROAD_CI = re.compile(CF_PERSON_UNANCHORED_BROAD_REGEX, re.IGNORECASE)
_RE_TITLE_ENTITY = re.compile(TITLE_PREFIX_ENTITY_REGEX)
_RE_TITLE_START = re.compile(TITLE_PREFIX_STRICT_START_REGEX)
_RE_LEGAL_FORM = re.compile(LEGAL_FORM_OR_INSTITUTION_REGEX)
_RE_PURE_ALPHA_2_3 = re.compile(r"^[A-ZÀ-ÖØ-Þ'-]+(?:\s+[A-ZÀ-ÖØ-Þ'-]+){1,2}$")
_RE_STUDIO_INDIV = re.compile(
    r"^STUDIO(\s+TECNICO|\s+LEGALE|\s+PROFESSIONALE|\s+NOTARILE)?\s+[A-ZÀ-ÖØ-Þ'-]+(\s+[A-ZÀ-ÖØ-Þ'-]+)?$"
)

# Free-text professional title + following name tokens (handles dotted/undotted, apostrophe prefix, Italian surname particles)
_TITLE_CORE = r"(?:ING|ARCH|AVV|DOTT\.?SSA|DOTT|DR\.?SSA|DR|GEOM|GEOL|PER\.?\s*IND|RAG|PROF\.?SSA|PROF|AGR|SIG\.?RA|SIGG|SIG)"
_NAME_PARTICLE = r"(?:DI|DE|DEL|DELLA|DELLE|DEI|DEGLI|DA|D'|LO|LA|LE|SAN|SANT'|DE')"
_NAME_WORD = r"[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]{1,}"

# Pattern 1: Title with dot (allows zero or more spaces after dot, e.g. "AVV.VENTURA", "ALL'ING. ROSSI MARIO")
_RE_FREETEXT_TITLE_DOT = re.compile(
    rf"(?i)(?<![A-Za-zÀ-ÖØ-öø-ÿ]){_TITLE_CORE}\.\s*(?:{_NAME_PARTICLE}\s+)?{_NAME_WORD}(?:\s+(?:{_NAME_PARTICLE}\s+)?{_NAME_WORD}){{0,2}}"
)
# Pattern 2: Title without dot followed by space + capitalized name word(s), e.g. "AVV ROSSI MARIO", "GEOM BIANCHI"
_RE_FREETEXT_TITLE_NODOT = re.compile(
    rf"(?i)(?<![A-Za-zÀ-ÖØ-öø-ÿ])(?:ING|ARCH|AVV|DOTT\.?SSA|DOTT|DR\.?SSA|DR|GEOM|GEOL|RAG|PROF\.?SSA|PROF)\s+(?:{_NAME_PARTICLE}\s+)?{_NAME_WORD}(?:\s+(?:{_NAME_PARTICLE}\s+)?{_NAME_WORD}){{0,2}}"
)
# Pattern 3: Full-word title followed by a name, e.g. "NOTAIO MARIO ROSSI", "ARCHITETTO DI MARIA",
# "PERITO INDUSTRIALE VERDI". The first following word must not be a function word or generic
# qualifier ("INGEGNERE PER LA PROGETTAZIONE", "ARCHITETTO ESTERNO") so object text stays readable;
# name particles (DI, DE, LA, ...) are NOT stop words because they start real surnames.
_FULLWORD_STOPWORDS = (
    r"(?:PER|E|ED|O|IN|AD|AL|ALLO|ALLA|AI|AGLI|ALLE|CON|SU|SUL|SULLA|TRA|FRA|CHE|IL|GLI|UN|UNO|UNA|"
    r"NEL|NELLA|NEI|PRESSO|INCARICATO|INCARICATA|ESTERNO|ESTERNA|ESPERTO|ESPERTA|PROGETTISTA|"
    r"ISCRITTO|ISCRITTA|LIBERO|LIBERA|PROFESSIONISTA|ABILITATO|ABILITATA|COMPETENTE|QUALIFICATO|"
    r"QUALIFICATA|NOMINATO|NOMINATA|DESIGNATO|DESIGNATA|ROGANTE|INCARICO|JUNIOR|SENIOR|SERVIZI|"
    r"SERVIZIO|PRESTAZIONI|PRESTAZIONE)"
)
_RE_FREETEXT_TITLE_FULLWORD = re.compile(
    rf"(?i)(?<![A-Za-zÀ-ÖØ-öø-ÿ]){FULLWORD_TITLE_CORE}\s+"
    rf"(?!{_FULLWORD_STOPWORDS}(?![A-Za-zÀ-ÖØ-öø-ÿ']))"
    rf"(?:{_NAME_PARTICLE}\s+)?{_NAME_WORD}(?:\s+(?:{_NAME_PARTICLE}\s+)?{_NAME_WORD}){{0,2}}"
)
# Leak-check detector for any remaining title + word in free text (case-insensitive)
_RE_FREETEXT_TITLE_LEAK = re.compile(
    r"(?i)(?<![A-Za-zÀ-ÖØ-öø-ÿ])"
    r"(?:ING|ARCH|AVV|DOTT\.?SSA|DOTT|DR\.?SSA|DR|GEOM|GEOL|PER\.?\s*IND|RAG|PROF\.?SSA|PROF|AGR)"
    r"(?:\.\s*|\s+)[A-Za-zÀ-ÖØ-öø-ÿ]{2,}"
)

# Official Italian Codice Fiscale mod-26 check-character lookup tables
_CF_ODD: dict[str, int] = {
    "0": 1, "1": 0, "2": 5, "3": 7, "4": 9, "5": 13, "6": 15, "7": 17, "8": 19, "9": 21,
    "A": 1, "B": 0, "C": 5, "D": 7, "E": 9, "F": 13, "G": 15, "H": 17, "I": 19, "J": 21,
    "K": 2, "L": 4, "M": 18, "N": 20, "O": 11, "P": 3, "Q": 6, "R": 8, "S": 12, "T": 14,
    "U": 16, "V": 10, "W": 22, "X": 25, "Y": 24, "Z": 23,
}
_CF_EVEN: dict[str, int] = {
    **{str(d): d for d in range(10)},
    **{chr(ord("A") + i): i for i in range(26)},
}
_DEFAULT_SALT_FILE = Path(__file__).resolve().parents[1] / ".local" / "hmac_salt"


def has_valid_italian_cf_checksum(code: str) -> bool:
    """Verify official Italian 16-char Codice Fiscale mod-26 check character."""
    u = code.upper()
    if len(u) != 16 or not _RE_CF_UNANCHORED.fullmatch(u):
        return False
    total = 0
    for idx, ch in enumerate(u[:15]):
        total += _CF_ODD[ch] if idx % 2 == 0 else _CF_EVEN[ch]
    expected = chr(ord("A") + (total % 26))
    return u[15] == expected


def contains_embedded_personal_cf(text: str | None, *, strict_key_mode: bool = False) -> bool:
    """Return True if text contains an embedded Italian personal CF.

    In `strict_key_mode=True` (tax-code / key columns), matches the broad unanchored
    regex or exact 16-char alphanumeric CF. In free text (`strict_key_mode=False`),
    requires either at least one digit in the match or a valid mod-26 CF checksum so
    long pure-alpha concatenated Italian words (e.g. CONSOLIDAMENTOSTRUTTURALE) do not
    trigger false positives while every real/omocodia CF is caught.
    """
    if not text:
        return False
    u = text.upper()
    if strict_key_mode:
        if _RE_PERSON_16A.fullmatch(u.strip()):
            return True
        return bool(_RE_CF_UNANCHORED_BROAD.search(u))

    for m in _RE_CF_UNANCHORED_BROAD.finditer(u):
        tok = m.group(0)
        if any(ch.isdigit() for ch in tok) or has_valid_italian_cf_checksum(tok):
            return True
    return False


def normalize_tax_code(raw: str | None) -> str:
    """Trim whitespace, strip leading Excel single-quote artifacts, and uppercase."""
    if raw is None:
        return ""
    return raw.strip().lstrip("'").strip().upper()


def classify_tax_code(normalized: str) -> str:
    """Classify a normalized tax code into CORP_11D, PERSON_16A, EMPTY, or OTHER."""
    if not normalized:
        return "EMPTY"
    if _RE_CORP_11D.match(normalized):
        return "CORP_11D"
    if _RE_PERSON_16A.match(normalized):
        return "PERSON_16A"
    return "OTHER"


def is_title_prefixed_entity_name(name: str | None) -> bool:
    """Return True if an entity name starts with or contains a professional title + name."""
    if not name:
        return False
    u = name.strip().upper()
    return bool(_RE_TITLE_START.search(u) or _RE_TITLE_ENTITY.search(u))


def is_bare_probable_person_name(cf_class: str, name: str | None) -> bool:
    """Conservative heuristic for 11-digit sole traders with bare 2-3 word personal names.

    Based on our 30-item spot check of Lombardia 2024 11-digit winners lacking legal-form
    tokens, 13/16 (81%) of pure-alpha 2-3 word names were natural persons. Over-masking
    is preferred over leaking sole-trader PII; pseudonym keys preserve entity joins.
    """
    if cf_class != "CORP_11D" or not name:
        return False
    u = " ".join(name.strip().upper().split())
    if not u:
        return False
    if _RE_LEGAL_FORM.search(u):
        return False
    if _RE_PURE_ALPHA_2_3.match(u):
        return True
    if _RE_STUDIO_INDIV.match(u):
        return True
    return False


def is_natural_person_entity(
    raw_cf: str | None,
    raw_name: str | None,
    tipo_soggetto: str | None = None,
) -> bool:
    """Comprehensive natural-person classifier for ANAC procurement entities.

    Triggers on ANY of:
      1. Exact 16-char CF or unanchored embedded personal CF in tax code or entity name;
      2. tipo_soggetto == 'DITTA INDIVIDUALE';
      3. Professional title-prefixed or mid-name titled entity name, abbreviated (ING., ARCH.,
         AVV., ...) or full-word (ARCHITETTO, NOTAIO, PERITO INDUSTRIALE, ...);
      4. Bare 2-3 word pure-alpha 11-digit name (or individual STUDIO) with no legal-form token.
    """
    norm_cf = normalize_tax_code(raw_cf)
    cf_class = classify_tax_code(norm_cf)
    if cf_class == "PERSON_16A":
        return True
    if contains_embedded_personal_cf(norm_cf, strict_key_mode=True):
        return True
    if contains_embedded_personal_cf(raw_name, strict_key_mode=False):
        return True
    if (tipo_soggetto or "").strip().upper() == "DITTA INDIVIDUALE":
        return True
    if is_title_prefixed_entity_name(raw_name):
        return True
    if is_bare_probable_person_name(cf_class, raw_name):
        return True
    return False


def is_natural_person_buyer(raw_cf: str | None, raw_name: str | None) -> bool:
    """Natural-person classifier for contracting authorities (stazioni appaltanti).

    Buyers in ANAC BDNCP are public bodies or bodies governed by public law, so the name
    heuristics used for suppliers (bare 2-3 word name, professional title) are NOT applied:
    on Lombardia 2024 they masked 34 real authorities (e.g. "AUTOMOBILE CLUB COMO",
    "PARCO NORD MILANO", "CITTA DI GOITO") and a school named after a person. Only hard
    evidence of a natural person is accepted: a 16-char personal CF as the key, or an
    embedded personal CF in the key or in the name text.
    """
    norm_cf = normalize_tax_code(raw_cf)
    if classify_tax_code(norm_cf) == "PERSON_16A":
        return True
    if contains_embedded_personal_cf(norm_cf, strict_key_mode=True):
        return True
    return contains_embedded_personal_cf(raw_name, strict_key_mode=False)


def mask_person_tax_code(normalized: str, salt: bytes) -> str:
    """Pseudonymize a natural-person key via keyed HMAC-SHA256."""
    digest = hmac.new(salt, normalized.encode("utf-8"), hashlib.sha256).hexdigest()[:10]
    return f"PERSON_{digest}"


def mask_entity(
    raw_cf: str | None,
    raw_name: str | None,
    salt: bytes,
    tipo_soggetto: str | None = None,
) -> tuple[str, str, str, bool]:
    """Return (masked_key, masked_name, cf_class, is_natural_person)."""
    norm = normalize_tax_code(raw_cf)
    cf_class = classify_tax_code(norm)
    if is_natural_person_entity(norm, raw_name, tipo_soggetto):
        key_material = norm if norm else (raw_name or "").strip().upper()
        return mask_person_tax_code(key_material, salt), REDACTED_PERSON_NAME, cf_class, True
    return norm, (raw_name or "").strip(), cf_class, False


def redact_free_text(text: str | None, *, salt: bytes | None = None, preserve_key: bool = False) -> str:
    """Scrub embedded personal CFs and professional title+name mentions from free-text fields.

    When `preserve_key=True` (e.g. `numero_gara`), embedded CFs are replaced with deterministic
    `PERSON_<hmac[:10]>` tokens so COUNT(DISTINCT numero_gara) remains intact without leaking PII.
    """
    if not text:
        return ""

    def _cf_repl(m: re.Match[str]) -> str:
        tok = m.group(0).upper()
        if not (any(ch.isdigit() for ch in tok) or has_valid_italian_cf_checksum(tok)):
            return m.group(0)
        if preserve_key and salt is not None:
            return mask_person_tax_code(tok, salt)
        return REDACTED_CF_TEXT

    out = _RE_CF_UNANCHORED_BROAD_CI.sub(_cf_repl, text)
    if not preserve_key:
        out = _RE_FREETEXT_TITLE_FULLWORD.sub(REDACTED_PROFESSIONAL_TEXT, out)
        out = _RE_FREETEXT_TITLE_DOT.sub(REDACTED_PROFESSIONAL_TEXT, out)
        out = _RE_FREETEXT_TITLE_NODOT.sub(REDACTED_PROFESSIONAL_TEXT, out)
    return out


def has_freetext_title_leak(text: str | None) -> bool:
    """Return True if free text still contains an unredacted professional title + name."""
    if not text:
        return False
    return bool(_RE_FREETEXT_TITLE_LEAK.search(text) or _RE_FREETEXT_TITLE_FULLWORD.search(text))


def load_hmac_salt(
    env_var: str = "APPALTI_HMAC_SALT",
    salt_file: Path | None = None,
    *,
    allow_ephemeral: bool = False,
) -> tuple[bytes, str]:
    """Load persistent HMAC salt from env var or gitignored `.local/hmac_salt`.

    For non-test builds (`allow_ephemeral=False`, the default), fails loudly if no
    persistent salt is configured so PERSON_ pseudonyms remain stable across rebuilds.
    Never commit the salt file or ship it to Vercel.
    """
    env_val = os.environ.get(env_var, "").strip()
    if env_val:
        if len(env_val) < 16:
            raise ValueError(f"{env_var} must be at least 16 characters long")
        return env_val.encode("utf-8"), f"env:{env_var}"

    candidate = salt_file if salt_file is not None else _DEFAULT_SALT_FILE
    if candidate.exists():
        file_val = candidate.read_text(encoding="utf-8").strip()
        if len(file_val) < 16:
            raise ValueError(f"Salt file {candidate} must contain at least 16 characters")
        return file_val.encode("utf-8"), f"file:{candidate.name}"

    if allow_ephemeral:
        return secrets.token_bytes(32), "ephemeral_test_only"

    raise RuntimeError(
        f"Persistent HMAC salt required for non-test builds. Set {env_var} or create "
        f"gitignored {candidate} (e.g. `make init-salt`). Ephemeral salt is test-only."
    )
