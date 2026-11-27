import type { Prisma, PrismaClient } from "@prisma/client";
import {
  ANALYTIC_CUTOFF_LABEL,
  ANAC_LICENCE,
  CUP_TAG_AS_OF_DATE,
  DEFAULT_D1_REGIONAL_BASE_RATE_PCT,
  HIDDEN_RULE_IDS,
  MAX_SANDBOX_EVENTS_GLOBAL,
  MAX_SANDBOX_EVENTS_PER_SCOPE,
  SANDBOX_RETENTION_DAYS,
  type D2RotationStatus,
} from "./constants";
import {
  ConcurrentModificationError,
  DomainValidationError,
  isPrismaUniqueConstraintError,
  SandboxQuotaError,
  TenderNotFoundError,
  TransitionConflictError,
} from "./errors";
import { getPrismaClient } from "./prisma";
import { NO_PRIVACY_WITHHOLDING, type PrivacyOptions } from "./privacy";
import {
  ALLOWED_TRANSITIONS,
  BENIGN_CHECK_IDS,
  isValidReviewTransition,
  type BenignCheckId,
  type BuyersQuery,
  type CreateReviewTransitionInput,
  type QueueQuery,
  type ReviewStatus,
  type ReviewsQuery,
} from "./review-workflow";
import type {
  AppaltiRepository,
  BuyerD1PatternDto,
  BuyerSupplierPatternDto,
  BuyersResponsePayload,
  FlagEventDto,
  LineageResponsePayload,
  QueueTenderItem,
  ReviewCaseDto,
  ReviewEventDto,
  ReviewTransitionResult,
  TenderDetailPayload,
  TenderVariantDto,
  TenderWinnerDto,
} from "./types";

const BENIGN_CHECK_SET = new Set<string>(BENIGN_CHECK_IDS);

/** Serializes sandbox writes so the per-session and global quotas cannot be raced past. */
const SANDBOX_QUOTA_LOCK_SQL = "SELECT 1 AS locked FROM pg_advisory_xact_lock(7243001)";
const STATIC_CACHE_TTL_MS = 10 * 60 * 1000;

export interface SnapshotBinding {
  snapshotId: string;
  ruleVersion: string;
}
const UNKNOWN_BINDING: SnapshotBinding = { snapshotId: "unknown-snapshot", ruleVersion: "unknown-rules" };

/** Tenders won by a pseudonymised natural person that carry any flag (primary or secondary). */
const NATURAL_PERSON_FLAGGED_WHERE: Prisma.TriageTenderWhereInput = {
  hasNaturalPersonWinner: true,
  OR: [{ totalTriageSignals: { gt: 0 } }, { secondaryFlagCount: { gt: 0 } }],
};

function formatDateOnly(val: Date | null): string | null {
  if (!val) return null;
  return val.toISOString().slice(0, 10);
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((x): x is string => typeof x === "string");
}

function asBenignCheckIds(val: unknown): BenignCheckId[] {
  return asStringArray(val).filter((x): x is BenignCheckId => BENIGN_CHECK_SET.has(x));
}

