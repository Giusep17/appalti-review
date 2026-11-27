"use client";

import { useEffect, useState } from "react";
import { formatEur, formatInt, formatPct, toneClasses } from "@/lib/format";
import type {
  BuyerD1PatternDto,
  BuyerSupplierPatternDto,
  BuyersResponsePayload,
} from "@/lib/types";

interface BuyerPatternsViewProps {
  onSelectCig: (cig: string) => void;
  onFilterQueueByBuyer: (buyerKey: string) => void;
  /** True for sandbox / reviewer sessions: requests a distinct, never-CDN-cached URL */
  sessionView?: boolean;
}

export function BuyerPatternsView({
  onSelectCig,
  onFilterQueueByBuyer,
  sessionView = false,
}: BuyerPatternsViewProps) {
  const [tab, setTab] = useState<"d1" | "d2" | "d3">("d1");
  const [flaggedOnly, setFlaggedOnly] = useState(true);
  const [d2Tier, setD2Tier] = useState<"ALL" | "D2A_VERIFIED_CPV" | "D2B_CPV_UNAVAILABLE">("ALL");
  const [q, setQ] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<BuyersResponsePayload | null>(null);
  const [loadedKey, setLoadedKey] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  const params = new URLSearchParams({
    tab,
    flaggedOnly: String(flaggedOnly),
    page: String(page),
    pageSize: "25",
  });
  if (tab === "d2" && d2Tier !== "ALL") params.set("d2Tier", d2Tier);
  if (q.trim()) params.set("q", q.trim());
  const queryString = params.toString();
  const loading = loadedKey !== queryString;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const url = `/api/buyers?${queryString}${sessionView ? "&view=session" : ""}`;
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (res) => ({ ok: res.ok, json: await res.json() }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(json.message ?? "Failed to load buyer–supplier patterns");
        } else {
          setError(null);
          setData(json as BuyersResponsePayload);
        }
        setLoadedKey(queryString);
      })
      .catch((err) => {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setError("Network error loading buyer–supplier patterns");
        setLoadedKey(queryString);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [queryString, sessionView]);

  function switchTab(next: "d1" | "d2" | "d3") {
    setTab(next);
    setPage(1);
    setFlaggedOnly(true);
  }

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Buyer &amp; Buyer–Supplier Structural Patterns (Direct Standalone Cohort)
            </h2>
            <p className="text-xs text-slate-500">
              Evaluated across Lombardia 2024 standalone direct awards (verified 100%{" "}
              <span className="font-mono">SETTORI ORDINARI</span>; framework call-offs and in-house
              excluded).
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => switchTab("d1")}
              className={`rounded-md px-3 py-1 transition ${
                tab === "d1" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              D1 · Art. 50 Near-Cap Buyers
            </button>
            <button
              type="button"
              onClick={() => switchTab("d2")}
              className={`rounded-md px-3 py-1 transition ${
                tab === "d2" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              D2 · Art. 49 Rotation (&gt; 30d)
            </button>
            <button
              type="button"
              onClick={() => switchTab("d3")}
              className={`rounded-md px-3 py-1 transition ${
                tab === "d3" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              D3 · Direct Concentration
            </button>
          </div>
        </div>

        {/* Context Banner per Sub-Tab */}
        {tab === "d1" && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
            <strong>Buyer-level Art. 50 threshold bunching:</strong> Regional near-cap base rate is{" "}
            <span className="font-mono font-semibold">
              {data?.d1RegionalBaseRatePct ?? 2.85}%
            </span>{" "}
            (<span className="font-mono">90–100%</span> of €140k Services/Supplies or €150k Works
            caps). Buyers are flagged when they have <span className="font-mono">&gt;= 3</span>{" "}
            standalone direct awards, <span className="font-mono">&gt;= 2</span> near-cap awards,
            and near-cap share{" "}
            <span className="font-mono font-semibold">
              &gt;= {data?.d1BuyerThresholdPct ?? 10}%
            </span>{" "}
            (<span className="font-mono">&gt;= 3.5×</span> regional base rate).
          </div>
        )}

        {tab === "d2" && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <strong>D2-ROTATION (Art. 49 outgoing-contractor succession):</strong> All standalone
            direct awards (including <span className="font-mono">&lt; €5,000</span>) are ordered
            chronologically within buyer × category (3-digit CPV group for D2-A; contract type for
            D2-B <span className="font-mono">CPV_UNAVAILABLE</span>). A{" "}
            <span className="font-mono">&gt;= €5,000</span> award is flagged when the immediately
            preceding distinct <span className="font-mono">numero_gara</span> went to the same
            supplier <span className="font-mono">&gt; 30 days</span> earlier. Same-supplier repeats
            within <span className="font-mono">≤ 7 days</span> are scored separately as{" "}
            <strong>D2-SPLIT</strong> (summed value vs the Art. 50 cap, in the queue); 8–30 day
            transitions are neutral attributes.
          </div>
        )}

        {tab === "d3" && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <strong>Direct-award spend concentration:</strong> Flags buyer–supplier pairs where the
            buyer has <span className="font-mono">&gt;= 3</span> standalone direct awards, the pair
            has <span className="font-mono">&gt;= 2</span> awards, pair spend is{" "}
            <span className="font-mono">&gt;= €20,000</span>, and spend share is{" "}
            <span className="font-mono">&gt;= 50%</span>.
          </div>
        )}

        {tab !== "d1" &&
          data?.privacy?.naturalPersonFlagsWithheld &&
          data.privacy.withheldFlaggedPairs > 0 && (
            <p className="mt-2 text-[11px] text-slate-500">
              Privacy: {formatInt(data.privacy.withheldFlaggedPairs)} flagged pairs involving
              pseudonymised natural-person suppliers are withheld from the public view (GDPR
              Recital 26).
            </p>
          )}

        {/* Controls */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                setQ(searchDraft);
                setPage(1);
              }}
            >
              <input
                type="search"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                placeholder={
                  tab === "d1"
                    ? "Filter buyer name or key…"
                    : "Filter buyer, supplier, CPV group…"
                }
                className="w-64 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-md border border-slate-300 bg-slate-100 px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-200"
              >
                Filter
              </button>
            </form>

            {tab !== "d3" && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={flaggedOnly}
                  onChange={(e) => {
                    setFlaggedOnly(e.target.checked);
                    setPage(1);
                  }}
                  className="rounded border-slate-300"
                />
                {tab === "d1"
                  ? "Flagged D1 buyers only (>=10% & >=2 near-cap)"
                  : "D2-ROTATION (> 30d) flagged pairs only"}
              </label>
            )}

            {tab === "d2" && (
              <select
                aria-label="D2 CPV tier"
                value={d2Tier}
                onChange={(e) => {
                  setD2Tier(
                    e.target.value as "ALL" | "D2A_VERIFIED_CPV" | "D2B_CPV_UNAVAILABLE",
                  );
                  setPage(1);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="ALL">All D2 Tiers</option>
                <option value="D2A_VERIFIED_CPV">D2-A Verified 3-Digit CPV</option>
                <option value="D2B_CPV_UNAVAILABLE">D2-B CPV_UNAVAILABLE (99999999)</option>
              </select>
            )}
          </div>

          <span className="font-mono text-xs tabular-nums text-slate-600">
            {data ? `${formatInt(data.total)} records` : "Loading…"}
          </span>
        </div>
      </section>

      {/* Results Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {error ? (
          <div className="p-6 text-sm text-rose-700">{error}</div>
        ) : loading && !data ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading patterns…</div>
        ) : tab === "d1" ? (
          <D1Table
            items={data?.d1Items ?? []}
            regionalBasePct={data?.d1RegionalBaseRatePct ?? 2.85}
            onFilterQueueByBuyer={onFilterQueueByBuyer}
          />
        ) : (
          <PairTable
            tab={tab}
            items={data?.pairItems ?? []}
            onSelectCig={onSelectCig}
            onFilterQueueByBuyer={onFilterQueueByBuyer}
          />
        )}

        {data && data.total > 0 && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Page {formatInt(data.page)} of {formatInt(data.totalPages)}
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={data.page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={data.page >= data.totalPages || loading}
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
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

function D1Table({
  items,
  regionalBasePct,
  onFilterQueueByBuyer,
}: {
  items: BuyerD1PatternDto[];
  regionalBasePct: number;
  onFilterQueueByBuyer: (buyerKey: string) => void;
}) {
  if (items.length === 0) {
    return <div className="p-8 text-center text-sm text-slate-500">No matching D1 buyers.</div>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3.5 py-2.5">Buyer</th>
            <th className="px-3.5 py-2.5 text-right">Standalone</th>
            <th className="px-3.5 py-2.5 text-right">Near-Cap 90–100%</th>
            <th className="px-3.5 py-2.5 text-right">95–100% / Over</th>
            <th className="px-3.5 py-2.5">Near-Cap Share vs. {regionalBasePct}% Base</th>
            <th className="px-3.5 py-2.5 text-right">Near-Cap Value</th>
            <th className="px-3.5 py-2.5 text-right">Drill-Down</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((b) => {
            const pct = Math.min(100, b.nearCapShare * 100);
            return (
              <tr key={b.buyerKey} className="hover:bg-slate-50">
                <td className="max-w-sm px-3.5 py-3">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-slate-900" title={b.buyerName}>
                      {b.buyerName}
                    </span>
                    {b.isBuyerBunchingFlagged && (
                      <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        D1 Flagged
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">{b.buyerKey}</div>
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums text-slate-800">
                  {formatInt(b.standaloneAwards)}
                </td>
                <td className="px-3.5 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                  {formatInt(b.nearCap90Count)}
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums text-slate-600">
                  {formatInt(b.nearCap95Count)} / {formatInt(b.overCapCount)}
                </td>
                <td className="w-60 px-3.5 py-3">
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="font-semibold text-slate-900">
                      {formatPct(b.nearCapShare)}
                    </span>
                    <span className="text-slate-500">
                      {b.ratioVsRegionalBase !== null ? `${b.ratioVsRegionalBase}× base` : "—"}
                    </span>
                  </div>
                  <div className="relative mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        b.isBuyerBunchingFlagged ? "bg-amber-500" : "bg-slate-400"
                      }`}
                      style={{ width: `${Math.max(2, pct)}%` }}
                    />
                    <div
                      className="absolute inset-y-0 w-0.5 bg-slate-900"
                      style={{ left: `${regionalBasePct}%` }}
                      title={`Regional base rate (${regionalBasePct}%)`}
                    />
                  </div>
                </td>
                <td className="px-3.5 py-3 text-right font-mono tabular-nums text-slate-800">
                  {formatEur(b.nearCapValue)}
                </td>
                <td className="px-3.5 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => onFilterQueueByBuyer(b.buyerKey)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Inspect CIGs
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PairTable({
  tab,
  items,
  onSelectCig,
  onFilterQueueByBuyer,
}: {
  tab: "d2" | "d3";
  items: BuyerSupplierPatternDto[];
  onSelectCig: (cig: string) => void;
  onFilterQueueByBuyer: (buyerKey: string) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="p-8 text-center text-sm text-slate-500">No matching buyer–supplier pairs.</div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3.5 py-2.5">Buyer → Supplier</th>
            <th className="px-3.5 py-2.5">Category / Tier</th>
            <th className="px-3.5 py-2.5 text-right">
              {tab === "d2" ? "Consecutive / Repeat" : "Pair / Buyer Awards"}
            </th>
            <th className="px-3.5 py-2.5 text-right">
              {tab === "d2" ? "Cumulative Value" : "Pair Spend & Share"}
            </th>
            <th className="px-3.5 py-2.5">Sample CIGs (Click to Inspect)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((p) => {
            const cigsToShow = p.flaggedCigs.length > 0 ? p.flaggedCigs : p.cigs;
            const badgeTone =
              tab === "d3"
                ? "amber"
                : p.isFlagged
                  ? p.patternType === "D2A_VERIFIED_CPV"
                    ? "rose"
                    : "amber"
                  : "slate";

            return (
              <tr
                key={`${p.patternFamily}:${p.patternType}:${p.buyerKey}:${p.supplierKey}:${p.detailBucket}`}
                className="hover:bg-slate-50"
              >
                <td className="max-w-sm px-3.5 py-3 align-top">
                  <button
                    type="button"
                    onClick={() => onFilterQueueByBuyer(p.buyerKey)}
                    className="block max-w-xs truncate text-left font-medium text-slate-900 underline decoration-slate-300 underline-offset-2 hover:text-slate-700"
                    title={`Filter queue by ${p.buyerName}`}
                  >
                    {p.buyerName}
                  </button>
                  <div className="font-mono text-[10px] text-slate-400">{p.buyerKey}</div>
                  <div
                    className={`mt-1 truncate text-[11px] ${
                      p.supplierIsNaturalPerson ? "font-mono text-slate-500" : "text-slate-700"
                    }`}
                    title={p.supplierName}
                  >
                    → {p.supplierName}
                  </div>
                  <div className="font-mono text-[10px] text-slate-400">{p.supplierKey}</div>
                </td>

                <td className="whitespace-nowrap px-3.5 py-3 align-top">
                  <span
                    className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${toneClasses(badgeTone)}`}
                  >
                    {p.patternType === "D2A_VERIFIED_CPV"
                      ? p.isFlagged
                        ? "D2-A Rotation >30d"
                        : "D2-A Repeat Attr"
                      : p.patternType === "D2B_CPV_UNAVAILABLE"
                        ? p.isFlagged
                          ? "D2-B Rotation >30d"
                          : "D2-B Repeat Attr"
                        : "D3 Concentration"}
                  </span>
                  <div className="mt-1 font-mono text-[11px] text-slate-600">
                    {p.patternType === "D2A_VERIFIED_CPV"
                      ? `CPV grp ${p.detailBucket}`
                      : p.detailBucket}
                  </div>
                </td>

                <td className="whitespace-nowrap px-3.5 py-3 text-right align-top font-mono tabular-nums">
                  {tab === "d2" ? (
                    <>
                      <div className="font-semibold text-slate-900">
                        {formatInt(p.consecutiveCigCount ?? 0)} rotation
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {formatInt(p.cigCount)} CIGs / {formatInt(p.metricCount)} gare
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="font-semibold text-slate-900">
                        {formatInt(p.cigCount)} / {formatInt(p.metricCount)}
                      </div>
                      <div className="text-[10px] text-slate-500">awards</div>
                    </>
                  )}
                </td>

                <td className="whitespace-nowrap px-3.5 py-3 text-right align-top font-mono tabular-nums">
                  <div className="font-semibold text-slate-900">{formatEur(p.totalValue)}</div>
                  {tab === "d3" && p.spendShare !== null && (
                    <div className="mt-1">
                      <div className="text-[11px] font-semibold text-amber-800">
                        {formatPct(p.spendShare)} share
                      </div>
                      <div className="ml-auto mt-0.5 h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${Math.min(100, p.spendShare * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}
                </td>

                <td className="max-w-xs px-3.5 py-3 align-top">
                  <div className="flex flex-wrap gap-1">
                    {cigsToShow.slice(0, 6).map((cig) => (
                      <button
                        key={cig}
                        type="button"
                        onClick={() => onSelectCig(cig)}
                        className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-slate-400 hover:bg-white"
                      >
                        {cig}
                      </button>
                    ))}
                    {cigsToShow.length > 6 && (
                      <span className="px-1 text-[10px] text-slate-500">
                        +{cigsToShow.length - 6} more
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
