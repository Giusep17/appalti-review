import type { PrismaClient } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as authDelete, GET as authGet, POST as authPost } from "@/app/api/auth/session/route";
import { GET as buyersGet } from "@/app/api/buyers/route";
import { GET as exportCsvGet } from "@/app/api/export.csv/route";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as lineageGet } from "@/app/api/lineage/route";
import { GET as queueGet } from "@/app/api/queue/route";
import { GET as reviewsGet, POST as reviewsPost } from "@/app/api/reviews/route";
import robots from "@/app/robots";
import { GET as tenderDetailGet } from "@/app/api/tenders/[cig]/route";
import { resetPasscodeRateLimiterForTests } from "@/lib/auth";
import {
  ANAC_ATTRIBUTION,
  ANALYTIC_CUTOFF_LABEL,
  ANAC_LICENCE,
  CUP_TAG_AS_OF_DATE,
  HIDDEN_RULE_IDS,
  MAX_SANDBOX_EVENTS_GLOBAL,
  MAX_SANDBOX_EVENTS_PER_SCOPE,
  SANDBOX_RETENTION_DAYS,
} from "@/lib/constants";
import {
  DomainValidationError,
  SandboxQuotaError,
  TenderNotFoundError,
  TransitionConflictError,
} from "@/lib/errors";
import { PrismaAppaltiRepository, setRepositoryForTests } from "@/lib/repository";
import {
  ALLOWED_TRANSITIONS,
  isValidReviewTransition,
  type BuyersQuery,
  type CreateReviewTransitionInput,
  type QueueQuery,
  type ReviewStatus,
  type ReviewsQuery,
} from "@/lib/review-workflow";
import { isNaturalPersonFlagged, type PrivacyOptions } from "@/lib/privacy";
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
} from "@/lib/types";

const STRONG_PASSCODE = "RpctAudit!2024#Lombardia$StrongKey99";

class InMemoryAppaltiRepository implements AppaltiRepository {
  tenders: QueueTenderItem[];
  flags: FlagEventDto[];
  d1Patterns: BuyerD1PatternDto[];
  pairPatterns: BuyerSupplierPatternDto[];
  cases = new Map<string, ReviewCaseDto>();
  events: ReviewEventDto[] = [];
  private seq = 1;

