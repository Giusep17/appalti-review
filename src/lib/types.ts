import type { PrivacyOptions, PrivacySummaryDto } from "./privacy";
import type { AuthMode, ScopeType } from "./auth";
import type { D2RotationStatus } from "./constants";
import type {
  BenignCheckId,
  BuyersQuery,
  CreateReviewTransitionInput,
  QueueQuery,
  ReviewStatus,
  ReviewsQuery,
} from "./review-workflow";

export interface ReviewCaseDto {
  id: string;
  cig: string;
  scopeKey: string;
  status: ReviewStatus;
  reasonCode: string | null;
  benignChecks: BenignCheckId[];
  notes: string;
  actorLabel: string;
  /** Snapshot / rule version of the latest disposition (absent on legacy rows in mocks) */
  snapshotId?: string;
  ruleVersion?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewEventDto {
  id: string;
  reviewCaseId: string;
  cig: string;
  scopeKey: string;
  fromStatus: ReviewStatus | null;
  toStatus: ReviewStatus;
  reasonCode: string | null;
  benignChecks: BenignCheckId[];
  notes: string;
  actorMode: string;
  actorLabel: string;
  /** Data snapshot and rule version this audit event judged */
  snapshotId?: string;
  ruleVersion?: string;
  createdAt: string;
}

export interface QueueTenderItem {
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
  dataPubblicazione: string | null;
  dataScadenzaOfferta: string | null;
  windowDays: number | null;
  dataAggiudicazioneDefinitiva: string | null;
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
  d2RotationStatus: D2RotationStatus;
  hasRepeatSupplierAttr: boolean;
  c3Below30dTier: string;
  variantCount: number;
  cigFlagCount: number;
  pairBuyerFlagCount: number;
  secondaryFlagCount: number;
  c1CooccurrenceCount: number;
  totalTriageSignals: number;
  uiRuleIds: string[];
  reviewCase: ReviewCaseDto | null;
}

export interface FlagEventDto {
  cig: string;
  ruleId: string;
  ruleScope: string;
  uiRole: string;
  showInUi: boolean;
  statutoryRef: string;
  evidence: Record<string, unknown>;
  benignExplanation: string;
}

export interface TenderWinnerDto {
  id: number;
  cig: string;
  idAggiudicazione: string;
  supplierKey: string;
  supplierCfClass: string;
  isNaturalPerson: boolean;
  supplierName: string;
  ruolo: string;
  tipoSoggetto: string;
}

export interface TenderVariantDto {
  id: number;
  cig: string;
  idAggiudicazione: string;
  variantKey: string;
  codMotivoVariante: string;
  motivoVariante: string;
  dataApprovazioneVariante: string | null;
  dataAttoAggiuntivo: string | null;
}

export interface BuyerD1PatternDto {
  buyerKey: string;
  buyerName: string;
  standaloneAwards: number;
  nearCap90Count: number;
  nearCap95Count: number;
  overCapCount: number;
  totalStandaloneValue: number;
  nearCapValue: number;
  nearCapShare: number;
  ratioVsRegionalBase: number | null;
  isBuyerBunchingFlagged: boolean;
}

export interface BuyerSupplierPatternDto {
  patternFamily: string;
  patternType: string;
  buyerKey: string;
  buyerName: string;
  supplierKey: string;
  supplierName: string;
  supplierIsNaturalPerson: boolean;
  detailBucket: string;
  cigCount: number;
  metricCount: number;
  consecutiveCigCount: number | null;
  isFlagged: boolean;
  totalValue: number;
  spendShare: number | null;
  cigs: string[];
  flaggedCigs: string[];
}

export interface ScopeSummaryDto {
  mode: AuthMode;
  scopeType: ScopeType;
  canWrite: boolean;
  canReadReviews: boolean;
}

export interface QueueResponsePayload {
  items: QueueTenderItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  scope: ScopeSummaryDto;
  provenance: {
    licence: string;
    analyticCutoff: string;
    cupTagAsOfDate: string;
    c2HiddenFromUi: true;
  };
  privacy: PrivacySummaryDto;
}

export interface TenderDetailPayload {
  tender: QueueTenderItem;
  flagEvents: FlagEventDto[];
  winners: TenderWinnerDto[];
  variants: TenderVariantDto[];
  buyerD1Pattern: BuyerD1PatternDto | null;
  d1RegionalBaseRatePct: number;
  buyerSupplierPatterns: BuyerSupplierPatternDto[];
  reviewCase: ReviewCaseDto | null;
  reviewEvents: ReviewEventDto[];
  provenance: {
    licence: string;
    analyticCutoff: string;
    cupTagAsOfDate: string;
    c2HiddenFromUi: true;
  };
}

export interface BuyersResponsePayload {
  tab: "d1" | "d2" | "d3";
  d1RegionalBaseRatePct: number;
  d1BuyerThresholdPct: number;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  d1Items?: BuyerD1PatternDto[];
  pairItems?: BuyerSupplierPatternDto[];
  privacy?: PrivacySummaryDto;
}

export interface LineageResponsePayload {
  licence: string;
  analyticCutoff: string;
  cupTagAsOfDate: string;
  snapshotManifest: Record<string, unknown> | null;
  ruleSummary: Record<string, unknown> | null;
  lineageSummary: Record<string, unknown> | null;
  snapshotBinding?: { snapshot_id: string; rule_version: string } | null;
  privacy?: PrivacySummaryDto;
}

export interface ReviewTransitionResult {
  reviewCase: ReviewCaseDto;
  event: ReviewEventDto;
}

export interface AppaltiRepository {
  healthCheck(): Promise<{ ok: boolean; tenderCount: number; artifactCount: number }>;
  queryQueue(
    query: QueueQuery,
    scopeKey: string | null,
    privacy?: PrivacyOptions,
  ): Promise<{ items: QueueTenderItem[]; total: number }>;
  getTenderDetail(cig: string, scopeKey: string | null): Promise<TenderDetailPayload | null>;
  queryBuyers(query: BuyersQuery, privacy?: PrivacyOptions): Promise<BuyersResponsePayload>;
  /** Counts of rows withheld from non-reviewer views (static per snapshot). */
  getPrivacySummary(): Promise<{ withheldFlaggedTenders: number; withheldFlaggedPairs: number }>;
  getLineage(): Promise<LineageResponsePayload>;
  listReviews(
    query: ReviewsQuery,
    scopeKey: string | null,
  ): Promise<{ cases: ReviewCaseDto[]; recentEvents: ReviewEventDto[]; total: number }>;
  applyReviewTransition(params: {
    input: CreateReviewTransitionInput;
    scopeKey: string;
    actorMode: "PASSCODE" | "SANDBOX";
    actorLabel: string;
  }): Promise<ReviewTransitionResult>;
  purgeExpiredSandboxData(nowMs?: number): Promise<{ deletedEvents: number; deletedCases: number }>;
  exportQueueRows(
    query: QueueQuery,
    scopeKey: string | null,
    maxRows: number,
    privacy?: PrivacyOptions,
  ): Promise<QueueTenderItem[]>;
}
