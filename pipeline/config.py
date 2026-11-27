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

# Unanchored Italian natural-person Codice Fiscale pattern (incl. omocodia letters LMNPQRSTUV)
# Month character in valid Italian CFs is restricted to ABCDEHLMPRST.
CF_PERSON_UNANCHORED_REGEX = (
    r"[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]"
)
# Broader unanchored pattern (any A-Z month char) used on key columns
CF_PERSON_UNANCHORED_BROAD_REGEX = (
    r"[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]"
)

# Full-word Italian professional titles (e.g. "NOTAIO MARIO ROSSI", "ARCHITETTO BIANCHI").
# Composite qualifiers ("PERITO INDUSTRIALE", "DOTTORE COMMERCIALISTA") are consumed as part of
# the title so the following personal name is still caught. Plurals ("ARCHITETTI") and nouns
# ("INGEGNERIA", "ARCHITETTURA") never match because the title must be followed by whitespace.
FULLWORD_TITLE_CORE = (
    r"(?:AVVOCATO|AVVOCATESSA|NOTAIO|INGEGNERE|ARCHITETTO|GEOMETRA|"
    r"PERITO(?:\s+(?:INDUSTRIALE|AGRARIO|EDILE|CHIMICO|ELETTROTECNICO|MECCANICO))?|"
    r"DOTTORE(?:\s+(?:COMMERCIALISTA|AGRONOMO|FORESTALE))?|"
    r"DOTTORESSA(?:\s+(?:COMMERCIALISTA|AGRONOMA|FORESTALE))?|"
    r"PROFESSORE|PROFESSORESSA|RAGIONIERE|RAGIONIERA|GEOLOGO|GEOLOGA|AGRONOMO|AGRONOMA|"
    r"COMMERCIALISTA)"
)

# Title-prefixed or mid-name professional titles in entity names (Italian sole professionals).
# Abbreviated titles ("ING.", "ARCH ") and full-word titles ("ARCHITETTO ") are both covered.
TITLE_PREFIX_ENTITY_REGEX = (
    r"(^|[^A-Z])(?:"
    r"(?:ING|ARCH|AVV|DOTT\.?SSA|DOTT|DR\.?SSA|DR|GEOM|GEOL|PER\.?\s*IND|RAG|PROF\.?SSA|PROF|AGR)"
    r"(?:\.\s*|\s+)"
    r"|" + FULLWORD_TITLE_CORE + r"\s+"
    r")[A-Z]"
)
TITLE_PREFIX_STRICT_START_REGEX = (
    r"^(?:(?:ING|ARCH|AVV|DOTT\.?SSA|DOTT|DR\.?SSA|DR|GEOM|GEOL|PER\.?\s*IND|RAG|PROF\.?SSA|PROF|AGR)(?:\.|\s)"
    r"|" + FULLWORD_TITLE_CORE + r"\s)"
)

# Legal-form / corporate / institutional tokens exempting bare 2-3 word 11-digit entities
LEGAL_FORM_OR_INSTITUTION_REGEX = (
    r"(^|[^A-Z])("
    r"S\.?R\.?L\.?S?\.?|S\.?P\.?A\.?|S\.?N\.?C\.?|S\.?A\.?S\.?|S\.?C\.?A\.?R\.?L\.?|"
    r"S\.?C\.?R\.?L\.?|S\.?C\.?S\.?|S\.?C\.?P\.?A\.?|S\.?T\.?P\.?|S\.?S\.?|"
    r"COOP|COOPERATIVA|CONSORZIO|FONDAZIONE|ASSOCIAZIONE|ONLUS|A\.?P\.?S\.?|O\.?D\.?V\.?|"
    r"E\.?T\.?S\.?|A\.?S\.?D\.?|S\.?S\.?D\.?|SOCIETA|SOCIETÀ|GMBH|LTD|LLC|INC|B\.?V\.?|"
    r"N\.?V\.?|A\.?G\.?|A\.?B\.?|CORP|GROUP|GRUPPO|HOLDING|ITALIA|EUROPE|EUROPA|"
    r"COMUNE|PROVINCIA|REGIONE|UNIVERSITA|UNIVERSITÀ|ISTITUTO|ENTE|BANCA|POSTE|"
    r"ASSICURAZIONI|AZIENDA|PARROCCHIA|DIOCESI|CROCE|PRO\s+LOCO|CAMERA|ORDINE|COLLEGIO|"
    r"IMPRESA\s+INESISTENTE|ASSOCIAT[IO]|&"
    r")([^A-Z]|$)"
)

REDACTED_PERSON_NAME = "[SOLE TRADER — REDACTED]"
REDACTED_PROFESSIONAL_TEXT = "[PROFESSIONISTA — REDACTED]"
REDACTED_CF_TEXT = "[CF — REDACTED]"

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
