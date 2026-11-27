import { ANAC_ATTRIBUTION, ANAC_LICENCE, CUP_TAG_AS_OF_DATE, HIDDEN_RULE_IDS } from "./constants";

/** Per-row CC BY-SA 4.0 attribution: licence URI, source, and indication of changes. */
export const CSV_LICENCE_CELL =
  `${ANAC_LICENCE} ${ANAC_ATTRIBUTION.licenceUrl} | source: ANAC BDNCP ${ANAC_ATTRIBUTION.sourceUrl}` +
  " | modified: Lombardia 2024 non-health subset, natural persons pseudonymised, indicators added" +
  " | derived data under CC BY-SA 4.0";
import { assertZeroPersonalCfLeak } from "./pii-guard";
import type { QueueTenderItem } from "./types";

const FORMULA_TRIGGER_REGEX = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (FORMULA_TRIGGER_REGEX.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const EXPORT_HEADERS = [
  "cig",
  "source_month",
  "proc_bucket",
  "tipo_scelta_contraente",
  "oggetto_principale_contratto",
  "cod_cpv",
  "cpv_group",
  "oggetto_lotto",
  "buyer_key",
  "buyer_name",
  "primary_supplier_key",
  "primary_supplier_name",
  "has_natural_person_winner",
  "importo_complessivo_gara",
  "importo_lotto",
  "importo_aggiudicazione",
  "effective_value",
  "data_pubblicazione",
  "data_scadenza_offerta",
  "window_days",
  "is_pnrr_pnc",
  "cup_count",
  "cup_tag_as_of_date",
  "total_triage_signals",
  "secondary_flag_count",
  "ui_rule_ids",
  "has_single_offer_attr",
  "c1_provenance_badge",
  "c1_structural_tag",
  "has_false_single_bid_conflict",
  "is_near_cap_attr",
  "d2_rotation_status",
  "has_repeat_supplier_attr",
  "c3_below_30d_tier",
  "variant_count",
  "review_status",
  "review_reason_code",
  "review_notes",
  "data_licence",
] as const;

export function buildTriageCsv(
  items: QueueTenderItem[],
  options: { includeReviews?: boolean } = {},
): string {
  const includeReviews = options.includeReviews ?? false;
  const lines: string[] = [EXPORT_HEADERS.join(",")];

  for (const item of items) {
    const visibleRules = item.uiRuleIds.filter((r) => !HIDDEN_RULE_IDS.has(r));
    const reviewCase = includeReviews ? item.reviewCase : null;
    const rowValues: unknown[] = [
      item.cig,
      item.sourceMonth,
      item.procBucket,
      item.tipoSceltaContraente,
      item.oggettoPrincipaleContratto,
      item.codCpv,
      item.cpvGroup,
      item.oggettoLotto,
      item.buyerKey,
      item.buyerName,
      item.primarySupplierKey ?? "",
      item.primarySupplierName ?? "",
      item.hasNaturalPersonWinner,
      item.importoComplessivoGara ?? "",
      item.importoLotto ?? "",
      item.importoAggiudicazione ?? "",
      item.effectiveValue,
      item.dataPubblicazione ?? "",
      item.dataScadenzaOfferta ?? "",
      item.windowDays ?? "",
      item.isPnrrPnc,
      item.cupCount,
      item.cupCount > 0 ? CUP_TAG_AS_OF_DATE : "",
      item.totalTriageSignals,
      item.secondaryFlagCount,
      visibleRules.join("|"),
      item.hasSingleOfferAttr,
      item.c1ProvenanceBadge,
      item.c1StructuralTag,
      item.hasFalseSingleBidConflict,
      item.isNearCapAttr,
      item.d2RotationStatus,
      item.hasRepeatSupplierAttr,
      item.c3Below30dTier,
      item.variantCount,
      includeReviews ? (reviewCase?.status ?? "NEW") : "",
      includeReviews ? (reviewCase?.reasonCode ?? "") : "",
      includeReviews ? (reviewCase?.notes ?? "") : "",
      CSV_LICENCE_CELL,
    ];
    lines.push(rowValues.map(sanitizeCsvCell).join(","));
  }

  const csvText = lines.join("\r\n") + "\r\n";
  assertZeroPersonalCfLeak(csvText, "CSV export payload");
  return csvText;
}
