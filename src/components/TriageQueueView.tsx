"use client";

import { useEffect, useState } from "react";
import {
  C1_BADGE_DISPLAY,
  C3_TIER_DISPLAY,
  COHORT_LABELS,
  D2_STATUS_DISPLAY,
  formatEur,
  formatInt,
  REVIEW_STATUS_DISPLAY,
  RULE_DISPLAY,
  toneClasses,
} from "@/lib/format";
import type { QueueResponsePayload, QueueTenderItem } from "@/lib/types";
import type { ClientSessionState } from "./SessionControls";

export interface QueueFilterState {
  cohort: "ALL" | "DIRECT_STANDALONE" | "DIRECT_OTHER" | "COMPETITIVE";
  preset:
    | "ALL"
    | "COOCCURRENCE"
    | "C3_C1"
    | "C3_STRONG_MOD"
    | "FALSE_SINGLE_BID"
    | "D1_BUYER"
    | "D2_CONSECUTIVE"
    | "D3_CONCENTRATION"
    | "E1_VARIANTS";
  c3Tier: "" | "STRONG" | "MODERATE" | "WEAK";
  c1Badge:
    | ""
    | "CORROBORATED"
    | "SINGLE_SOURCE"
    | "SOURCE_CONFLICT"
    | "SOURCE_CONFLICT_FALSE_SINGLE_BID"
    | "ZERO_ADMITTED_ANOMALY";
  d2Status:
    | ""
    | "CONSECUTIVE_FLAGGED"
    | "SAME_SUPPLIER_LE7D"
    | "SAME_SUPPLIER_8_30D"
    | "ROTATED_DIFFERENT_SUPPLIER"
    | "NOT_EVALUABLE"
    | "EXEMPT_LT_5K";
  reviewStatus:
    | "ALL"
    | "NEW"
    | "UNDER_REVIEW"
    | "DISMISSED_BENIGN"
    | "REQUEST_DOCS"
    | "ESCALATE_AUDIT";
  buyerKey: string;
  q: string;
  pnrrOnly: boolean;
  page: number;
}

export const DEFAULT_QUEUE_FILTERS: QueueFilterState = {
  cohort: "ALL",
  preset: "ALL",
  c3Tier: "",
  c1Badge: "",
  d2Status: "",
  reviewStatus: "ALL",
  buyerKey: "",
  q: "",
  pnrrOnly: false,
  page: 1,
};

const PRESET_BUTTONS: Array<{
  id: QueueFilterState["preset"];
  label: string;
  hint: string;
}> = [
  { id: "ALL", label: "All Ranked", hint: "Deterministic co-occurrence order across all 76,485 tenders" },
  {
    id: "COOCCURRENCE",
    label: "Co-Occurrence (>=2)",
    hint: "Signals from >= 2 distinct indicator families (D2 + D3 on one pair count once)",
  },
  { id: "C3_C1", label: "C3 + C1", hint: "Short Open/Restricted window + single offer (e.g. B0ACFF0E40)" },
  { id: "C3_STRONG_MOD", label: "C3 Strong / Mod", hint: "Procedure windows <15d or 15–24d below 30-day reference" },
  {
    id: "FALSE_SINGLE_BID",
    label: "False Single-Bid Overruled",
    hint: "n_off=1 overruled by >=2 offers (e.g. B0D35C06FD dismissal workflow)",
  },
  { id: "D1_BUYER", label: "D1 Buyer Bunching", hint: "Near-cap awards from buyers materially above 2.85% base rate" },
  {
    id: "D2_CONSECUTIVE",
    label: "D2 Split / Rotation",
    hint: "D2-SPLIT: concurrent awards (≤ 7d) summing to the Art. 50 cap · D2-ROTATION: same contractor re-awarded > 30d later",
  },
  { id: "D3_CONCENTRATION", label: "D3 Concentration", hint: "Direct-award spend share >= 50% on one supplier" },
  { id: "E1_VARIANTS", label: "E1 Multi-Variant", hint: "Contracts with >= 2 post-award variants (secondary execution cue)" },
];