  constructor() {
    this.tenders = [
      {
        cig: "B0D35C06FD",
        sourceMonth: "2024_03",
        procBucket: "COMPETITIVE",
        tipoSceltaContraente: "PROCEDURA APERTA",
        oggettoPrincipaleContratto: "SERVIZI",
        oggettoLotto: "Manutenzione impianti traslazione verticale Lotto 1",
        codCpv: "50750000-7",
        cpvDivision: "50",
        cpvGroup: "507",
        importoComplessivoGara: 11050000,
        importoLotto: 11050000,
        importoAggiudicazione: 9340000,
        effectiveValue: 9340000,
        dataPubblicazione: "2024-03-10",
        dataScadenzaOfferta: "2024-04-20",
        windowDays: 41,
        dataAggiudicazioneDefinitiva: "2024-05-15",
        buyerKey: "01111111111",
        buyerName: "AZIENDA TRASPORTI URBANI S.P.A.",
        winnerCount: 1,
        primarySupplierKey: "09999999991",
        primarySupplierName: "ELEVATORI NORD S.P.A.",
        hasNaturalPersonWinner: false,
        isPnrrPnc: false,
        cupCount: 0,
        hasSingleOfferAttr: false,
        c1ProvenanceBadge: "SOURCE_CONFLICT_FALSE_SINGLE_BID",
        c1StructuralTag: "NONE",
        hasFalseSingleBidConflict: true,
        isNearCapAttr: false,
        d2RotationStatus: "NOT_APPLICABLE",
        hasRepeatSupplierAttr: false,
        c3Below30dTier: "NONE",
        variantCount: 0,
        cigFlagCount: 0,
        pairBuyerFlagCount: 0,
        secondaryFlagCount: 0,
        c1CooccurrenceCount: 0,
        totalTriageSignals: 0,
        uiRuleIds: ["C1_SOURCE_CONFLICT_DISMISSAL"],
        reviewCase: null,
      },
      {
        cig: "B0ACFF0E40",
        sourceMonth: "2024_03",
        procBucket: "COMPETITIVE",
        tipoSceltaContraente: "PROCEDURA APERTA",
        oggettoPrincipaleContratto: "SERVIZI",
        oggettoLotto: "Servizio trattamento digestato liquido",
        codCpv: "90513000-6",
        cpvDivision: "90",
        cpvGroup: "905",
        importoComplessivoGara: 2142000,
        importoLotto: 2142000,
        importoAggiudicazione: 2142000,
        effectiveValue: 2142000,
        dataPubblicazione: "2024-03-07",
        dataScadenzaOfferta: "2024-03-20",
        windowDays: 13,
        dataAggiudicazioneDefinitiva: "2024-04-10",
        buyerKey: "02222222222",
        buyerName: "UTILITY RIFIUTI INTERCOMUNALE S.P.A.",
        winnerCount: 1,
        primarySupplierKey: "08888888882",
        primarySupplierName: "TRATTAMENTO AMBIENTE S.R.L.",
        hasNaturalPersonWinner: false,
        isPnrrPnc: false,
        cupCount: 1,
        hasSingleOfferAttr: true,
        c1ProvenanceBadge: "CORROBORATED",
        c1StructuralTag: "NONE",
        hasFalseSingleBidConflict: false,
        isNearCapAttr: false,
        d2RotationStatus: "NOT_APPLICABLE",
        hasRepeatSupplierAttr: false,
        c3Below30dTier: "STRONG",
        variantCount: 0,
        cigFlagCount: 1,
        pairBuyerFlagCount: 0,
        secondaryFlagCount: 0,
        c1CooccurrenceCount: 1,
        totalTriageSignals: 2,
        uiRuleIds: ["C1_SINGLE_OFFER_ATTR", "C3_SHORT_WINDOW_OPEN_RESTRICTED"],
        reviewCase: null,
      },
      {
        cig: "B0E4A65255",
        sourceMonth: "2024_03",
        procBucket: "DIRECT_STANDALONE",
        tipoSceltaContraente: "AFFIDAMENTO DIRETTO",
        oggettoPrincipaleContratto: "FORNITURE",
        oggettoLotto: "Ricambi materiale rotabile tranviario",
        codCpv: "34632000-6",
        cpvDivision: "34",
        cpvGroup: "346",
        importoComplessivoGara: 95000,
        importoLotto: 95000,
        importoAggiudicazione: 95000,
        effectiveValue: 95000,
        dataPubblicazione: "2024-03-19",
        dataScadenzaOfferta: "2024-03-19",
        windowDays: 0,
        dataAggiudicazioneDefinitiva: "2024-03-19",
        buyerKey: "01111111111",
        buyerName: "AZIENDA TRASPORTI URBANI S.P.A.",
        winnerCount: 1,
        primarySupplierKey: "07777777773",
        primarySupplierName: "COMPONENTI RAIL S.R.L.",
        hasNaturalPersonWinner: false,
        isPnrrPnc: false,
        cupCount: 0,
        hasSingleOfferAttr: false,
        c1ProvenanceBadge: "",
        c1StructuralTag: "NONE",
        hasFalseSingleBidConflict: false,
        isNearCapAttr: false,
        d2RotationStatus: "CONSECUTIVE_FLAGGED",
        hasRepeatSupplierAttr: true,
        c3Below30dTier: "NONE",
        variantCount: 0,
        cigFlagCount: 0,
        pairBuyerFlagCount: 1,
        secondaryFlagCount: 0,
        c1CooccurrenceCount: 0,
        totalTriageSignals: 1,
        uiRuleIds: ["D2A_ROTATION_VERIFIED_CPV"],
        reviewCase: null,
      },
      {
        cig: "B0WEAK0001",
        sourceMonth: "2024_04",
        procBucket: "COMPETITIVE",
        tipoSceltaContraente: "PROCEDURA APERTA",
        oggettoPrincipaleContratto: "SERVIZI",
        oggettoLotto: "Servizi di pulizia edifici comunali",
        codCpv: "90910000-9",
        cpvDivision: "90",
        cpvGroup: "909",
        importoComplessivoGara: 450000,
        importoLotto: 180000,
        importoAggiudicazione: 170000,
        effectiveValue: 170000,
        dataPubblicazione: "2024-04-01",
        dataScadenzaOfferta: "2024-04-28",
        windowDays: 27,
        dataAggiudicazioneDefinitiva: "2024-05-20",
        buyerKey: "03333333333",
        buyerName: "COMUNE GAMMA",
        winnerCount: 1,
        primarySupplierKey: "PERSON_a1b2c3d4e5",
        primarySupplierName: "[SOLE TRADER — REDACTED]",
        hasNaturalPersonWinner: true,
        isPnrrPnc: true,
        cupCount: 2,
        hasSingleOfferAttr: false,
        c1ProvenanceBadge: "MULTI_OFFER",
        c1StructuralTag: "NONE",
        hasFalseSingleBidConflict: false,
        isNearCapAttr: false,
        d2RotationStatus: "NOT_APPLICABLE",
        hasRepeatSupplierAttr: false,
        c3Below30dTier: "WEAK",
        variantCount: 0,
        cigFlagCount: 0,
        pairBuyerFlagCount: 0,
        secondaryFlagCount: 1,
        c1CooccurrenceCount: 0,
        totalTriageSignals: 0,
        uiRuleIds: ["C3_SHORT_WINDOW_OPEN_RESTRICTED"],
        reviewCase: null,
      },
    ];

    this.flags = [
      {
        cig: "B0ACFF0E40",
        ruleId: "C3_SHORT_WINDOW_OPEN_RESTRICTED",
        ruleScope: "PROCEDURE_FLAG",
        uiRole: "PRIMARY_FLAG",
        showInUi: true,
        statutoryRef:
          "Arts. 14 & 71-72 D.Lgs. 36/2023 & Reg. UE 2023/2495 (procedure-level below the 30-day reference)",
        evidence: {
          procedure: "PROCEDURA APERTA",
          lot_count: 1,
          lot_cigs: ["B0ACFF0E40"],
          window_days: 13,
          window_days_min: 13,
          window_days_max: 13,
          eu_threshold_value: 2142000,
          is_above_eu: true,
          below_30d_reference: true,
          below_30d_tier: "STRONG",
        },
        benignExplanation:
          "Verify TED dispatch date and Art. 71 c.2 prior notice or urgency dossier.",
      },
      {
        cig: "B0ACFF0E40",
        ruleId: "C1_SINGLE_OFFER_ATTR",
        ruleScope: "CIG_ATTRIBUTE",
        uiRole: "ATTRIBUTE",
        showInUi: true,
        statutoryRef: "Arts. 1, 3, 70-76 D.Lgs. 36/2023",
        evidence: {
          part_offer_count: 1,
          numero_offerte_ammesse: 1,
          provenance_badge: "CORROBORATED",
        },
        benignExplanation: "Thin specialized regional waste-treatment market.",
      },
      {
        cig: "B0ACFF0E40",
        ruleId: "C2_ALL_BUT_ONE_EXCLUDED",
        ruleScope: "CIG_FLAG",
        uiRole: "HIDDEN_OFFLINE",
        showInUi: false,
        statutoryRef: "Arts. 94-98 D.Lgs. 36/2023",
        evidence: {},
        benignExplanation: "Offline only",
      },
      {
        cig: "B0D35C06FD",
        ruleId: "C1_SOURCE_CONFLICT_DISMISSAL",
        ruleScope: "DATA_QUALITY_DIAGNOSTIC",
        uiRole: "DIAGNOSTIC_BADGE",
        showInUi: true,
        statutoryRef: "ANAC PCP source cross-check",
        evidence: {
          part_offer_count: 7,
          numero_offerte_ammesse: 7,
          num_imprese_offerenti: 1,
          corroborated_by_n_amm: true,
        },
        benignExplanation:
          "num_imprese_offerenti=1 overruled by 7 consortium-aware offers and 7 admitted offers.",
      },
    ];

    this.d1Patterns = [
      {
        buyerKey: "04444444444",
        buyerName: "COMUNE DELTA",
        standaloneAwards: 10,
        nearCap90Count: 3,
        nearCap95Count: 2,
        overCapCount: 0,
        totalStandaloneValue: 650000,
        nearCapValue: 418000,
        nearCapShare: 0.3,
        ratioVsRegionalBase: 10.53,
        isBuyerBunchingFlagged: true,
      },
    ];

    this.pairPatterns = [
      {
        patternFamily: "D2",
        patternType: "D2A_VERIFIED_CPV",
        buyerKey: "01111111111",
        buyerName: "AZIENDA TRASPORTI URBANI S.P.A.",
        supplierKey: "07777777773",
        supplierName: "COMPONENTI RAIL S.R.L.",
        supplierIsNaturalPerson: false,
        detailBucket: "346",
        cigCount: 2,
        metricCount: 2,
        consecutiveCigCount: 1,
        isFlagged: true,
        totalValue: 190000,
        spendShare: null,
        cigs: ["B0E49E8B2B", "B0E4A65255"],
        flaggedCigs: ["B0E4A65255"],
      },
      {
        patternFamily: "D2",
        patternType: "D2A_VERIFIED_CPV",
        buyerKey: "03333333333",
        buyerName: "COMUNE GAMMA",
        supplierKey: "06666666664",
        supplierName: "SERVIZI NON CONSECUTIVI S.R.L.",
        supplierIsNaturalPerson: false,
        detailBucket: "722",
        cigCount: 2,
        metricCount: 2,
        consecutiveCigCount: 0,
        isFlagged: false,
        totalValue: 45000,
        spendShare: null,
        cigs: ["B0NONCON01", "B0NONCON02"],
        flaggedCigs: [],
      },
      {
        patternFamily: "D3",
        patternType: "D3_CONCENTRATION",
        buyerKey: "05555555555",
        buyerName: "MULTIUTILITY EPSILON S.P.A.",
        supplierKey: "06666666665",
        supplierName: "MANUTENZIONE IMPIANTI S.R.L.",
        supplierIsNaturalPerson: false,
        detailBucket: "DIRECT_STANDALONE",
        cigCount: 3,
        metricCount: 4,
        consecutiveCigCount: null,
        isFlagged: true,
        totalValue: 278000,
        spendShare: 0.72,
        cigs: ["B0B5FF1439", "B0BA952219", "B0BA952220"],
        flaggedCigs: ["B0B5FF1439", "B0BA952219", "B0BA952220"],
      },
    ];
  }

