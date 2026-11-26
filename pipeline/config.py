"""Configuration constants and contract definitions for Appalti Review."""

from __future__ import annotations

from dataclasses import dataclass

TARGET_REGION = "SEZIONE REGIONALE LOMBARDIA"
ANAC_LICENCE = "CC BY-SA 4.0 (ANAC)"

# Broadened health exclusion filter (DATA_CONTRACT.md §1.1)
HEALTH_CPV_PREFIXES: tuple[str, ...] = ("33", "85")
HEALTH_BUYER_REGEX = (
    r"(^|[^A-Z])(ASL|ASST|ATS|AUSL|ULSS|USL|IRCCS)([^A-Z]|$)"
    r"|(AZIENDA SANITARIA|SOCIO.?SANITARI|OSPEDAL|POLICLINIC|AZIENDA ZERO)"
)

# Tax code classification regexes (post-normalization)
CF_CORP_11D_REGEX = r"^[0-9]{11}$"
CF_PERSON_16A_REGEX = r"^[A-Z0-9]{16}$"
# Stricter Italian codice fiscale format for zero-PII leak verification tests
ITALIAN_PERSON_CF_STRICT_REGEX = r"\b[A-Z]{6}[0-9]{2}[A-Z][0-9]{2}[A-Z][0-9]{3}[A-Z]\b"

REDACTED_PERSON_NAME = "[SOLE TRADER — REDACTED]"

# Non-lead / secondary consortium & auxiliary roles excluded from consortium-aware offer count
SECONDARY_CONSORTIUM_ROLES_EXACT: tuple[str, ...] = (
    "MANDANTE",
    "01-MANDANTE",
    "MANDANTE IN RTI",
    "05-CONSORZIATA",
    "03-ASSOCIATA",
    "IMPRESA COOPTATA",
)
SECONDARY_CONSORTIUM_ROLE_LIKE: tuple[str, ...] = (
    "CONSORZIAT%",
    "%AUSILIARIA%",
    "SUBAPPALTATORE QUALIFICANTE%",
)

# Expected frozen Jan 2026 analytic companion files + Nov CUP tag file
@dataclass(frozen=True)
class CompanionFileSpec:
    logical_name: str
    filename: str
    role: str
    expected_as_of_date: str
    escape: str = '"'


COMPANION_FILES: tuple[CompanionFileSpec, ...] = (
    CompanionFileSpec("aggiudicazioni", "aggiudicazioni_csv.csv", "analytic_base", "2026-01-15"),
    CompanionFileSpec("aggiudicatari", "aggiudicatari_csv.csv", "analytic_base", "2026-01-23"),
    CompanionFileSpec("partecipanti_base", "partecipanti_csv.csv", "analytic_base", "2026-01-23"),
    CompanionFileSpec("varianti", "varianti_csv.csv", "analytic_base", "2026-01-21"),
    CompanionFileSpec("subappalti", "subappalti_csv.csv", "analytic_base", "2026-01-15"),
    CompanionFileSpec("cup", "cup_csv.csv", "tag_and_lineage", "2026-11-03"),
)

# Lineage-demo-only files (never merged into analytic snapshot)
LINEAGE_DEMO_FILES: tuple[CompanionFileSpec, ...] = (
    CompanionFileSpec(
        "partecipanti_oct",
        "20261001-partecipanti_csv.csv",
        "lineage_demo",
        "2026-10-05",
        escape="\\",
    ),
    CompanionFileSpec(
        "partecipanti_nov",
        "20261101-partecipanti_csv.csv",
        "lineage_demo",
        "2026-11-03",
        escape="\\",
    ),
    CompanionFileSpec(
        "partecipanti_log",
        "partecipanti_csv_logCsv.csv",
        "lineage_meta",
        "2026-11-03",
        escape='"',
    ),
)