interface TriageQueueViewProps {
  filters: QueueFilterState;
  onFiltersChange: (next: QueueFilterState) => void;
  session: ClientSessionState;
  refreshNonce: number;
  onSelectCig: (cig: string) => void;
}

function buildQueryParams(filters: QueueFilterState, canReadReviews: boolean): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.cohort !== "ALL") params.set("cohort", filters.cohort);
  if (filters.preset !== "ALL") params.set("preset", filters.preset);
  if (filters.c3Tier) params.set("c3Tier", filters.c3Tier);
  if (filters.c1Badge) params.set("c1Badge", filters.c1Badge);
  if (filters.d2Status) params.set("d2Status", filters.d2Status);
  if (canReadReviews && filters.reviewStatus !== "ALL") {
    params.set("reviewStatus", filters.reviewStatus);
  }
  if (filters.buyerKey.trim()) params.set("buyerKey", filters.buyerKey.trim());
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.pnrrOnly) params.set("pnrrOnly", "true");
  params.set("page", String(filters.page));
  params.set("pageSize", "25");
  // Session responses carry review overlays: request a distinct, never-CDN-cached URL
  if (canReadReviews) params.set("view", "session");
  return params;
}

export function TriageQueueView({
  filters,
  onFiltersChange,
  session,
  refreshNonce,
  onSelectCig,
}: TriageQueueViewProps) {
  const [data, setData] = useState<QueueResponsePayload | null>(null);
  const [loadedKey, setLoadedKey] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [searchDraft, setSearchDraft] = useState(filters.q);

  const queryString = buildQueryParams(filters, session.canReadReviews).toString();
  const requestKey = `${queryString}|${session.mode}|${refreshNonce}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    fetch(`/api/queue?${queryString}`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => ({ ok: res.ok, json: await res.json() }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(json.message ?? "Failed to load triage queue");
        } else {
          setError(null);
          setData(json as QueueResponsePayload);
        }
        setLoadedKey(requestKey);
      })
      .catch((err) => {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setError("Network error while loading triage queue");
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [queryString, requestKey]);

  const exportUrl = `/api/export.csv?${buildQueryParams(
    { ...filters, page: 1 },
    session.canReadReviews,
  ).toString()}`;

  function updateFilter<K extends keyof QueueFilterState>(key: K, value: QueueFilterState[K]) {
    onFiltersChange({ ...filters, [key]: value, page: key === "page" ? (value as number) : 1 });
  }

  return (
    <div className="space-y-4">
      {/* Preset Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Deterministic Co-Occurrence Triage Queue
            </h2>
            <p className="text-xs text-slate-500">
              Ordered strictly by <span className="font-mono text-slate-700">total_triage_signals DESC</span> →{" "}
              <span className="font-mono text-slate-700">secondary_flag_count DESC</span> →{" "}
              <span className="font-mono text-slate-700">effective_value DESC</span>. C1 is shown as a
              base-rate attribute (48.7% competitive rate); C2 is offline-only and hidden.
            </p>
          </div>
          <a
            href={exportUrl}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            title="Downloads up to 5,000 filtered rows (PII-checked, CC BY-SA 4.0 attribution; omits official reviews in read-only mode)."
          >
            Export PII-Safe CSV
          </a>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {PRESET_BUTTONS.map((p) => {
            const active = filters.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                title={p.hint}
                onClick={() => updateFilter("preset", p.id)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        {/* Filter Controls */}
        <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-6">
          <form
            className="sm:col-span-2"
            onSubmit={(e) => {
              e.preventDefault();
              updateFilter("q", searchDraft);
            }}
          >
            <div className="flex gap-1.5">
              <input
                type="search"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                placeholder="Search CIG (e.g. B0ACFF0E40), buyer, supplier, object…"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-md border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-200"
              >
                Search
              </button>
            </div>
          </form>

          <select
            aria-label="Procedure cohort"
            value={filters.cohort}
            onChange={(e) =>
              updateFilter("cohort", e.target.value as QueueFilterState["cohort"])
            }
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            {Object.entries(COHORT_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>

          <select
            aria-label="C3 below-30-day tier"
            value={filters.c3Tier}
            onChange={(e) =>
              updateFilter("c3Tier", e.target.value as QueueFilterState["c3Tier"])
            }
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="">C3 Tier: Any</option>
            <option value="STRONG">C3 Strong (&lt; 15d)</option>
            <option value="MODERATE">C3 Moderate (15–24d)</option>
            <option value="WEAK">C3 Weak (25–29d lag)</option>
          </select>

          <select
            aria-label="D2 rotation status"
            value={filters.d2Status}
            onChange={(e) =>
              updateFilter("d2Status", e.target.value as QueueFilterState["d2Status"])
            }
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="">D2 Status: Any</option>
            <option value="CONSECUTIVE_FLAGGED">D2-ROTATION (&gt; 30d)</option>
            <option value="SAME_SUPPLIER_LE7D">D2 Same Supplier ≤ 7d (split check)</option>
            <option value="SAME_SUPPLIER_8_30D">D2 Same Supplier 8–30d (neutral)</option>
            <option value="NOT_EVALUABLE">D2 Not Evaluable (No prior 2024)</option>
            <option value="ROTATED_DIFFERENT_SUPPLIER">D2 Rotated</option>
            <option value="EXEMPT_LT_5K">D2 Exempt (&lt; €5k)</option>
          </select>

          <select
            aria-label="Review disposition status"
            disabled={!session.canReadReviews}
            title={
              session.canReadReviews
                ? "Filter by review status in your active scope"
                : "Start a Sandbox Session or Reviewer Login to filter by review status"
            }
            value={session.canReadReviews ? filters.reviewStatus : "ALL"}
            onChange={(e) =>
              updateFilter("reviewStatus", e.target.value as QueueFilterState["reviewStatus"])
            }
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
          >
            <option value="ALL">
              {session.canReadReviews ? "Review: All Statuses" : "Review: Read-Only"}
            </option>
            <option value="NEW">New</option>
            <option value="UNDER_REVIEW">Under Review</option>
            <option value="DISMISSED_BENIGN">Dismissed (Benign)</option>
            <option value="REQUEST_DOCS">Request Docs</option>
            <option value="ESCALATE_AUDIT">Escalate Audit</option>
          </select>
        </div>

        {/* Active chip row */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={filters.pnrrOnly}
                onChange={(e) => updateFilter("pnrrOnly", e.target.checked)}
                className="rounded border-slate-300"
              />
              PNRR / PNC tagged only
            </label>
            {filters.buyerKey && (
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] text-indigo-800">
                Buyer: {filters.buyerKey}
                <button
                  type="button"
                  onClick={() => updateFilter("buyerKey", "")}
                  className="ml-0.5 font-sans font-semibold hover:text-indigo-950"
                >
                  ×
                </button>
              </span>
            )}
            {(filters.cohort !== "ALL" ||
              filters.preset !== "ALL" ||
              filters.c3Tier ||
              filters.c1Badge ||
              filters.d2Status ||
              filters.buyerKey ||
              filters.q ||
              filters.pnrrOnly ||
              filters.reviewStatus !== "ALL") && (
              <button
                type="button"
                onClick={() => {
                  setSearchDraft("");
                  onFiltersChange(DEFAULT_QUEUE_FILTERS);
                }}
                className="text-xs font-medium text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
              >
                Reset filters
              </button>
            )}
          </div>
          <div className="font-mono tabular-nums text-slate-600">
            {data
              ? `${formatInt(data.total)} matched ${data.total === 1 ? "tender" : "tenders"}`
              : "Loading…"}
          </div>
        </div>
        {data?.privacy?.naturalPersonFlagsWithheld && data.privacy.withheldFlaggedTenders > 0 && (
          <p className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
            Privacy: {formatInt(data.privacy.withheldFlaggedTenders)} flagged tenders awarded to
            pseudonymised natural persons (sole traders, professionals) are withheld from this
            public view (GDPR Recital 26: pseudonymised data remains personal data). Official
            reviewers can access them.
          </p>
        )}
      </section>

      {/* Queue Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {error ? (
          <div className="p-6 text-sm text-rose-700">{error}</div>
        ) : loading && !data ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading Lombardia 2024 triage queue…</div>
        ) : data && data.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No tenders match the current filter criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5">Signals</th>
                  <th className="px-3.5 py-2.5">CIG &amp; Tender</th>
                  <th className="px-3.5 py-2.5">Buyer &amp; Supplier</th>
                  <th className="px-3.5 py-2.5 text-right">Value &amp; Window</th>
                  <th className="px-3.5 py-2.5">Indicators &amp; Attributes</th>
                  <th className="px-3.5 py-2.5">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data?.items.map((item) => (
                  <QueueRow
                    key={item.cig}
                    item={item}
                    canReadReviews={session.canReadReviews}
                    onSelect={() => onSelectCig(item.cig)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {data && data.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Page {formatInt(data.page)} of {formatInt(data.totalPages)} ({formatInt(data.total)} total)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={data.page <= 1 || loading}
                onClick={() => updateFilter("page", Math.max(1, data.page - 1))}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={data.page >= data.totalPages || loading}
                onClick={() => updateFilter("page", Math.min(data.totalPages, data.page + 1))}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function QueueRow({
  item,
  canReadReviews,
  onSelect,
}: {
  item: QueueTenderItem;
  canReadReviews: boolean;
  onSelect: () => void;
}) {
  const signalTone =
    item.totalTriageSignals >= 2
      ? "border-rose-300 bg-rose-50 text-rose-800"
      : item.totalTriageSignals === 1
        ? "border-amber-300 bg-amber-50 text-amber-800"
        : item.secondaryFlagCount > 0
          ? "border-slate-300 bg-slate-100 text-slate-700"
          : "border-slate-200 bg-white text-slate-500";

  const c3Spec = C3_TIER_DISPLAY[item.c3Below30dTier];
  const c1Spec = item.c1ProvenanceBadge ? C1_BADGE_DISPLAY[item.c1ProvenanceBadge] : undefined;
  const d2Spec = D2_STATUS_DISPLAY[item.d2RotationStatus];
  const reviewStatus = item.reviewCase?.status ?? "NEW";
  const reviewSpec = REVIEW_STATUS_DISPLAY[reviewStatus];

  return (
    <tr
      onClick={onSelect}
      className="cursor-pointer transition hover:bg-slate-50/90"
    >
      {/* Signal count */}
      <td className="whitespace-nowrap px-3.5 py-3 align-top">
        <div
          className={`inline-flex flex-col items-center rounded-md border px-2 py-1 font-mono tabular-nums ${signalTone}`}
        >
          <span className="text-sm font-bold leading-none">{item.totalTriageSignals}</span>
          <span className="mt-0.5 text-[10px] font-medium uppercase">
            {item.totalTriageSignals === 1 ? "signal" : "signals"}
          </span>
        </div>
        {item.secondaryFlagCount > 0 && (
          <div className="mt-1 font-mono text-[10px] text-slate-500">
            +{item.secondaryFlagCount} sec
          </div>
        )}
      </td>

      {/* CIG & Tender */}
      <td className="max-w-md px-3.5 py-3 align-top">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
            }}
            className="font-mono text-xs font-semibold text-slate-900 underline decoration-slate-300 underline-offset-2 hover:text-slate-700"
          >
            {item.cig}
          </button>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
            {item.procBucket}
          </span>
          <span className="font-mono text-[10px] text-slate-500">{item.sourceMonth}</span>
          {item.isPnrrPnc && (
            <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
              PNRR
            </span>
          )}
          {item.cupCount > 0 && (
            <span
              className="rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
              title="CUP tag as-of 2026-11-03 (separate from frozen Jan 2026 analytic base)"
            >
              CUP ×{item.cupCount} (Nov 2026)
            </span>
          )}
        </div>
        <p className="mt-1 line-clamp-2 text-xs leading-snug text-slate-800">
          {item.oggettoLotto || "—"}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
          <span>{item.tipoSceltaContraente}</span>
          <span>·</span>
          <span className="font-mono">
            {item.codCpv === "99999999" || !item.codCpv
              ? "CPV_UNAVAILABLE (99999999)"
              : `CPV ${item.codCpv} (grp ${item.cpvGroup})`}
          </span>
        </div>
      </td>

      {/* Buyer & Supplier */}
      <td className="max-w-xs px-3.5 py-3 align-top">
        <div className="truncate font-medium text-slate-900" title={item.buyerName}>
          {item.buyerName}
        </div>
        <div className="font-mono text-[10px] text-slate-500">{item.buyerKey}</div>
        {item.primarySupplierName && (
          <div className="mt-1.5">
            <div
              className={`truncate text-[11px] ${
                item.hasNaturalPersonWinner ? "font-mono text-slate-500" : "text-slate-700"
              }`}
              title={item.primarySupplierName}
            >
              → {item.primarySupplierName}
            </div>
            {item.primarySupplierKey && (
              <div className="font-mono text-[10px] text-slate-400">
                {item.primarySupplierKey}
                {item.winnerCount && item.winnerCount > 1 ? ` (+${item.winnerCount - 1})` : ""}
              </div>
            )}
          </div>
        )}
      </td>

      {/* Value & Window */}
      <td className="whitespace-nowrap px-3.5 py-3 text-right align-top font-mono tabular-nums">
        <div className="font-semibold text-slate-900">{formatEur(item.effectiveValue)}</div>
        {item.importoComplessivoGara !== null &&
          item.importoLotto !== null &&
          item.importoComplessivoGara > item.importoLotto && (
            <div className="text-[10px] text-slate-500" title="Total procedure value (EU threshold basis)">
              Proc: {formatEur(item.importoComplessivoGara)}
            </div>
          )}
        {item.procBucket === "COMPETITIVE" && item.windowDays !== null && (
          <div className="mt-1 text-[11px] text-slate-600">
            {item.windowDays}d window
          </div>
        )}
        {item.dataPubblicazione && (
          <div className="mt-0.5 text-[10px] text-slate-400">{item.dataPubblicazione}</div>
        )}
      </td>

      {/* Indicators & Attributes */}
      <td className="max-w-xs px-3.5 py-3 align-top">
        <div className="flex flex-wrap gap-1">
          {item.uiRuleIds
            .filter((r) => r !== "C1_SINGLE_OFFER_ATTR" && r !== "D2_REPEAT_SUPPLIER_ATTR")
            .map((ruleId) => {
              const spec = RULE_DISPLAY[ruleId];
              if (!spec) return null;
              return (
                <span
                  key={ruleId}
                  title={spec.description}
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${toneClasses(spec.tone)}`}
                >
                  {spec.shortLabel}
                </span>
              );
            })}

          {item.c3Below30dTier !== "NONE" && c3Spec && (
            <span
              title={c3Spec.label}
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${toneClasses(c3Spec.tone)}`}
            >
              {c3Spec.shortLabel}
            </span>
          )}

          {/* C1 is ALWAYS rendered explicitly as an attribute with provenance badge */}
          {item.hasSingleOfferAttr && (
            <span
              title={
                c1Spec
                  ? `C1 Single-Offer Base-Rate Attribute — ${c1Spec.label}`
                  : "C1 Single-Offer Base-Rate Attribute"
              }
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${toneClasses(
                c1Spec?.tone ?? "slate",
              )}`}
            >
              C1 Attr · {item.c1ProvenanceBadge || "SINGLE_OFFER"}
            </span>
          )}

          {/* D2 NOT_EVALUABLE explicitly surfaces as neutral badge, never clean */}
          {item.d2RotationStatus === "NOT_EVALUABLE" && (
            <span
              title={d2Spec.label}
              className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500"
            >
              {d2Spec.shortLabel}
            </span>
          )}

          {item.hasRepeatSupplierAttr && item.d2RotationStatus !== "CONSECUTIVE_FLAGGED" && (
            <span
              title={RULE_DISPLAY.D2_REPEAT_SUPPLIER_ATTR.description}
              className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600"
            >
              Repeat Attr
            </span>
          )}
        </div>
      </td>

      {/* Review */}
      <td className="whitespace-nowrap px-3.5 py-3 align-top">
        {canReadReviews ? (
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(reviewSpec.tone)}`}
          >
            {reviewSpec.label}
          </span>
        ) : (
          <span className="text-[11px] text-slate-400">Read-only</span>
        )}
      </td>
    </tr>
  );
}
