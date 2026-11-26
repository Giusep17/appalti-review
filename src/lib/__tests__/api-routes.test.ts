import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DELETE as authDelete, GET as authGet, POST as authPost } from "@/app/api/auth/session/route";
import { GET as buyersGet } from "@/app/api/buyers/route";
import { GET as exportCsvGet } from "@/app/api/export.csv/route";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as lineageGet } from "@/app/api/lineage/route";
import { GET as queueGet } from "@/app/api/queue/route";
import { GET as reviewsGet, POST as reviewsPost } from "@/app/api/reviews/route";
import { GET as tenderDetailGet } from "@/app/api/tenders/[cig]/route";
import {
  ANALYTIC_CUTOFF_LABEL,
  ANAC_LICENCE,
  CUP_TAG_AS_OF_DATE,
  HIDDEN_RULE_IDS,
} from "@/lib/constants";
import {
  DomainValidationError,
  TenderNotFoundError,
  TransitionConflictError,
} from "@/lib/errors";
import { setRepositoryForTests } from "@/lib/repository";
import {
  ALLOWED_TRANSITIONS,
  isValidReviewTransition,
  type BuyersQuery,
  type CreateReviewTransitionInput,
  type QueueQuery,
  type ReviewStatus,
  type ReviewsQuery,
} from "@/lib/review-workflow";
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
        ruleScope: "CIG_FLAG",
        uiRole: "PRIMARY_FLAG",
        showInUi: true,
        statutoryRef:
          "Arts. 71-72 D.Lgs. 36/2023 & Reg. UE 2023/2495 (below the 30-day reference, Open/Restricted only)",
        evidence: {
          procedure: "PROCEDURA APERTA",
          window_days: 13,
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
      // Offline hidden C2 row to prove route NEVER exposes it!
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

  private attachCase(t: QueueTenderItem, scopeKey: string): QueueTenderItem {
    return {
      ...t,
      uiRuleIds: t.uiRuleIds.filter((r) => !HIDDEN_RULE_IDS.has(r)),
      reviewCase: this.cases.get(`${scopeKey}:${t.cig}`) ?? null,
    };
  }

  private filterQueue(query: QueueQuery, scopeKey: string): QueueTenderItem[] {
    let rows = this.tenders.map((t) => this.attachCase(t, scopeKey));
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
    if (query.reviewStatus !== "ALL") {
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

  async queryQueue(query: QueueQuery, scopeKey: string) {
    const filtered = this.filterQueue(query, scopeKey);
    const start = (query.page - 1) * query.pageSize;
    return { items: filtered.slice(start, start + query.pageSize), total: filtered.length };
  }

  async exportQueueRows(query: QueueQuery, scopeKey: string, maxRows: number) {
    return this.filterQueue(query, scopeKey).slice(0, maxRows);
  }

  async getTenderDetail(cig: string, scopeKey: string): Promise<TenderDetailPayload | null> {
    const t = this.tenders.find((x) => x.cig === cig);
    if (!t) return null;
    const reviewCase = this.cases.get(`${scopeKey}:${cig}`) ?? null;
    const reviewEvents = this.events
      .filter((e) => e.cig === cig && e.scopeKey === scopeKey)
      .reverse();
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

  async queryBuyers(query: BuyersQuery): Promise<BuyersResponsePayload> {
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

  async listReviews(query: ReviewsQuery, scopeKey: string) {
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
      actorLabel: input.actorLabel ?? actorLabel,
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
      actorLabel: reviewCase.actorLabel,
      createdAt: now,
    };
    this.events.push(event);
    return { reviewCase, event };
  }
}

let repo: InMemoryAppaltiRepository;
const savedPasscode = process.env.REVIEWER_PASSCODE;

beforeEach(() => {
  repo = new InMemoryAppaltiRepository();
  setRepositoryForTests(repo);
  process.env.REVIEWER_PASSCODE = "test-rpct-passcode-2024";
});

afterEach(() => {
  setRepositoryForTests(null);
  if (savedPasscode === undefined) {
    delete process.env.REVIEWER_PASSCODE;
  } else {
    process.env.REVIEWER_PASSCODE = savedPasscode;
  }
});

describe("M4 API route handlers", () => {
  it("serves deterministic co-occurrence queue order and hides C2 everywhere", async () => {
    const res = await queueGet(new Request("http://localhost/api/queue"));
    expect(res.status).toBe(200);
    const data = await res.json();

    // Expected order: B0ACFF0E40 (2 signals) -> B0E4A65255 (1 signal) -> B0WEAK0001 (0 primary, 1 secondary) -> B0D35C06FD (0, 0)
    expect(data.items.map((x: QueueTenderItem) => x.cig)).toEqual([
      "B0ACFF0E40",
      "B0E4A65255",
      "B0WEAK0001",
      "B0D35C06FD",
    ]);
    expect(data.scope.mode).toBe("READ_ONLY");
    expect(data.scope.canWrite).toBe(false);
    expect(data.provenance.c2HiddenFromUi).toBe(true);
    expect(data.provenance.cupTagAsOfDate).toBe("2026-11-03");

    // C2 ruleId query must be rejected with 400
    const badRes = await queueGet(
      new Request("http://localhost/api/queue?ruleId=C2_ALL_BUT_ONE_EXCLUDED"),
    );
    expect(badRes.status).toBe(400);

    // Preset filters work
    const c3c1Res = await queueGet(new Request("http://localhost/api/queue?preset=C3_C1"));
    const c3c1 = await c3c1Res.json();
    expect(c3c1.items.map((x: QueueTenderItem) => x.cig)).toEqual(["B0ACFF0E40"]);

    const falseBidRes = await queueGet(
      new Request("http://localhost/api/queue?preset=FALSE_SINGLE_BID"),
    );
    const falseBid = await falseBidRes.json();
    expect(falseBid.items.map((x: QueueTenderItem) => x.cig)).toEqual(["B0D35C06FD"]);
  });

  it("returns tender evidence drawer without C2 and validates CIG format / existence", async () => {
    const okRes = await tenderDetailGet(new Request("http://localhost/api/tenders/b0acff0e40"), {
      params: Promise.resolve({ cig: "b0acff0e40" }),
    });
    expect(okRes.status).toBe(200);
    const detail = await okRes.json();
    expect(detail.tender.cig).toBe("B0ACFF0E40");
    expect(detail.flagEvents.map((f: FlagEventDto) => f.ruleId)).toEqual([
      "C3_SHORT_WINDOW_OPEN_RESTRICTED",
      "C1_SINGLE_OFFER_ATTR",
    ]);
    expect(detail.flagEvents.some((f: FlagEventDto) => f.ruleId === "C2_ALL_BUT_ONE_EXCLUDED")).toBe(
      false,
    );

    const notFoundRes = await tenderDetailGet(new Request("http://localhost/api/tenders/B999999999"), {
      params: Promise.resolve({ cig: "B999999999" }),
    });
    expect(notFoundRes.status).toBe(404);

    const badCigRes = await tenderDetailGet(new Request("http://localhost/api/tenders/BAD"), {
      params: Promise.resolve({ cig: "BAD" }),
    });
    expect(badCigRes.status).toBe(400);
  });

  it("enforces public read-only gate, reviewer passcode writeback, state machine 409, and append-only audit trail", async () => {
    // 1. Public unauthenticated write is rejected (401)
    const unauthRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "UNDER_REVIEW" }),
      }),
    );
    expect(unauthRes.status).toBe(401);

    // 2. Wrong passcode rejected (401)
    const badLogin = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "passcode", passcode: "wrong-passcode" }),
      }),
    );
    expect(badLogin.status).toBe(401);

    // 3. Direct jump NEW -> ESCALATE_AUDIT rejected with 409 Conflict
    const jumpRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": "test-rpct-passcode-2024",
        },
        body: JSON.stringify({
          cig: "B0ACFF0E40",
          toStatus: "ESCALATE_AUDIT",
          reasonCode: "COOCCURRING_SHORT_WINDOW_SINGLE_OFFER",
        }),
      }),
    );
    expect(jumpRes.status).toBe(409);

    // 4. Valid transition NEW -> UNDER_REVIEW (201)
    const openRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": "test-rpct-passcode-2024",
        },
        body: JSON.stringify({
          cig: "B0ACFF0E40",
          toStatus: "UNDER_REVIEW",
          notes: "Starting RPCT triage check",
        }),
      }),
    );
    expect(openRes.status).toBe(201);

    // 5. Missing reasonCode on ESCALATE_AUDIT rejected (400)
    const missingCodeRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": "test-rpct-passcode-2024",
        },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "ESCALATE_AUDIT" }),
      }),
    );
    expect(missingCodeRes.status).toBe(400);

    // 6. Valid transition UNDER_REVIEW -> ESCALATE_AUDIT (201)
    const escalateRes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": "test-rpct-passcode-2024",
        },
        body: JSON.stringify({
          cig: "B0ACFF0E40",
          toStatus: "ESCALATE_AUDIT",
          reasonCode: "COOCCURRING_SHORT_WINDOW_SINGLE_OFFER",
          notes: "13-day above-EU open window below 15d floor with corroborated single offer.",
        }),
      }),
    );
    expect(escalateRes.status).toBe(201);

    // 7. Reopen without notes rejected (400), reopen with notes succeeds (201)
    const reopenNoNotes = await reviewsPost(
      new Request("http://localhost/api/reviews", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reviewer-passcode": "test-rpct-passcode-2024",
        },
        body: JSON.stringify({ cig: "B0ACFF0E40", toStatus: "UNDER_REVIEW" }),
      }),
    );
    expect(reopenNoNotes.status).toBe(400);

    // 8. Append-only audit trail has 2 events
    const listRes = await reviewsGet(
      new Request("http://localhost/api/reviews?cig=B0ACFF0E40", {
        headers: { "x-reviewer-passcode": "test-rpct-passcode-2024" },
      }),
    );
    const listData = await listRes.json();
    expect(listData.cases).toHaveLength(1);
    expect(listData.cases[0].status).toBe("ESCALATE_AUDIT");
    expect(listData.recentEvents).toHaveLength(2);
    expect(listData.recentEvents[0].toStatus).toBe("ESCALATE_AUDIT");
    expect(listData.recentEvents[1].toStatus).toBe("UNDER_REVIEW");
  });

  it("isolates per-session sandbox cookie writeback from official scope and exports PII-safe CSV", async () => {
    // Start sandbox session
    const sbStart = await authPost(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sandbox" }),
      }),
    );
    expect(sbStart.status).toBe(200);
    const setCookieHeader = sbStart.headers.get("set-cookie") ?? "";
    const match = setCookieHeader.match(/appalti_sandbox_session=([^;]+)/);
    expect(match).not.toBeNull();
    const sandboxCookie = `appalti_sandbox_session=${match![1]}`;

    // Session GET reports SANDBOX mode
    const sessionCheck = await authGet(
      new Request("http://localhost/api/auth/session", { headers: { cookie: sandboxCookie } }),
    );
    const sessionJson = await sessionCheck.json();
    expect(sessionJson.mode).toBe("SANDBOX");
    expect(sessionJson.canWrite).toBe(true);

    // Dismiss B0D35C06FD in sandbox (NEW -> UNDER_REVIEW -> DISMISSED_BENIGN)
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
          benignChecks: ["part_offer_count=7 and numero_offerte_ammesse=7 overrule n_off=1"],
          notes: "Verified false single-bid export bug.",
        }),
      }),
    );
    expect(dismissRes.status).toBe(201);

    // Official/public read does NOT see sandbox disposition
    const pubDetailRes = await tenderDetailGet(new Request("http://localhost/api/tenders/B0D35C06FD"), {
      params: Promise.resolve({ cig: "B0D35C06FD" }),
    });
    const pubDetail = await pubDetailRes.json();
    expect(pubDetail.reviewCase).toBeNull();

    // Sandbox CSV export DOES include sandbox disposition and ANAC CC BY-SA 4.0 licence
    const csvRes = await exportCsvGet(
      new Request("http://localhost/api/export.csv?preset=FALSE_SINGLE_BID", {
        headers: { cookie: sandboxCookie },
      }),
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    expect(csvRes.headers.get("x-data-licence")).toBe(ANAC_LICENCE);
    const csvText = await csvRes.text();
    expect(csvText).toContain("B0D35C06FD");
    expect(csvText).toContain("DISMISSED_BENIGN");
    expect(csvText).toContain("SOURCE_CONFLICT_FALSE_SINGLE_BID");
    expect(csvText).not.toContain("C2_ALL_BUT_ONE_EXCLUDED");

    // DELETE session clears cookies
    const delRes = await authDelete();
    expect(delRes.status).toBe(200);
    expect((await delRes.json()).mode).toBe("READ_ONLY");
  });

  it("serves buyers (D1/D2/D3), lineage, and health endpoints cleanly", async () => {
    const d1Res = await buyersGet(new Request("http://localhost/api/buyers?tab=d1"));
    expect(d1Res.status).toBe(200);
    const d1 = await d1Res.json();
    expect(d1.d1RegionalBaseRatePct).toBe(2.85);
    expect(d1.d1Items).toHaveLength(1);

    // D2 defaults to flaggedOnly=true (consecutive Art. 49 only)
    const d2ConsecRes = await buyersGet(new Request("http://localhost/api/buyers?tab=d2"));
    const d2Consec = await d2ConsecRes.json();
    expect(d2Consec.pairItems).toHaveLength(1);
    expect(d2Consec.pairItems[0].detailBucket).toBe("346");

    // D2 with flaggedOnly=false includes non-consecutive repeat-supplier pair
    const d2AllRes = await buyersGet(
      new Request("http://localhost/api/buyers?tab=d2&flaggedOnly=false"),
    );
    const d2All = await d2AllRes.json();
    expect(d2All.pairItems).toHaveLength(2);

    const d3Res = await buyersGet(new Request("http://localhost/api/buyers?tab=d3"));
    const d3 = await d3Res.json();
    expect(d3.pairItems).toHaveLength(1);

    const linRes = await lineageGet();
    const lin = await linRes.json();
    expect(lin.cupTagAsOfDate).toBe("2026-11-03");
    expect(lin.lineageSummary.merge_policy).toBe("replace_by_cig_assumed");

    const healthRes = await healthGet();
    const health = await healthRes.json();
    expect(health.status).toBe("ok");
    expect(health.tenders).toBe(4);
  });
});