  private sortQueue(rows: QueueTenderItem[]): QueueTenderItem[] {
    return [...rows].sort((a, b) => {
      if (b.totalTriageSignals !== a.totalTriageSignals) {
        return b.totalTriageSignals - a.totalTriageSignals;
      }
      if (b.secondaryFlagCount !== a.secondaryFlagCount) {
        return b.secondaryFlagCount - a.secondaryFlagCount;
      }
      if (b.effectiveValue !== a.effectiveValue) {
        return b.effectiveValue - a.effectiveValue;
      }
      return a.cig.localeCompare(b.cig);
    });
  }

  private attachCase(t: QueueTenderItem, scopeKey: string | null): QueueTenderItem {
    return {
      ...t,
      uiRuleIds: t.uiRuleIds.filter((r) => !HIDDEN_RULE_IDS.has(r)),
      reviewCase: scopeKey !== null ? (this.cases.get(`${scopeKey}:${t.cig}`) ?? null) : null,
    };
  }

  private filterQueue(
    query: QueueQuery,
    scopeKey: string | null,
    privacy?: PrivacyOptions,
  ): QueueTenderItem[] {
    let rows = this.tenders.map((t) => this.attachCase(t, scopeKey));
    if (privacy?.withholdNaturalPersonFlags) rows = rows.filter((r) => !isNaturalPersonFlagged(r));
    if (query.cohort !== "ALL") rows = rows.filter((r) => r.procBucket === query.cohort);
    if (query.preset === "COOCCURRENCE") rows = rows.filter((r) => r.totalTriageSignals >= 2);
    if (query.preset === "C3_C1") {
      rows = rows.filter(
        (r) => r.hasSingleOfferAttr && r.uiRuleIds.includes("C3_SHORT_WINDOW_OPEN_RESTRICTED"),
      );
    }
    if (query.preset === "FALSE_SINGLE_BID") rows = rows.filter((r) => r.hasFalseSingleBidConflict);
    if (query.preset === "C3_STRONG_MOD") {
      rows = rows.filter((r) => r.c3Below30dTier === "STRONG" || r.c3Below30dTier === "MODERATE");
    }
    if (query.ruleId) rows = rows.filter((r) => r.uiRuleIds.includes(query.ruleId!));
    if (query.c3Tier) rows = rows.filter((r) => r.c3Below30dTier === query.c3Tier);
    if (query.c1Badge) rows = rows.filter((r) => r.c1ProvenanceBadge === query.c1Badge);
    if (query.d2Status) rows = rows.filter((r) => r.d2RotationStatus === query.d2Status);
    if (scopeKey !== null && query.reviewStatus !== "ALL") {
      rows = rows.filter((r) => (r.reviewCase?.status ?? "NEW") === query.reviewStatus);
    }
    if (query.q) {
      const ql = query.q.toLowerCase();
      rows = rows.filter(
        (r) =>
          r.cig.toLowerCase().includes(ql) ||
          r.buyerName.toLowerCase().includes(ql) ||
          r.oggettoLotto.toLowerCase().includes(ql),
      );
    }
    return this.sortQueue(rows);
  }

  async healthCheck() {
    return { ok: true, tenderCount: this.tenders.length, artifactCount: 3 };
  }

  async getPrivacySummary() {
    return {
      withheldFlaggedTenders: this.tenders.filter((t) => isNaturalPersonFlagged(t)).length,
      withheldFlaggedPairs: this.pairPatterns.filter((p) => p.supplierIsNaturalPerson && p.isFlagged)
        .length,
    };
  }