function asRecord(val: unknown): Record<string, unknown> {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function mapReviewCase(row: {
  id: string;
  cig: string;
  scopeKey: string;
  status: string;
  reasonCode: string | null;
  benignChecksJson: unknown;
  notes: string;
  actorLabel: string;
  snapshotId?: string;
  ruleVersion?: string;
  createdAt: Date;
  updatedAt: Date;
}): ReviewCaseDto {
  return {
    id: row.id,
    cig: row.cig,
    scopeKey: row.scopeKey,
    status: row.status as ReviewStatus,
    reasonCode: row.reasonCode,
    benignChecks: asBenignCheckIds(row.benignChecksJson),
    notes: row.notes,
    actorLabel: row.actorLabel,
    snapshotId: row.snapshotId,
    ruleVersion: row.ruleVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapReviewEvent(row: {
  id: string;
  reviewCaseId: string;
  cig: string;
  scopeKey: string;
  fromStatus: string | null;
  toStatus: string;
  reasonCode: string | null;
  benignChecksJson: unknown;
  notes: string;
  actorMode: string;
  actorLabel: string;
  snapshotId?: string;
  ruleVersion?: string;
  createdAt: Date;
}): ReviewEventDto {
  return {
    id: row.id,
    reviewCaseId: row.reviewCaseId,
    cig: row.cig,
    scopeKey: row.scopeKey,
    fromStatus: (row.fromStatus as ReviewStatus | null) ?? null,
    toStatus: row.toStatus as ReviewStatus,
    reasonCode: row.reasonCode,
    benignChecks: asBenignCheckIds(row.benignChecksJson),
    notes: row.notes,
    actorMode: row.actorMode,
    actorLabel: row.actorLabel,
    snapshotId: row.snapshotId,
    ruleVersion: row.ruleVersion,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapQueueTender(
  row: {
    cig: string;
    sourceMonth: string;
    procBucket: string;
    tipoSceltaContraente: string;
    oggettoPrincipaleContratto: string;
    oggettoLotto: string;
    codCpv: string;
    cpvDivision: string;
    cpvGroup: string;
    importoComplessivoGara: number | null;
    importoLotto: number | null;
    importoAggiudicazione: number | null;
    effectiveValue: number;
    dataPubblicazione: Date | null;
    dataScadenzaOfferta: Date | null;
    windowDays: number | null;
    dataAggiudicazioneDefinitiva: Date | null;
    buyerKey: string;
    buyerName: string;
    winnerCount: number | null;
    primarySupplierKey: string | null;
    primarySupplierName: string | null;
    hasNaturalPersonWinner: boolean;
    isPnrrPnc: boolean;
    cupCount: number;
    hasSingleOfferAttr: boolean;
    c1ProvenanceBadge: string;
    c1StructuralTag: string;
    hasFalseSingleBidConflict: boolean;
    isNearCapAttr: boolean;
    d2RotationStatus: string;
    hasRepeatSupplierAttr: boolean;
    c3Below30dTier: string;
    variantCount: number;
    cigFlagCount: number;
    pairBuyerFlagCount: number;
    secondaryFlagCount: number;
    c1CooccurrenceCount: number;
    totalTriageSignals: number;
    uiRuleIdsJson: unknown;
  },
  reviewCase: ReviewCaseDto | null,
): QueueTenderItem {
  return {
    cig: row.cig,
    sourceMonth: row.sourceMonth,
    procBucket: row.procBucket,
    tipoSceltaContraente: row.tipoSceltaContraente,
    oggettoPrincipaleContratto: row.oggettoPrincipaleContratto,
    oggettoLotto: row.oggettoLotto,
    codCpv: row.codCpv,
    cpvDivision: row.cpvDivision,
    cpvGroup: row.cpvGroup,
    importoComplessivoGara: row.importoComplessivoGara,
    importoLotto: row.importoLotto,
    importoAggiudicazione: row.importoAggiudicazione,
    effectiveValue: row.effectiveValue,
    dataPubblicazione: formatDateOnly(row.dataPubblicazione),
    dataScadenzaOfferta: formatDateOnly(row.dataScadenzaOfferta),
    windowDays: row.windowDays,
    dataAggiudicazioneDefinitiva: formatDateOnly(row.dataAggiudicazioneDefinitiva),
    buyerKey: row.buyerKey,
    buyerName: row.buyerName,
    winnerCount: row.winnerCount,
    primarySupplierKey: row.primarySupplierKey,
    primarySupplierName: row.primarySupplierName,
    hasNaturalPersonWinner: row.hasNaturalPersonWinner,
    isPnrrPnc: row.isPnrrPnc,
    cupCount: row.cupCount,
    hasSingleOfferAttr: row.hasSingleOfferAttr,
    c1ProvenanceBadge: row.c1ProvenanceBadge,
    c1StructuralTag: row.c1StructuralTag,
    hasFalseSingleBidConflict: row.hasFalseSingleBidConflict,
    isNearCapAttr: row.isNearCapAttr,
    d2RotationStatus: row.d2RotationStatus as D2RotationStatus,
    hasRepeatSupplierAttr: row.hasRepeatSupplierAttr,
    c3Below30dTier: row.c3Below30dTier,
    variantCount: row.variantCount,
    cigFlagCount: row.cigFlagCount,
    pairBuyerFlagCount: row.pairBuyerFlagCount,
    secondaryFlagCount: row.secondaryFlagCount,
    c1CooccurrenceCount: row.c1CooccurrenceCount,
    totalTriageSignals: row.totalTriageSignals,
    uiRuleIds: asStringArray(row.uiRuleIdsJson).filter((r) => !HIDDEN_RULE_IDS.has(r)),
    reviewCase,
  };
}

export class PrismaAppaltiRepository implements AppaltiRepository {
  private privacySummaryCache: {
    at: number;
    value: { withheldFlaggedTenders: number; withheldFlaggedPairs: number };
  } | null = null;
  private snapshotBindingCache: { at: number; value: SnapshotBinding } | null = null;

  constructor(private readonly prisma: PrismaClient) {}

  async getPrivacySummary(): Promise<{ withheldFlaggedTenders: number; withheldFlaggedPairs: number }> {
    const now = Date.now();
    if (this.privacySummaryCache && now - this.privacySummaryCache.at < STATIC_CACHE_TTL_MS) {
      return this.privacySummaryCache.value;
    }
    const [withheldFlaggedTenders, withheldFlaggedPairs] = await Promise.all([
      this.prisma.triageTender.count({ where: NATURAL_PERSON_FLAGGED_WHERE }),
      this.prisma.buyerSupplierPattern.count({
        where: { supplierIsNaturalPerson: true, isFlagged: true },
      }),
    ]);
    const value = { withheldFlaggedTenders, withheldFlaggedPairs };
    this.privacySummaryCache = { at: now, value };
    return value;
  }

  /** Snapshot + rule version written by the seeder; never blocks a review write. */
  async getSnapshotBinding(): Promise<SnapshotBinding> {
    const now = Date.now();
    if (this.snapshotBindingCache && now - this.snapshotBindingCache.at < STATIC_CACHE_TTL_MS) {
      return this.snapshotBindingCache.value;
    }
    let value = UNKNOWN_BINDING;
    try {
      const artifact = await this.prisma.metadataArtifact.findUnique({
        where: { artifactKey: "snapshot_binding" },
      });
      const payload = asRecord(artifact?.payloadJson);
      if (typeof payload.snapshot_id === "string" && typeof payload.rule_version === "string") {
        value = { snapshotId: payload.snapshot_id, ruleVersion: payload.rule_version };
      }
    } catch {
      value = UNKNOWN_BINDING;
    }
    this.snapshotBindingCache = { at: now, value };
    return value;
  }

  async healthCheck(): Promise<{ ok: boolean; tenderCount: number; artifactCount: number }> {
    const [tenderCount, artifactCount] = await Promise.all([
      this.prisma.triageTender.count(),
      this.prisma.metadataArtifact.count(),
    ]);
    return { ok: true, tenderCount, artifactCount };
  }

  private async buildQueueWhere(
    query: QueueQuery,
    scopeKey: string | null,
    privacy: PrivacyOptions = NO_PRIVACY_WITHHOLDING,
  ): Promise<Prisma.TriageTenderWhereInput> {
    const andClauses: Prisma.TriageTenderWhereInput[] = [];

    if (privacy.withholdNaturalPersonFlags) {
      andClauses.push({ NOT: NATURAL_PERSON_FLAGGED_WHERE });
    }

    if (query.cohort !== "ALL") {
      andClauses.push({ procBucket: query.cohort });
    }

    switch (query.preset) {
      case "COOCCURRENCE":
        andClauses.push({ totalTriageSignals: { gte: 2 } });
        break;
      case "C3_C1":
        andClauses.push({
          hasSingleOfferAttr: true,
          uiRuleIdsJson: { array_contains: ["C3_SHORT_WINDOW_OPEN_RESTRICTED"] },
        });
        break;
      case "C3_STRONG_MOD":
        andClauses.push({ c3Below30dTier: { in: ["STRONG", "MODERATE"] } });
        break;
      case "FALSE_SINGLE_BID":
        andClauses.push({ hasFalseSingleBidConflict: true });
        break;
      case "D1_BUYER":
        andClauses.push({ uiRuleIdsJson: { array_contains: ["D1_BUYER_BUNCHING"] } });
        break;
      case "D2_CONSECUTIVE":
        // D2-SPLIT (<= 7d, summed at the Art. 50 cap) and D2-ROTATION (> 30d) flags
        andClauses.push({
          OR: [
            { uiRuleIdsJson: { array_contains: ["D2A_SPLIT_VERIFIED_CPV"] } },
            { uiRuleIdsJson: { array_contains: ["D2B_SPLIT_CPV_UNAVAILABLE"] } },
            { uiRuleIdsJson: { array_contains: ["D2A_ROTATION_VERIFIED_CPV"] } },
            { uiRuleIdsJson: { array_contains: ["D2B_REPEAT_CPV_UNAVAILABLE"] } },
          ],
        });
        break;
      case "D3_CONCENTRATION":
        andClauses.push({
          uiRuleIdsJson: { array_contains: ["D3_BUYER_SUPPLIER_CONCENTRATION"] },
        });
        break;
      case "E1_VARIANTS":
        // Only multi-variant contracts are an execution cue; single variants are attributes
        andClauses.push({ variantCount: { gte: 2 } });
        break;
      case "ALL":
        break;
    }

    if (query.ruleId && !HIDDEN_RULE_IDS.has(query.ruleId)) {
      andClauses.push({ uiRuleIdsJson: { array_contains: [query.ruleId] } });
    }

    if (query.c3Tier) {
      andClauses.push({ c3Below30dTier: query.c3Tier });
    }

    if (query.c1Badge) {
      andClauses.push({ c1ProvenanceBadge: query.c1Badge });
    }

    if (query.d2Status) {
      andClauses.push({ d2RotationStatus: query.d2Status });
    }

    if (query.buyerKey) {
      andClauses.push({ buyerKey: query.buyerKey });
    }

    if (query.supplierKey) {
      andClauses.push({ primarySupplierKey: query.supplierKey });
    }

    if (query.pnrrOnly) {
      andClauses.push({ isPnrrPnc: true });
    }

    if (query.minSignals !== undefined) {
      andClauses.push({ totalTriageSignals: { gte: query.minSignals } });
    }

    if (query.q && query.q.length > 0) {
      andClauses.push({
        OR: [
          { cig: { contains: query.q.toUpperCase(), mode: "insensitive" } },
          { buyerName: { contains: query.q, mode: "insensitive" } },
          { primarySupplierName: { contains: query.q, mode: "insensitive" } },
          { oggettoLotto: { contains: query.q, mode: "insensitive" } },
        ],
      });
    }

    // Read-only callers (`scopeKey === null`) never touch `review_cases`.
    if (scopeKey !== null && query.reviewStatus !== "ALL") {
      if (query.reviewStatus === "NEW") {
        const touched = await this.prisma.reviewCase.findMany({
          where: { scopeKey, status: { not: "NEW" } },
          select: { cig: true },
        });
        if (touched.length > 0) {
          andClauses.push({ cig: { notIn: touched.map((t) => t.cig) } });
        }
      } else {
        const matched = await this.prisma.reviewCase.findMany({
          where: { scopeKey, status: query.reviewStatus },
          select: { cig: true },
        });
        andClauses.push({ cig: { in: matched.map((m) => m.cig) } });
      }
    }

    return andClauses.length > 0 ? { AND: andClauses } : {};
  }

  private getQueueOrderBy(): Prisma.TriageTenderOrderByWithRelationInput[] {
    return [
      { totalTriageSignals: "desc" },
      { secondaryFlagCount: "desc" },
      { effectiveValue: "desc" },
      { cig: "asc" },
    ];
  }

  async queryQueue(
    query: QueueQuery,
    scopeKey: string | null,
    privacy: PrivacyOptions = NO_PRIVACY_WITHHOLDING,
  ): Promise<{ items: QueueTenderItem[]; total: number }> {
    const where = await this.buildQueueWhere(query, scopeKey, privacy);
    const skip = (query.page - 1) * query.pageSize;

    const [rows, total] = await Promise.all([
      this.prisma.triageTender.findMany({
        where,
        orderBy: this.getQueueOrderBy(),
        skip,
        take: query.pageSize,
      }),
      this.prisma.triageTender.count({ where }),
    ]);

    const cigs = rows.map((r) => r.cig);
    const reviewCases =
      scopeKey !== null && cigs.length > 0
        ? await this.prisma.reviewCase.findMany({
            where: { scopeKey, cig: { in: cigs } },
          })
        : [];
    const caseByCig = new Map(reviewCases.map((c) => [c.cig, mapReviewCase(c)]));

    return {
      items: rows.map((r) => mapQueueTender(r, caseByCig.get(r.cig) ?? null)),
      total,
    };
  }

  async exportQueueRows(
    query: QueueQuery,
    scopeKey: string | null,
    maxRows: number,
    privacy: PrivacyOptions = NO_PRIVACY_WITHHOLDING,
  ): Promise<QueueTenderItem[]> {
    const where = await this.buildQueueWhere(query, scopeKey, privacy);
    const rows = await this.prisma.triageTender.findMany({
      where,
      orderBy: this.getQueueOrderBy(),
      take: maxRows,
    });
    const cigs = rows.map((r) => r.cig);
    const reviewCases =
      scopeKey !== null && cigs.length > 0
        ? await this.prisma.reviewCase.findMany({
            where: { scopeKey, cig: { in: cigs } },
          })
        : [];
    const caseByCig = new Map(reviewCases.map((c) => [c.cig, mapReviewCase(c)]));
    return rows.map((r) => mapQueueTender(r, caseByCig.get(r.cig) ?? null));
  }

  private async getD1RegionalRates(): Promise<{
    baseRatePct: number;
    buyerThresholdPct: number;
  }> {
    const artifact = await this.prisma.metadataArtifact.findUnique({
      where: { artifactKey: "rule_summary" },
    });
    const summary = asRecord(artifact?.payloadJson);
    const d1 = asRecord(summary.D1_threshold_bunching);
    const baseRatePct =
      typeof d1.near_cap_90_rate_pct === "number"
        ? d1.near_cap_90_rate_pct
        : DEFAULT_D1_REGIONAL_BASE_RATE_PCT;
    const buyerThresholdPct =
      typeof d1.buyer_pattern_share_threshold_pct === "number"
        ? d1.buyer_pattern_share_threshold_pct
        : Math.max(10, Number((3 * baseRatePct).toFixed(2)));
    return { baseRatePct, buyerThresholdPct };
  }

  async getTenderDetail(
    cig: string,
    scopeKey: string | null,
  ): Promise<TenderDetailPayload | null> {
    const normalizedCig = cig.trim().toUpperCase();
    const tenderRow = await this.prisma.triageTender.findUnique({
      where: { cig: normalizedCig },
    });
    if (!tenderRow) return null;

    const [
      flagRows,
      winnerRows,
      variantRows,
      buyerD1Row,
      pairRows,
      reviewCaseRow,
      reviewEventRows,
      d1Rates,
    ] = await Promise.all([
      this.prisma.flagEvent.findMany({
        where: {
          cig: normalizedCig,
          showInUi: true,
          ruleId: { notIn: Array.from(HIDDEN_RULE_IDS) },
        },
        orderBy: { ruleId: "asc" },
      }),
      this.prisma.tenderWinner.findMany({
        where: { cig: normalizedCig },
        orderBy: [{ idAggiudicazione: "asc" }, { supplierKey: "asc" }],
      }),
      this.prisma.tenderVariant.findMany({
        where: { cig: normalizedCig },
        orderBy: [{ dataApprovazioneVariante: "asc" }, { variantKey: "asc" }],
      }),
      this.prisma.buyerD1Pattern.findUnique({
        where: { buyerKey: tenderRow.buyerKey },
      }),
      this.prisma.buyerSupplierPattern.findMany({
        where: {
          buyerKey: tenderRow.buyerKey,
          cigsJson: { array_contains: [normalizedCig] },
        },
        orderBy: [{ isFlagged: "desc" }, { totalValue: "desc" }],
      }),
      scopeKey !== null
        ? this.prisma.reviewCase.findUnique({
            where: { cig_scopeKey: { cig: normalizedCig, scopeKey } },
          })
        : Promise.resolve(null),
      scopeKey !== null
        ? this.prisma.reviewEvent.findMany({
            where: { cig: normalizedCig, scopeKey },
            orderBy: { createdAt: "desc" },
          })
        : Promise.resolve([]),
      this.getD1RegionalRates(),
    ]);

    const reviewCase = reviewCaseRow ? mapReviewCase(reviewCaseRow) : null;
    const flagEvents: FlagEventDto[] = flagRows
      .filter((f) => f.showInUi && !HIDDEN_RULE_IDS.has(f.ruleId))
      .map((f) => ({
        cig: f.cig,
        ruleId: f.ruleId,
        ruleScope: f.ruleScope,
        uiRole: f.uiRole,
        showInUi: f.showInUi,
        statutoryRef: f.statutoryRef,
        evidence: asRecord(f.evidenceJson),
        benignExplanation: f.benignExplanation,
      }));

    const winners: TenderWinnerDto[] = winnerRows.map((w) => ({
      id: w.id,
      cig: w.cig,
      idAggiudicazione: w.idAggiudicazione,
      supplierKey: w.supplierKey,
      supplierCfClass: w.supplierCfClass,
      isNaturalPerson: w.isNaturalPerson,
      supplierName: w.supplierName,
      ruolo: w.ruolo,
      tipoSoggetto: w.tipoSoggetto,
    }));

    const variants: TenderVariantDto[] = variantRows.map((v) => ({
      id: v.id,
      cig: v.cig,
      idAggiudicazione: v.idAggiudicazione,
      variantKey: v.variantKey,
      codMotivoVariante: v.codMotivoVariante,
      motivoVariante: v.motivoVariante,
      dataApprovazioneVariante: formatDateOnly(v.dataApprovazioneVariante),
      dataAttoAggiuntivo: formatDateOnly(v.dataAttoAggiuntivo),
    }));

    const buyerD1Pattern: BuyerD1PatternDto | null = buyerD1Row
      ? {
          buyerKey: buyerD1Row.buyerKey,
          buyerName: buyerD1Row.buyerName,
          standaloneAwards: buyerD1Row.standaloneAwards,
          nearCap90Count: buyerD1Row.nearCap90Count,
          nearCap95Count: buyerD1Row.nearCap95Count,
          overCapCount: buyerD1Row.overCapCount,
          totalStandaloneValue: buyerD1Row.totalStandaloneValue,
          nearCapValue: buyerD1Row.nearCapValue,
          nearCapShare: buyerD1Row.nearCapShare,
          ratioVsRegionalBase: buyerD1Row.ratioVsRegionalBase,
          isBuyerBunchingFlagged: buyerD1Row.isBuyerBunchingFlagged,
        }
      : null;

    const buyerSupplierPatterns: BuyerSupplierPatternDto[] = pairRows.map((p) => ({
      patternFamily: p.patternFamily,
      patternType: p.patternType,
      buyerKey: p.buyerKey,
      buyerName: p.buyerName,
      supplierKey: p.supplierKey,
      supplierName: p.supplierName,
      supplierIsNaturalPerson: p.supplierIsNaturalPerson,
      detailBucket: p.detailBucket,
      cigCount: p.cigCount,
      metricCount: p.metricCount,
      consecutiveCigCount: p.consecutiveCigCount,
      isFlagged: p.isFlagged,
      totalValue: p.totalValue,
      spendShare: p.spendShare,
      cigs: asStringArray(p.cigsJson),
      flaggedCigs: asStringArray(p.flaggedCigsJson),
    }));

    return {
      tender: mapQueueTender(tenderRow, reviewCase),
      flagEvents,
      winners,
      variants,
      buyerD1Pattern,
      d1RegionalBaseRatePct: d1Rates.baseRatePct,
      buyerSupplierPatterns,
      reviewCase,
      reviewEvents: reviewEventRows.map(mapReviewEvent),
      provenance: {
        licence: ANAC_LICENCE,
        analyticCutoff: ANALYTIC_CUTOFF_LABEL,
        cupTagAsOfDate: CUP_TAG_AS_OF_DATE,
        c2HiddenFromUi: true,
      },
    };
  }

  async queryBuyers(
    query: BuyersQuery,
    privacy: PrivacyOptions = NO_PRIVACY_WITHHOLDING,
  ): Promise<BuyersResponsePayload> {
    const d1Rates = await this.getD1RegionalRates();
    const skip = (query.page - 1) * query.pageSize;

    if (query.tab === "d1") {
      const where: Prisma.BuyerD1PatternWhereInput = {};
      if (query.flaggedOnly) {
        where.isBuyerBunchingFlagged = true;
      }
      if (query.q && query.q.length > 0) {
        where.OR = [
          { buyerName: { contains: query.q, mode: "insensitive" } },
          { buyerKey: { contains: query.q, mode: "insensitive" } },
        ];
      }

      const [rows, total] = await Promise.all([
        this.prisma.buyerD1Pattern.findMany({
          where,
          orderBy: [
            { isBuyerBunchingFlagged: "desc" },
            { nearCap90Count: "desc" },
            { nearCapShare: "desc" },
            { buyerKey: "asc" },
          ],
          skip,
          take: query.pageSize,
        }),
        this.prisma.buyerD1Pattern.count({ where }),
      ]);

      return {
        tab: "d1",
        d1RegionalBaseRatePct: d1Rates.baseRatePct,
        d1BuyerThresholdPct: d1Rates.buyerThresholdPct,
        total,
        page: query.page,
        pageSize: query.pageSize,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        d1Items: rows,
      };
    }

    const patternFamily = query.tab === "d2" ? "D2" : "D3";
    const where: Prisma.BuyerSupplierPatternWhereInput = { patternFamily };
    if (privacy.withholdNaturalPersonFlags) {
      where.NOT = { supplierIsNaturalPerson: true, isFlagged: true };
    }
    if (query.tab === "d2") {
      if (query.flaggedOnly) {
        where.isFlagged = true;
      }
      if (query.d2Tier !== "ALL") {
        where.patternType = query.d2Tier;
      }
    }
    if (query.q && query.q.length > 0) {
      where.OR = [
        { buyerName: { contains: query.q, mode: "insensitive" } },
        { supplierName: { contains: query.q, mode: "insensitive" } },
        { buyerKey: { contains: query.q, mode: "insensitive" } },
        { supplierKey: { contains: query.q, mode: "insensitive" } },
        { detailBucket: { contains: query.q, mode: "insensitive" } },
      ];
    }

    const orderBy: Prisma.BuyerSupplierPatternOrderByWithRelationInput[] =
      query.tab === "d2"
        ? [
            { isFlagged: "desc" },
            { consecutiveCigCount: "desc" },
            { totalValue: "desc" },
            { buyerKey: "asc" },
          ]
        : [{ spendShare: "desc" }, { totalValue: "desc" }, { buyerKey: "asc" }];

    const [rows, total] = await Promise.all([
      this.prisma.buyerSupplierPattern.findMany({
        where,
        orderBy,
        skip,
        take: query.pageSize,
      }),
      this.prisma.buyerSupplierPattern.count({ where }),
    ]);

    return {
      tab: query.tab,
      d1RegionalBaseRatePct: d1Rates.baseRatePct,
      d1BuyerThresholdPct: d1Rates.buyerThresholdPct,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      pairItems: rows.map((p) => ({
        patternFamily: p.patternFamily,
        patternType: p.patternType,
        buyerKey: p.buyerKey,
        buyerName: p.buyerName,
        supplierKey: p.supplierKey,
        supplierName: p.supplierName,
        supplierIsNaturalPerson: p.supplierIsNaturalPerson,
        detailBucket: p.detailBucket,
        cigCount: p.cigCount,
        metricCount: p.metricCount,
        consecutiveCigCount: p.consecutiveCigCount,
        isFlagged: p.isFlagged,
        totalValue: p.totalValue,
        spendShare: p.spendShare,
        cigs: asStringArray(p.cigsJson),
        flaggedCigs: asStringArray(p.flaggedCigsJson),
      })),
    };
  }

  async getLineage(): Promise<LineageResponsePayload> {
    const artifacts = await this.prisma.metadataArtifact.findMany({
      where: {
        artifactKey: {
          in: ["snapshot_manifest", "rule_summary", "lineage_summary", "snapshot_binding"],
        },
      },
    });
    const byKey = new Map(artifacts.map((a) => [a.artifactKey, asRecord(a.payloadJson)]));
    const binding = byKey.get("snapshot_binding");

    return {
      licence: ANAC_LICENCE,
      analyticCutoff: ANALYTIC_CUTOFF_LABEL,
      cupTagAsOfDate: CUP_TAG_AS_OF_DATE,
      snapshotManifest: byKey.get("snapshot_manifest") ?? null,
      ruleSummary: byKey.get("rule_summary") ?? null,
      lineageSummary: byKey.get("lineage_summary") ?? null,
      snapshotBinding:
        binding && typeof binding.snapshot_id === "string" && typeof binding.rule_version === "string"
          ? { snapshot_id: binding.snapshot_id, rule_version: binding.rule_version }
          : null,
    };
  }

  async listReviews(
    query: ReviewsQuery,
    scopeKey: string | null,
  ): Promise<{ cases: ReviewCaseDto[]; recentEvents: ReviewEventDto[]; total: number }> {
    // Public read-only callers NEVER read official review cases or notes.
    if (scopeKey === null) {
      return { cases: [], recentEvents: [], total: 0 };
    }

    const caseWhere: Prisma.ReviewCaseWhereInput = { scopeKey };
    if (query.cig) caseWhere.cig = query.cig;
    if (query.status !== "ALL") caseWhere.status = query.status;

    const eventWhere: Prisma.ReviewEventWhereInput = { scopeKey };
    if (query.cig) eventWhere.cig = query.cig;

    const [cases, total, recentEvents] = await Promise.all([
      this.prisma.reviewCase.findMany({
        where: caseWhere,
        orderBy: { updatedAt: "desc" },
        take: query.limit,
      }),
      this.prisma.reviewCase.count({ where: caseWhere }),
      this.prisma.reviewEvent.findMany({
        where: eventWhere,
        orderBy: { createdAt: "desc" },
        take: query.limit,
      }),
    ]);

    return {
      cases: cases.map(mapReviewCase),
      recentEvents: recentEvents.map(mapReviewEvent),
      total,
    };
  }

  async applyReviewTransition(params: {
    input: CreateReviewTransitionInput;
    scopeKey: string;
    actorMode: "PASSCODE" | "SANDBOX";
    actorLabel: string;
  }): Promise<ReviewTransitionResult> {
    const { input, scopeKey, actorMode, actorLabel } = params;

    const tender = await this.prisma.triageTender.findUnique({
      where: { cig: input.cig },
      select: { cig: true },
    });
    if (!tender) {
      throw new TenderNotFoundError(input.cig);
    }

    const binding = await this.getSnapshotBinding();

    if (actorMode === "SANDBOX") {
      // Global ceiling across all sandbox sessions: purge expired rows opportunistically first
      const globalCount = await this.prisma.reviewEvent.count({
        where: { scopeKey: { startsWith: "sandbox_" } },
      });
      if (globalCount >= MAX_SANDBOX_EVENTS_GLOBAL) {
        await this.purgeExpiredSandboxData();
      }
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (actorMode === "SANDBOX") {
          await tx.$queryRawUnsafe(SANDBOX_QUOTA_LOCK_SQL);
          const [eventCount, globalCount] = await Promise.all([
            tx.reviewEvent.count({ where: { scopeKey } }),
            tx.reviewEvent.count({ where: { scopeKey: { startsWith: "sandbox_" } } }),
          ]);
          if (globalCount >= MAX_SANDBOX_EVENTS_GLOBAL) {
            throw new SandboxQuotaError(MAX_SANDBOX_EVENTS_GLOBAL, "GLOBAL");
          }
          if (eventCount >= MAX_SANDBOX_EVENTS_PER_SCOPE) {
            throw new SandboxQuotaError(MAX_SANDBOX_EVENTS_PER_SCOPE);
          }
        }

        const existing = await tx.reviewCase.findUnique({
          where: { cig_scopeKey: { cig: input.cig, scopeKey } },
        });

        const fromStatus: ReviewStatus = (existing?.status as ReviewStatus) ?? "NEW";
        if (!isValidReviewTransition(fromStatus, input.toStatus)) {
          throw new TransitionConflictError(
            fromStatus,
            input.toStatus,
            ALLOWED_TRANSITIONS[fromStatus],
          );
        }

        if (
          (fromStatus === "DISMISSED_BENIGN" || fromStatus === "ESCALATE_AUDIT") &&
          input.toStatus === "UNDER_REVIEW" &&
          input.notes.trim().length < 5
        ) {
          throw new DomainValidationError(
            "notes (>= 5 characters) are required when reopening a finalized review case",
            "notes",
          );
        }

        const effectiveReason =
          input.reasonCode ??
          (input.toStatus === "UNDER_REVIEW"
            ? fromStatus === "NEW"
              ? "INITIAL_TRIAGE"
              : "REOPENED_FOR_REVIEW"
            : null);

        let updatedCase;
        if (existing) {
          // Compare-and-set update prevents lost updates under READ COMMITTED concurrency
          const cas = await tx.reviewCase.updateMany({
            where: { id: existing.id, status: fromStatus },
            data: {
              status: input.toStatus,
              reasonCode: effectiveReason,
              benignChecksJson: input.benignChecks,
              notes: input.notes,
              actorLabel,
              snapshotId: binding.snapshotId,
              ruleVersion: binding.ruleVersion,
            },
          });
          if (cas.count === 0) {
            throw new ConcurrentModificationError(input.cig);
          }
          updatedCase = await tx.reviewCase.findUniqueOrThrow({
            where: { id: existing.id },
          });
        } else {
          updatedCase = await tx.reviewCase.create({
            data: {
              cig: input.cig,
              scopeKey,
              status: input.toStatus,
              reasonCode: effectiveReason,
              benignChecksJson: input.benignChecks,
              notes: input.notes,
              actorLabel,
              snapshotId: binding.snapshotId,
              ruleVersion: binding.ruleVersion,
            },
          });
        }

        const createdEvent = await tx.reviewEvent.create({
          data: {
            reviewCaseId: updatedCase.id,
            cig: input.cig,
            scopeKey,
            fromStatus,
            toStatus: input.toStatus,
            reasonCode: effectiveReason,
            benignChecksJson: input.benignChecks,
            notes: input.notes,
            actorMode,
            actorLabel,
            snapshotId: binding.snapshotId,
            ruleVersion: binding.ruleVersion,
          },
        });

        return {
          reviewCase: mapReviewCase(updatedCase),
          event: mapReviewEvent(createdEvent),
        };
      });
    } catch (err) {
      if (isPrismaUniqueConstraintError(err)) {
        throw new ConcurrentModificationError(input.cig);
      }
      throw err;
    }
  }

  async purgeExpiredSandboxData(
    nowMs: number = Date.now(),
  ): Promise<{ deletedEvents: number; deletedCases: number }> {
    const cutoff = new Date(nowMs - SANDBOX_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    // Delete expired sandbox events first (allowed by Postgres trigger for >7d sandbox_% rows),
    // then clean up expired sandbox cases that no longer have any active events.
    const deletedEventsRes = await this.prisma.reviewEvent.deleteMany({
      where: {
        scopeKey: { startsWith: "sandbox_" },
        createdAt: { lt: cutoff },
      },
    });
    const deletedCasesRes = await this.prisma.reviewCase.deleteMany({
      where: {
        scopeKey: { startsWith: "sandbox_" },
        updatedAt: { lt: cutoff },
        events: { none: {} },
      },
    });
    return {
      deletedEvents: deletedEventsRes.count,
      deletedCases: deletedCasesRes.count,
    };
  }
}

let testRepositoryOverride: AppaltiRepository | null = null;

export function setRepositoryForTests(repo: AppaltiRepository | null): void {
  testRepositoryOverride = repo;
}

export function getRepository(): AppaltiRepository {
  if (testRepositoryOverride) return testRepositoryOverride;
  return new PrismaAppaltiRepository(getPrismaClient());
}
