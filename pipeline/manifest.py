"""MANIFEST.tsv parsing, SHA-256 verification, and monthly CIG discovery."""

from __future__ import annotations

import csv
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

_CIG_MONTH_RE = re.compile(r"^cig_csv_(\d{4})_(\d{2})\.csv$")


@dataclass(frozen=True)
class ManifestEntry:
    filename: str
    source_url: str
    server_last_modified_utc: str
    local_bytes: int | None
    rows_counted: int | None
    vs_anac_log: str
    parse_mode: str
    sha256: str
    retrieved_utc: str
    licence: str

    @property
    def as_of_date(self) -> str:
        """Extract YYYY-MM-DD as-of date from server_last_modified_utc."""
        return self.server_last_modified_utc[:10] if self.server_last_modified_utc else ""

    @property
    def escape_char(self) -> str:
        """Resolve DuckDB CSV escape character from parse_mode."""
        if "backslash" in self.parse_mode.lower():
            return "\\"
        return '"'


def load_manifest_tsv(data_dir: Path) -> dict[str, ManifestEntry]:
    """Parse MANIFEST.tsv in data_dir if present; return empty dict if absent."""
    manifest_path = data_dir / "MANIFEST.tsv"
    if not manifest_path.exists():
        return {}

    entries: dict[str, ManifestEntry] = {}
    with manifest_path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh, delimiter="\t")
        for row in reader:
            fname = (row.get("file") or "").strip()
            if not fname:
                continue
            local_bytes_raw = (row.get("local_bytes") or "").strip()
            rows_raw = (row.get("rows_counted") or "").strip()
            entries[fname] = ManifestEntry(
                filename=fname,
                source_url=(row.get("source_url") or "").strip(),
                server_last_modified_utc=(row.get("server_last_modified_utc") or "").strip(),
                local_bytes=int(local_bytes_raw) if local_bytes_raw.isdigit() else None,
                rows_counted=int(rows_raw) if rows_raw.isdigit() else None,
                vs_anac_log=(row.get("vs_anac_log") or "").strip(),
                parse_mode=(row.get("parse_mode") or "").strip(),
                sha256=(row.get("sha256") or "").strip(),
                retrieved_utc=(row.get("retrieved_utc") or "").strip(),
                licence=(row.get("licence") or "").strip(),
            )
    return entries


def compute_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    """Compute hex SHA-256 digest of a file."""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(chunk_size)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def discover_cig_month_files(
    data_dir: Path, months: list[str] | None = None
) -> list[tuple[str, str, Path]]:
    """Return sorted list of (year, month, path) for cig_csv_YYYY_MM.csv files.

    If `months` is provided (e.g. ["2024_03"] or ["2024_01", "2024_02"]), require
    every requested month file to exist.
    """
    if months:
        result: list[tuple[str, str, Path]] = []
        for ym in sorted(set(months)):
            parts = ym.split("_")
            if len(parts) != 2 or not (parts[0].isdigit() and parts[1].isdigit()):
                raise ValueError(f"Invalid month specifier '{ym}'; expected YYYY_MM")
            year, month = parts[0], parts[1].zfill(2)
            fpath = data_dir / f"cig_csv_{year}_{month}.csv"
            if not fpath.exists():
                raise FileNotFoundError(f"Requested monthly CIG file not found: {fpath}")
            result.append((year, month, fpath))
        return result

    found: list[tuple[str, str, Path]] = []
    for path in sorted(data_dir.glob("cig_csv_*.csv")):
        m = _CIG_MONTH_RE.match(path.name)
        if m:
            found.append((m.group(1), m.group(2), path))
    if not found:
        raise FileNotFoundError(f"No cig_csv_YYYY_MM.csv files found in {data_dir}")
    return found