  async queryQueue(query: QueueQuery, scopeKey: string | null, privacy?: PrivacyOptions) {
    const filtered = this.filterQueue(query, scopeKey, privacy);
    const start = (query.page - 1) * query.pageSize;
    return { items: filtered.slice(start, start + query.pageSize), total: filtered.length };
  }

  async exportQueueRows(
    query: QueueQuery,
    scopeKey: string | null,
    maxRows: number,
    privacy?: PrivacyOptions,
  ) {
    return this.filterQueue(query, scopeKey, privacy).slice(0, maxRows);
  }

  async getTenderDetail(cig: string, scopeKey: string | null): Promise<TenderDetailPayload | null> {
    const t = this.tenders.find((x) => x.cig === cig);
    if (!t) return null;
    const reviewCase = scopeKey !== null ? (this.cases.get(`${scopeKey}:${cig}`) ?? null) : null;
    const reviewEvents =
      scopeKey !== null
        ? this.events.filter((e) => e.cig === cig && e.scopeKey === scopeKey).reverse()
        : [];
    return {
      tender: this.attachCase(t, scopeKey),
      flagEvents: this.flags.filter(
        (f) => f.cig === cig && f.showInUi && !HIDDEN_RULE_IDS.has(f.ruleId),
      ),
      winners: [],
      variants: [],
      buyerD1Pattern: this.d1Patterns.find((b) => b.buyerKey === t.buyerKey) ?? null,
      d1RegionalBaseRatePct: 2.85,
      buyerSupplierPatterns: this.pairPatterns.filter((p) => p.cigs.includes(cig)),
      reviewCase,
      reviewEvents,
      provenance: {
        licence: ANAC_LICENCE,
        analyticCutoff: ANALYTIC_CUTOFF_LABEL,
        cupTagAsOfDate: CUP_TAG_AS_OF_DATE,
        c2HiddenFromUi: true,
      },
    };
  }

  async queryBuyers(query: BuyersQuery, privacy?: PrivacyOptions): Promise<BuyersResponsePayload> {
    if (query.tab === "d1") {
      const items = query.flaggedOnly
        ? this.d1Patterns.filter((d) => d.isBuyerBunchingFlagged)
        : this.d1Patterns;
      return {
        tab: "d1",
        d1RegionalBaseRatePct: 2.85,
        d1BuyerThresholdPct: 10,
        total: items.length,
        page: query.page,
        pageSize: query.pageSize,
        totalPages: 1,
        d1Items: items,
      };
    }
    const fam = query.tab === "d2" ? "D2" : "D3";
    let items = this.pairPatterns.filter((p) => p.patternFamily === fam);
    if (privacy?.withholdNaturalPersonFlags) {
      items = items.filter((p) => !(p.supplierIsNaturalPerson && p.isFlagged));
    }
    if (query.tab === "d2" && query.flaggedOnly) {
      items = items.filter((p) => p.isFlagged);
    }
    return {
      tab: query.tab,
      d1RegionalBaseRatePct: 2.85,
      d1BuyerThresholdPct: 10,
      total: items.length,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: 1,
      pairItems: items,
    };
  }

  async getLineage(): Promise<LineageResponsePayload> {
    return {
      licence: ANAC_LICENCE,
      analyticCutoff: ANALYTIC_CUTOFF_LABEL,
      cupTagAsOfDate: CUP_TAG_AS_OF_DATE,
      snapshotManifest: { months_loaded: ["2024_01", "2024_12"], silver_counts: { tenders: 76485 } },
      ruleSummary: { D1_threshold_bunching: { near_cap_90_rate_pct: 2.85 } },
      lineageSummary: {
        merge_policy: "replace_by_cig_assumed",
        parent_base_guard: { loaded_base_parent_date: "15-01-2026" },
      },
    };
  }

  async listReviews(query: ReviewsQuery, scopeKey: string | null) {
    if (scopeKey === null) {
      return { cases: [], recentEvents: [], total: 0 };
    }
    let cases = Array.from(this.cases.values()).filter((c) => c.scopeKey === scopeKey);
    if (query.cig) cases = cases.filter((c) => c.cig === query.cig);
    if (query.status !== "ALL") cases = cases.filter((c) => c.status === query.status);
    const recentEvents = this.events
      .filter((e) => e.scopeKey === scopeKey && (!query.cig || e.cig === query.cig))
      .reverse();
    return { cases, recentEvents, total: cases.length };
  }

  async applyReviewTransition(params: {
    input: CreateReviewTransitionInput;
    scopeKey: string;
    actorMode: "PASSCODE" | "SANDBOX";
    actorLabel: string;
  }): Promise<ReviewTransitionResult> {
    const { input, scopeKey, actorMode, actorLabel } = params;
    if (!this.tenders.some((t) => t.cig === input.cig)) {
      throw new TenderNotFoundError(input.cig);
    }
    if (actorMode === "SANDBOX") {
      const count = this.events.filter((e) => e.scopeKey === scopeKey).length;
      if (count >= MAX_SANDBOX_EVENTS_PER_SCOPE) {
        throw new SandboxQuotaError(MAX_SANDBOX_EVENTS_PER_SCOPE);
      }
    }

    const key = `${scopeKey}:${input.cig}`;
    const existing = this.cases.get(key);
    const fromStatus: ReviewStatus = existing?.status ?? "NEW";
    if (!isValidReviewTransition(fromStatus, input.toStatus)) {
      throw new TransitionConflictError(fromStatus, input.toStatus, ALLOWED_TRANSITIONS[fromStatus]);
    }
    if (
      (fromStatus === "DISMISSED_BENIGN" || fromStatus === "ESCALATE_AUDIT") &&
      input.toStatus === "UNDER_REVIEW" &&
      input.notes.trim().length < 5
    ) {
      throw new DomainValidationError("notes required to reopen finalized case", "notes");
    }

    const now = new Date().toISOString();
    const effectiveReason =
      input.reasonCode ??
      (input.toStatus === "UNDER_REVIEW"
        ? fromStatus === "NEW"
          ? "INITIAL_TRIAGE"
          : "REOPENED_FOR_REVIEW"
        : null);
    const reviewCase: ReviewCaseDto = {
      id: existing?.id ?? `case_${this.seq++}`,
      cig: input.cig,
      scopeKey,
      status: input.toStatus,
      reasonCode: effectiveReason,
      benignChecks: input.benignChecks,
      notes: input.notes,
      actorLabel,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.cases.set(key, reviewCase);

    const event: ReviewEventDto = {
      id: `evt_${this.seq++}`,
      reviewCaseId: reviewCase.id,
      cig: input.cig,
      scopeKey,
      fromStatus,
      toStatus: input.toStatus,
      reasonCode: effectiveReason,
      benignChecks: input.benignChecks,
      notes: input.notes,
      actorMode,
      actorLabel,
      createdAt: now,
    };
    this.events.push(event);
    return { reviewCase, event };
  }

  async purgeExpiredSandboxData(nowMs: number = Date.now()) {
    const cutoff = nowMs - SANDBOX_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const beforeEvents = this.events.length;
    this.events = this.events.filter(
      (e) => !(e.scopeKey.startsWith("sandbox_") && Date.parse(e.createdAt) < cutoff),
    );
    const deletedEvents = beforeEvents - this.events.length;

    let deletedCases = 0;
    for (const [k, c] of this.cases.entries()) {
      const hasEvents = this.events.some((e) => e.reviewCaseId === c.id);
      if (c.scopeKey.startsWith("sandbox_") && Date.parse(c.updatedAt) < cutoff && !hasEvents) {
        this.cases.delete(k);
        deletedCases++;
      }
    }
    return { deletedEvents, deletedCases };
  }
}

let repo: InMemoryAppaltiRepository;
const savedPasscode = process.env.REVIEWER_PASSCODE;

beforeEach(() => {
  repo = new InMemoryAppaltiRepository();
  setRepositoryForTests(repo);
  resetPasscodeRateLimiterForTests();
  process.env.REVIEWER_PASSCODE = STRONG_PASSCODE;
});

afterEach(() => {
  setRepositoryForTests(null);
  resetPasscodeRateLimiterForTests();
  if (savedPasscode === undefined) {
    delete process.env.REVIEWER_PASSCODE;
  } else {
    process.env.REVIEWER_PASSCODE = savedPasscode;
  }
});

describe("M4 hardened API route handlers", () => {
  it("hides official reviews from public read-only callers across queue, detail, reviews, and CSV", async () => {
    // Official reviewer records an ESCALATE_AUDIT disposition with notes on B0ACFF0E40
    await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": STRONG_PASSCODE,
        },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "UNDER_REVIEW" }),
      }),
    );
    const escRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": STRONG_PASSCODE,
        },
        body: JSON.stringify({
          cig: "B0ACFF0E40",
          toStatus: "ESCALATE_AUDIT",
          reasonCode: "COOCCURRING_SHORT_WINDOW_SINGLE_OFFER",
          notes: "Confidential RPCT escalation note",
        }),
      }),
    );
    expect(escRes.status).toBe(201);
    const escBody = await escRes.json();
    expect(escBody.reviewCase.actorLabel).toBe("reviewer");

    // Public read-only caller MUST NOT see official reviewCase or notes anywhere!
    const qRes = await queueGet(new Request("http://localhost/api/queue"));
    const qData = await qRes.json();
    expect(qData.scope).toEqual({
      mode: "READ_ONLY",
      scopeType: "none",
      canWrite: false,
      canReadReviews: false,
    });
    expect(qData.items.every((it: QueueTenderItem) => it.reviewCase === null)).toBe(true);

    const dRes = await tenderDetailGet(new Request("http://localhost/api/tenders/B0ACFF0E40"), {
      params: Promise.resolve({ cig: "B0ACFF0E40" }),
    });
    const dData = await dRes.json();
    expect(dData.reviewCase).toBeNull();
    expect(dData.reviewEvents).toEqual([]);
    expect(dData.flagEvents.some((f: FlagEventDto) => f.ruleId === "C2_ALL_BUT_ONE_EXCLUDED")).toBe(
      false,
    );

    const rRes = await reviewsGet(new Request("http://localhost/api/reviews"));
    const rData = await rRes.json();
    expect(rData.cases).toEqual([]);
    expect(rData.recentEvents).toEqual([]);

    const csvRes = await exportCsvGet(new Request("http://localhost/api/export.csv"));
    const csvText = await csvRes.text();
    expect(csvText).not.toContain("ESCALATE_AUDIT");
    expect(csvText).not.toContain("Confidential RPCT escalation note");

    // Read-only caller filtering by reviewStatus gets 401
    const filtRes = await queueGet(new Request("http://localhost/api/queue?reviewStatus=ESCALATE_AUDIT"));
    expect(filtRes.status).toBe(401);

    // Authenticated passcode caller DOES see official disposition in detail & CSV
    const authDetail = await (
      await tenderDetailGet(
        new Request("http://localhost/api/tenders/B0ACFF0E40", {
          headers: { "x-reviewer-passcode": STRONG_PASSCODE },
        }),
        { params: Promise.resolve({ cig: "B0ACFF0E40" }) },
      )
    ).json();
    expect(authDetail.reviewCase.status).toBe("ESCALATE_AUDIT");
    expect(authDetail.reviewEvents).toHaveLength(2);
  });

  it("blocks write-time PII in notes, client actorLabel spoofing, >16KB bodies, and weak passcodes", async () => {
    // 1. Personal CF in notes -> 400
    const piiRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": STRONG_PASSCODE,
        },
        body: JSON.stringify({
          cig: "B0ACFF0E40",
          toStatus: "UNDER_REVIEW",
          notes: "RUP RSSMRA80A01F205X verified",
        }),
      }),
    );
    expect(piiRes.status).toBe(400);

    // 2. Client-chosen actorLabel -> 400
    const actorRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": STRONG_PASSCODE,
        },
        body: JSON.stringify({
          cig: "B0ACFF0E40",
          toStatus: "UNDER_REVIEW",
          actorLabel: "fake-admin",
        }),
      }),
    );
    expect(actorRes.status).toBe(400);

    // 3. Body > 16 KB -> 413 Payload Too Large
    const hugeBody = JSON.stringify({
      cig: "B0ACFF0E40",
      toStatus: "UNDER_REVIEW",
      notes: "x".repeat(17 * 1024),
    });
    const hugeRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": STRONG_PASSCODE,
        },
        body: hugeBody,
      }),
    );
    expect(hugeRes.status).toBe(413);

    // 4. Short REVIEWER_PASSCODE (< 32 chars) refuses passcode mode (503)
    process.env.REVIEWER_PASSCODE = "too-short-passcode";
    const weakRes = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "passcode", passcode: "too-short-passcode" }),
      }),
    );
    expect(weakRes.status).toBe(503);
  });

  it("rate-limits failed passcode logins and enforces iat.HMAC passcode cookie sessions", async () => {
    // 5 failed attempts from same IP -> 6th returns 429 with Retry-After
    for (let i = 0; i < 5; i++) {
      const fail = await authPost(
        new Request("http://localhost/api/auth/session", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "198.51.100.42",
          },
          body: JSON.stringify({ mode: "passcode", passcode: "wrong-passcode-attempt" }),
        }),
      );
      expect(fail.status).toBe(401);
    }
    const limited = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.42",
        },
        body: JSON.stringify({ mode: "passcode", passcode: STRONG_PASSCODE }),
      }),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();

    // Fresh IP succeeds and issues iat.HMAC cookie
    const okLogin = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.10",
        },
        body: JSON.stringify({ mode: "passcode", passcode: STRONG_PASSCODE }),
      }),
    );
    expect(okLogin.status).toBe(200);
    const cookieHdr = okLogin.headers.get("set-cookie") ?? "";
    const m = cookieHdr.match(/appalti_reviewer_auth=([^;]+)/);
    expect(m).not.toBeNull();
    expect(decodeURIComponent(m![1])).toMatch(/^\d+\.[a-f0-9]{64}$/);

    const sessionRes = await authGet(
      new Request("http://localhost/api/auth/session", {
        headers: { cookie: `appalti_reviewer_auth=${m![1]}` },
      }),
    );
    expect((await sessionRes.json()).mode).toBe("PASSCODE");
  });

  it("maps CAS lost-update (updateMany count=0) and Prisma P2002 conflicts to 409", async () => {
    // 1. Compare-and-set returns 0 updated rows -> ConcurrentModificationError -> 409
    const mockTxCas = {
      reviewCase: {
        findUnique: vi.fn().mockResolvedValue({
          id: "rc_existing",
          cig: "B0ACFF0E40",
          scopeKey: "official",
          status: "UNDER_REVIEW",
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      reviewEvent: { create: vi.fn() },
    };
    const mockPrismaCas = {
      triageTender: { findUnique: vi.fn().mockResolvedValue({ cig: "B0ACFF0E40" }) },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockTxCas)),
    } as unknown as PrismaClient;

    setRepositoryForTests(new PrismaAppaltiRepository(mockPrismaCas));
    const casRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": STRONG_PASSCODE,
        },
        body: JSON.stringify({
          cig: "B0ACFF0E40",
          toStatus: "ESCALATE_AUDIT",
          reasonCode: "COOCCURRING_SHORT_WINDOW_SINGLE_OFFER",
        }),
      }),
    );
    expect(casRes.status).toBe(409);
    expect((await casRes.json()).error).toBe("CONCURRENT_MODIFICATION");
    expect(mockTxCas.reviewEvent.create).not.toHaveBeenCalled();

    // 2. Concurrent first insert hits Postgres unique index (Prisma P2002) -> 409
    const p2002Error = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const mockTxP2002 = {
      reviewCase: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(p2002Error),
      },
      reviewEvent: { create: vi.fn() },
    };
    const mockPrismaP2002 = {
      triageTender: { findUnique: vi.fn().mockResolvedValue({ cig: "B0ACFF0E40" }) },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockTxP2002)),
    } as unknown as PrismaClient;

    setRepositoryForTests(new PrismaAppaltiRepository(mockPrismaP2002));
    const p2002Res = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": STRONG_PASSCODE,
        },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "UNDER_REVIEW" }),
      }),
    );
    expect(p2002Res.status).toBe(409);
    expect((await p2002Res.json()).error).toBe("CONCURRENT_MODIFICATION");
    expect(mockTxP2002.reviewEvent.create).not.toHaveBeenCalled();
  });

  it("enforces sandbox event cap (100 -> 429), 7-day purge, and isolated sandbox dismissal + CSV", async () => {
    const sbStart = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sandbox" }),
      }),
    );
    const match = (sbStart.headers.get("set-cookie") ?? "").match(/appalti_sandbox_session=([^;]+)/);
    expect(match).not.toBeNull();
    const sandboxToken = decodeURIComponent(match![1]);
    const sandboxCookie = `appalti_sandbox_session=${match![1]}`;

    // Dismiss B0D35C06FD with enum benignChecks
    await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: sandboxCookie },
        body: JSON.stringify({ cig: "B0D35C06FD", toStatus: "UNDER_REVIEW" }),
      }),
    );
    const dismissRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: sandboxCookie },
        body: JSON.stringify({
          cig: "B0D35C06FD",
          toStatus: "DISMISSED_BENIGN",
          reasonCode: "SOURCE_CONFLICT_FALSE_SINGLE_BID",
          benignChecks: ["C1_SOURCE_CONFLICT_MULTIOFFER_VERIFIED"],
          notes: "Verified false single-bid bug.",
        }),
      }),
    );
    expect(dismissRes.status).toBe(201);

    // Sandbox CSV sees sandbox disposition
    const csvRes = await exportCsvGet(
      new Request("http://localhost/api/export.csv?preset=FALSE_SINGLE_BID", {
        headers: { cookie: sandboxCookie },
      }),
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("x-data-licence")).toBe(ANAC_LICENCE);
    const csvText = await csvRes.text();
    expect(csvText).toContain("DISMISSED_BENIGN");

    // Sandbox cap: fill up to 100 events -> 101st returns 429
    const oldTs = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    while (repo.events.filter((e) => e.scopeKey === sandboxToken).length < MAX_SANDBOX_EVENTS_PER_SCOPE) {
      repo.events.push({
        id: `filler_${repo.events.length}`,
        reviewCaseId: "filler",
        cig: "B0D35C06FD",
        scopeKey: sandboxToken,
        fromStatus: "NEW",
        toStatus: "UNDER_REVIEW",
        reasonCode: "INITIAL_TRIAGE",
        benignChecks: [],
        notes: "",
        actorMode: "SANDBOX",
        actorLabel: "sandbox-analyst",
        createdAt: new Date().toISOString(),
      });
    }
    const cappedRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: sandboxCookie },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "UNDER_REVIEW" }),
      }),
    );
    expect(cappedRes.status).toBe(429);

    // 7-day purge deletes >7d sandbox rows only, never official rows
    repo.events.push({
      id: "old_sb_evt",
      reviewCaseId: "old_sb_case",
      cig: "B0ACFF0E40",
      scopeKey: "sandbox_00000000000000000000000000000000",
      fromStatus: "NEW",
      toStatus: "UNDER_REVIEW",
      reasonCode: "INITIAL_TRIAGE",
      benignChecks: [],
      notes: "",
      actorMode: "SANDBOX",
      actorLabel: "sandbox-analyst",
      createdAt: oldTs,
    });
    repo.cases.set("sandbox_00000000000000000000000000000000:B0ACFF0E40", {
      id: "old_sb_case",
      cig: "B0ACFF0E40",
      scopeKey: "sandbox_00000000000000000000000000000000",
      status: "UNDER_REVIEW",
      reasonCode: "INITIAL_TRIAGE",
      benignChecks: [],
      notes: "",
      actorLabel: "sandbox-analyst",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    const purged = await repo.purgeExpiredSandboxData();
    expect(purged).toEqual({ deletedEvents: 1, deletedCases: 1 });

    // DELETE session returns to READ_ONLY
    const delRes = await authDelete();
    expect((await delRes.json()).mode).toBe("READ_ONLY");
  });

  it("serves buyers (D1/D2/D3), lineage, and health endpoints cleanly", async () => {
    const d1 = await (await buyersGet(new Request("http://localhost/api/buyers?tab=d1"))).json();
    expect(d1.d1RegionalBaseRatePct).toBe(2.85);
    expect(d1.d1Items).toHaveLength(1);

    const d2Consec = await (await buyersGet(new Request("http://localhost/api/buyers?tab=d2"))).json();
    expect(d2Consec.pairItems).toHaveLength(1);

    const d2All = await (
      await buyersGet(new Request("http://localhost/api/buyers?tab=d2&flaggedOnly=false"))
    ).json();
    expect(d2All.pairItems).toHaveLength(2);

    const d3 = await (await buyersGet(new Request("http://localhost/api/buyers?tab=d3"))).json();
    expect(d3.pairItems).toHaveLength(1);

    const lin = await (await lineageGet()).json();
    expect(lin.cupTagAsOfDate).toBe("2026-11-03");

    const health = await (await healthGet()).json();
    expect(health.status).toBe("ok");
  });
});

describe("Pre-deploy hardening: privacy withholding, CDN caching, global sandbox cap, snapshot binding", () => {
  function addNaturalPersonFlaggedTender(): void {
    const base = repo.tenders.find((t) => t.cig === "B0ACFF0E40")!;
    repo.tenders.push({
      ...base,
      cig: "B0NP000001",
      primarySupplierKey: "PERSON_abcdef0123",
      primarySupplierName: "[SOLE TRADER — REDACTED]",
      hasNaturalPersonWinner: true,
      totalTriageSignals: 1,
      reviewCase: null,
    });
    const d3 = repo.pairPatterns.find((p) => p.patternFamily === "D3")!;
    repo.pairPatterns.push({
      ...d3,
      supplierKey: "PERSON_abcdef0123",
      supplierName: "[SOLE TRADER — REDACTED]",
      supplierIsNaturalPerson: true,
      isFlagged: true,
      cigs: ["B0NP000001"],
      flaggedCigs: ["B0NP000001"],
    });
  }

  it("withholds natural-person flagged tenders and pairs from public and sandbox views, with a count", async () => {
    const before = await repo.getPrivacySummary();
    addNaturalPersonFlaggedTender();

    const pub = await (await queueGet(new Request("http://localhost/api/queue"))).json();
    expect(pub.items.some((t: QueueTenderItem) => t.cig === "B0NP000001")).toBe(false);
    expect(pub.items.some((t: QueueTenderItem) => isNaturalPersonFlagged(t))).toBe(false);
    expect(pub.privacy).toEqual({
      naturalPersonFlagsWithheld: true,
      withheldFlaggedTenders: before.withheldFlaggedTenders + 1,
      withheldFlaggedPairs: before.withheldFlaggedPairs + 1,
    });

    const pubCsv = await (await exportCsvGet(new Request("http://localhost/api/export.csv"))).text();
    expect(pubCsv).not.toContain("B0NP000001");
    expect(pubCsv).toContain("https://creativecommons.org/licenses/by-sa/4.0/");
    expect(pubCsv).toContain("https://dati.anticorruzione.it/opendata");

    const pubDetail = await tenderDetailGet(new Request("http://localhost/api/tenders/B0NP000001"), {
      params: Promise.resolve({ cig: "B0NP000001" }),
    });
    expect(pubDetail.status).toBe(403);
    expect((await pubDetail.json()).error).toBe("PRIVACY_WITHHELD");

    const pubD3 = await (await buyersGet(new Request("http://localhost/api/buyers?tab=d3"))).json();
    expect(pubD3.pairItems.some((p: BuyerSupplierPatternDto) => p.supplierIsNaturalPerson)).toBe(false);

    // Sandbox sessions are open to anyone, so they are treated like the public view
    const sb = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sandbox" }),
      }),
    );
    const sbCookie = (sb.headers.get("set-cookie") ?? "").match(/appalti_sandbox_session=[^;]+/)![0];
    const sbQueue = await (
      await queueGet(new Request("http://localhost/api/queue", { headers: { cookie: sbCookie } }))
    ).json();
    expect(sbQueue.items.some((t: QueueTenderItem) => t.cig === "B0NP000001")).toBe(false);

    // Official reviewers see everything
    const official = await (
      await queueGet(
        new Request("http://localhost/api/queue", { headers: { "x-reviewer-passcode": STRONG_PASSCODE } }),
      )
    ).json();
    expect(official.items.some((t: QueueTenderItem) => t.cig === "B0NP000001")).toBe(true);
    expect(official.privacy.naturalPersonFlagsWithheld).toBe(false);
    const officialDetail = await tenderDetailGet(
      new Request("http://localhost/api/tenders/B0NP000001", {
        headers: { "x-reviewer-passcode": STRONG_PASSCODE },
      }),
      { params: Promise.resolve({ cig: "B0NP000001" }) },
    );
    expect(officialDetail.status).toBe(200);

    const lin = await (await lineageGet()).json();
    expect(lin.privacy.withheldFlaggedTenders).toBe(before.withheldFlaggedTenders + 1);
  });

  it("lets the CDN cache anonymous reads but never session responses", async () => {
    const pub = await queueGet(new Request("http://localhost/api/queue"));
    expect(pub.headers.get("cache-control")).toBe("public, s-maxage=3600, stale-while-revalidate=86400");
    expect(pub.headers.get("vary")).toContain("Cookie");

    const pubDetail = await tenderDetailGet(new Request("http://localhost/api/tenders/B0ACFF0E40"), {
      params: Promise.resolve({ cig: "B0ACFF0E40" }),
    });
    expect(pubDetail.headers.get("cache-control")).toContain("s-maxage=3600");

    const pubBuyers = await buyersGet(new Request("http://localhost/api/buyers?tab=d1"));
    expect(pubBuyers.headers.get("cache-control")).toContain("public");

    const sb = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sandbox" }),
      }),
    );
    const sbCookie = (sb.headers.get("set-cookie") ?? "").match(/appalti_sandbox_session=[^;]+/)![0];
    for (const res of [
      await queueGet(new Request("http://localhost/api/queue?view=session", { headers: { cookie: sbCookie } })),
      await tenderDetailGet(
        new Request("http://localhost/api/tenders/B0ACFF0E40?view=session", { headers: { cookie: sbCookie } }),
        { params: Promise.resolve({ cig: "B0ACFF0E40" }) },
      ),
      await buyersGet(new Request("http://localhost/api/buyers?tab=d1&view=session", { headers: { cookie: sbCookie } })),
      await reviewsGet(new Request("http://localhost/api/reviews", { headers: { cookie: sbCookie } })),
      await exportCsvGet(new Request("http://localhost/api/export.csv", { headers: { cookie: sbCookie } })),
    ]) {
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }

    expect((await lineageGet()).headers.get("cache-control")).toContain("public");
    expect((await healthGet()).headers.get("cache-control")).toBe("no-store");
  });

  it("caps total sandbox rows globally (429) after an opportunistic purge", async () => {
    const sb = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sandbox" }),
      }),
    );
    const sbCookie = (sb.headers.get("set-cookie") ?? "").match(/appalti_sandbox_session=[^;]+/)![0];

    const tx = {
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ locked: 1 }]),
      reviewEvent: {
        count: vi.fn(async ({ where }: { where: { scopeKey: unknown } }) =>
          typeof where.scopeKey === "string" ? 3 : MAX_SANDBOX_EVENTS_GLOBAL,
        ),
        create: vi.fn(),
      },
      reviewCase: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    };
    const prismaMock = {
      triageTender: { findUnique: vi.fn().mockResolvedValue({ cig: "B0ACFF0E40" }) },
      metadataArtifact: { findUnique: vi.fn().mockResolvedValue(null) },
      reviewEvent: {
        count: vi.fn().mockResolvedValue(MAX_SANDBOX_EVENTS_GLOBAL),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      reviewCase: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      $transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;
    setRepositoryForTests(new PrismaAppaltiRepository(prismaMock));

    const res = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: sbCookie },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "UNDER_REVIEW" }),
      }),
    );
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("SANDBOX_GLOBAL_QUOTA_EXCEEDED");
    expect(
      (prismaMock as unknown as { reviewEvent: { deleteMany: ReturnType<typeof vi.fn> } }).reviewEvent
        .deleteMany,
    ).toHaveBeenCalledTimes(1);
    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining("pg_advisory_xact_lock"));
    expect(tx.reviewEvent.create).not.toHaveBeenCalled();
  });

  it("binds each review case and audit event to the seeded snapshot and rule version", async () => {
    const binding = { snapshot_id: "lombardia-2024_01..2024_12@2026-11-27T00:00:00Z", rule_version: "rules-v1.3@x" };
    const tx = {
      reviewCase: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...data,
          id: "rc_1",
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      },
      reviewEvent: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...data,
          id: "ev_1",
          createdAt: new Date(),
        })),
      },
    };
    const prismaMock = {
      triageTender: { findUnique: vi.fn().mockResolvedValue({ cig: "B0ACFF0E40" }) },
      metadataArtifact: { findUnique: vi.fn().mockResolvedValue({ payloadJson: binding }) },
      $transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;
    setRepositoryForTests(new PrismaAppaltiRepository(prismaMock));

    const res = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json", "x-reviewer-passcode": STRONG_PASSCODE },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "UNDER_REVIEW" }),
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.event.snapshotId).toBe(binding.snapshot_id);
    expect(body.event.ruleVersion).toBe(binding.rule_version);
    expect(tx.reviewCase.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ snapshotId: binding.snapshot_id }) }),
    );
  });

  it("asks crawlers not to index the workbench", () => {
    expect(robots().rules).toEqual([{ userAgent: "*", disallow: "/" }]);
    expect(ANAC_ATTRIBUTION.licenceUrl).toBe("https://creativecommons.org/licenses/by-sa/4.0/");
    expect(ANAC_ATTRIBUTION.modifications.length).toBeGreaterThanOrEqual(3);
  });
});
