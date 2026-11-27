"use client";

import { useEffect, useState } from "react";
import { formatInt } from "@/lib/format";
import type { LineageResponsePayload } from "@/lib/types";

interface PerMonthRow {
  month: string;
  raw_rows: number;
  region_non_health_cigs: number;
  direct_standalone: number;
  direct_other: number;
  competitive: number;
  open_restricted: number;
}

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

export function LineageView() {
  const [data, setData] = useState<LineageResponsePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetch("/api/lineage", { cache: "no-store", signal: controller.signal })
      .then(async (res) => ({ ok: res.ok, json: await res.json() }))
      .then(({ ok, json }) => {
        if (!active) return;
        if (!ok) {
          setError(json.message ?? "Could not load snapshot & lineage metadata");
        } else {
          setError(null);
          setData(json as LineageResponsePayload);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) return;
        setError("Network error loading snapshot & lineage metadata");
        setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading snapshot manifest, full-year calibration, and M2 lineage audit…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        {error ?? "No metadata artifacts available."}
      </div>
    );
  }

  const manifest = asObj(data.snapshotManifest);
  const silverCounts = asObj(manifest.silver_counts);
  const piiMasking = asObj(manifest.pii_masking);
  const perMonth = Array.isArray(manifest.per_month_counts)
    ? (manifest.per_month_counts as PerMonthRow[])
    : [];
  const maxMonthCigs = Math.max(1, ...perMonth.map((m) => m.region_non_health_cigs));

  const rules = asObj(data.ruleSummary);
  const d1 = asObj(rules.D1_threshold_bunching);
  const d2 = asObj(rules.D2_rotation);
  const d2a = asObj(d2.D2A_verified_cpv);
  const d2b = asObj(d2.D2B_cpv_unavailable);
  const d3 = asObj(rules.D3_concentration);
  const c1 = asObj(rules.C1_single_offer_attribute);
  const c2 = asObj(rules.C2_all_but_one_excluded_hidden_ui);
  const c3 = asObj(rules.C3_short_window_open_restricted);
  const e1 = asObj(rules.E1_post_award_variants);

  const lineage = asObj(data.lineageSummary);
  const guard = asObj(lineage.parent_base_guard);
  const mismatch = asObj(guard.mismatch_rejection_proof);
  const logAudit = asObj(lineage.publication_log_audit);
  const novHighlight = asObj(logAudit.nov_2026_regeneration_highlight);
  const comparisons = asObj(lineage.counts_only_comparisons);
  const octVsNov = asObj(comparisons.oct_vs_nov);
  const cupProv = asObj(lineage.cup_tag_provenance);
  const novRowCounts = Array.isArray(novHighlight.row_counts_by_version)
    ? (novHighlight.row_counts_by_version as number[])
    : [];

  return (
    <div className="space-y-4 text-xs">
      {/* Top Provenance Cards */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Frozen Analytic Cut-Off
          </div>
          <div className="mt-1 font-mono text-sm font-bold text-slate-900">January 2026 Base</div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
            {String(manifest.analytic_cutoff ?? data.analyticCutoff)}
          </p>
        </div>

        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-700">
            Separate Tag Provenance
          </div>
          <div className="mt-1 font-mono text-sm font-bold text-indigo-950">
            cup_csv · {String(cupProv.as_of_date ?? data.cupTagAsOfDate)}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-indigo-900">
            November 2026 CUP file is attached as tag-only metadata (explicitly badged in UI) and
            never mixed into Jan 2026 analytic metrics.
          </p>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
            Hardened PII Masking
          </div>
          <div className="mt-1 font-mono text-sm font-bold text-emerald-950">
            {formatInt(Number(piiMasking.distinct_natural_persons_masked ?? 0))} Persons Masked
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-emerald-900">
            HMAC-SHA256 pseudonyms computed strictly offline (salt never shipped to Vercel).{" "}
            {formatInt(Number(piiMasking.tenders_freetext_redacted ?? 0))} free-text tenders
            scrubbed; 0 unmasked CFs. Contracting authorities are never masked by name heuristics.
          </p>
          {data.privacy && (
            <p className="mt-1 text-[11px] leading-relaxed text-emerald-900">
              Public view withholds {formatInt(data.privacy.withheldFlaggedTenders)} flagged tenders
              and {formatInt(data.privacy.withheldFlaggedPairs)} flagged pairs won by pseudonymised
              natural persons (GDPR Recital 26).
            </p>
          )}
          {data.snapshotBinding && (
            <p className="mt-1 break-all font-mono text-[10px] text-emerald-800">
              Reviews bound to {data.snapshotBinding.snapshot_id} · {data.snapshotBinding.rule_version}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Open-Data Licence &amp; Scope
          </div>
          <div className="mt-1 font-mono text-sm font-bold text-slate-900">{data.licence}</div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
            Full-year 2024 Lombardia non-health tenders ({formatInt(Number(silverCounts.tenders ?? 0))}{" "}
            CIGs / {formatInt(Number(silverCounts.awarded_cigs ?? 0))} awarded). OpenCoesione
            dropped; C2 hidden ({formatInt(Number(c2.all_but_one_flagged ?? 0))} fires).
          </p>
        </div>
      </section>

      {/* M2 Counts-Only Delta Lineage Demo */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              M2 Delta Lineage Audit (Counts-Only · Isolated from Analytic Base)
            </h2>
            <p className="text-xs text-slate-500">
              Demonstrates ANAC BDNCP publication-log invariants: parent-base date guard, same-name
              file regeneration, and unverified delta merge semantics.
            </p>
          </div>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800">
            Policy: {String(lineage.merge_policy ?? "replace_by_cig_assumed")} (unverified)
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* 1. Parent-Base Guard */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">1. Parent-Base Date Guard</h3>
              <span className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                ACTIVE
              </span>
            </div>
            <p className="mt-1.5 leading-relaxed text-slate-600">
              Loaded base parent date:{" "}
              <span className="font-mono font-semibold text-slate-900">
                {String(guard.loaded_base_parent_date ?? "15-01-2026")}
              </span>
              . Oct &amp; Nov 2026 deltas match and pass.
            </p>
            <div className="mt-2 rounded border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-900">
              <div className="font-mono font-semibold">
                {String(mismatch.guard_status ?? "REJECTED")}:{" "}
                {String(mismatch.tested_delta ?? "20250101-partecipanti_csv.csv")}
              </div>
              <div className="mt-0.5">
                Log parent <span className="font-mono">{String(mismatch.delta_parent_base_date ?? "12-02-2024")}</span>{" "}
                ≠ base <span className="font-mono">{String(guard.loaded_base_parent_date ?? "15-01-2026")}</span>{" "}
                → raises <span className="font-mono">ParentBaseMismatchError</span>.
              </div>
            </div>
          </div>

          {/* 2. Same-Name Regeneration Log */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">2. Same-Name Regeneration Log</h3>
              <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                {formatInt(Number(logAudit.regenerated_resource_count ?? 26))} /{" "}
                {formatInt(Number(logAudit.distinct_resources ?? 97))}
              </span>
            </div>
            <p className="mt-1.5 leading-relaxed text-slate-600">
              Filename is never identity (<span className="font-mono">(nome_risorsa, ultimaModifica, sha256)</span>).
              Highlight: <span className="font-mono font-semibold">20261101-partecipanti_csv.csv</span>{" "}
              was rebuilt 4× on <span className="font-mono">2026-11-03</span>:
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1 font-mono text-[11px] text-slate-900">
              {novRowCounts.map((cnt, i) => (
                <span key={`${cnt}-${i}`} className="inline-flex items-center gap-1">
                  <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5">
                    {formatInt(cnt)}
                  </span>
                  {i < novRowCounts.length - 1 && <span className="text-slate-400">→</span>}
                </span>
              ))}
            </div>
          </div>

          {/* 3. Counts-Only Oct vs Nov Diff */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">3. Oct ∩ Nov Counts-Only Summary</h3>
              <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                Counts-Only
              </span>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[11px]">
              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                <dt className="font-sans text-[10px] text-slate-500">Shared CIGs</dt>
                <dd className="font-semibold text-slate-900">
                  {formatInt(Number(octVsNov.shared_cigs ?? 0))}
                </dd>
              </div>
              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                <dt className="font-sans text-[10px] text-slate-500">Identical CF Sets</dt>
                <dd className="font-semibold text-emerald-700">
                  {formatInt(Number(octVsNov.exact_same ?? 0))}
                </dd>
              </div>
              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                <dt className="font-sans text-[10px] text-slate-500">Nov Supersets / Subsets</dt>
                <dd className="font-semibold text-slate-900">
                  {formatInt(Number(octVsNov.newer_superset ?? 0))} /{" "}
                  {formatInt(Number(octVsNov.newer_subset ?? 0))}
                </dd>
              </div>
              <div className="rounded border border-slate-200 bg-white px-2 py-1">
                <dt className="font-sans text-[10px] text-slate-500">Disjoint / Partial</dt>
                <dd className="font-semibold text-slate-900">
                  {formatInt(Number(octVsNov.disjoint ?? 0))} /{" "}
                  {formatInt(Number(octVsNov.partial_overlap ?? 0))}
                </dd>
              </div>
            </dl>
            <p className="mt-1.5 text-[11px] text-slate-500">
              99.82% match proves deduplication is required, not replace-vs-union semantics (
              <span className="font-mono">
                {formatInt(Number(octVsNov.replace_by_cig_assumed_pairs_on_shared ?? 0))}
              </span>{" "}
              replace vs{" "}
              <span className="font-mono">
                {formatInt(Number(octVsNov.union_dedup_pairs_on_shared ?? 0))}
              </span>{" "}
              union pairs on shared CIGs).
            </p>
          </div>
        </div>
      </section>

      {/* Full-Year 2024 Indicator Reference Rates */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <h2 className="text-sm font-semibold text-slate-900">
          Full-Year 2024 Lombardia Indicator Calibration Summary
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Indicator</th>
                <th className="px-3 py-2">UI Role</th>
                <th className="px-3 py-2">2024 Lombardia Rate &amp; Denominator</th>
                <th className="px-3 py-2">Key Guardrail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">D1 · Art. 50 Near-Cap</td>
                <td className="px-3 py-2 text-slate-600">Buyer pattern</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(d1.buyers_flagged ?? 0))} buyers (
                  {formatInt(Number(d1.cigs_in_flagged_buyers ?? 0))} CIGs) vs{" "}
                  {String(d1.near_cap_90_rate_pct ?? 2.85)}% base rate
                </td>
                <td className="px-3 py-2 text-slate-600">
                  &gt;= 3 awards, &gt;= 2 near-cap, &gt;= 10% share
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">D2-SPLIT · Art. 14 / 50</td>
                <td className="px-3 py-2 text-slate-600">Primary (CPV3) / secondary</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(asObj(d2a.split).clusters_flagged ?? 0))} CPV3 +{" "}
                  {formatInt(Number(asObj(d2b.split).clusters_flagged ?? 0))} CPV? clusters ≤ 7d at
                  the cap
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Same buyer, supplier, category; each award &lt; cap, sum &gt;= cap; scored once
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">D2-A · Rotation &gt; 30d</td>
                <td className="px-3 py-2 text-slate-600">Primary flag</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(d2a.flagged_cigs ?? 0))} /{" "}
                  {formatInt(Number(d2a.denominator_evaluable_cigs ?? 0))} eval (
                  {String(d2a.rate_on_evaluable_pct ?? 0)}%) · {String(d2a.rate_on_all_ge5k_pct ?? 0)}%
                  of all &gt;=€5k
                </td>
                <td className="px-3 py-2 text-slate-600">
                  {formatInt(Number(d2a.not_evaluable_cigs ?? 0))} first-2024 marked{" "}
                  <span className="font-mono">NOT_EVALUABLE</span>; 8–30d gaps kept as neutral
                  attributes
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">D2-B · Rotation, CPV ?</td>
                <td className="px-3 py-2 text-slate-600">Secondary flag</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(d2b.flagged_cigs ?? 0))} /{" "}
                  {formatInt(Number(d2b.denominator_evaluable_cigs ?? 0))} eval (
                  {String(d2b.rate_on_evaluable_pct ?? 0)}%) · {String(d2b.rate_on_all_ge5k_pct ?? 0)}%
                  of all &gt;=€5k
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Placeholder CPV 99999999; grouped by contract type
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">D3 · Direct Concentration</td>
                <td className="px-3 py-2 text-slate-600">Primary flag</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(d3.flagged_buyers ?? 0))} /{" "}
                  {formatInt(Number(d3.buyers_ge3 ?? 0))} buyers ({formatInt(Number(d3.flagged_cigs ?? 0))}{" "}
                  CIGs)
                </td>
                <td className="px-3 py-2 text-slate-600">&gt;= 50% spend share, &gt;= €20k</td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">C1 · Single Offer</td>
                <td className="px-3 py-2 text-slate-600">Base-rate attribute</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(c1.single_offer_total ?? 0))} /{" "}
                  {formatInt(Number(c1.denominator_awarded_competitive ?? 0))} (
                  {String(c1.single_offer_rate_pct ?? 0)}%)
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Flipped consortium-aware primary;{" "}
                  {formatInt(Number(c1.noff1_contradicted_by_part_offers ?? 0))} false n_off=1
                  overruled
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">C2 · All-But-One Excluded</td>
                <td className="px-3 py-2 text-slate-500">Hidden offline-only</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(c2.all_but_one_flagged ?? 0))} /{" "}
                  {formatInt(Number(c2.denominator_awarded_competitive ?? 0))} (0.00%)
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Sparse in 2024 PCP ({formatInt(Number(c2.non_null_numero_offerte_escluse ?? 0))}{" "}
                  non-null); strictly hidden from UI
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">
                  C3 · Short Window (Procedure)
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Primary {formatInt(Number(c3.c3_primary_flagged_procedures ?? 0))} (S+M)
                </td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(c3.below_30d_reference_procedures ?? 0))} /{" "}
                  {formatInt(Number(c3.positive_above_eu_procedures ?? 0))} procs (S=
                  {formatInt(Number(c3.tier_strong_lt15_procedures ?? 0))} / M=
                  {formatInt(Number(c3.tier_moderate_15_24_procedures ?? 0))} / W=
                  {formatInt(Number(c3.tier_weak_25_29_procedures ?? 0))})
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Keyed on (buyer, numero_gara); weak &amp; decile-only cues secondary; decile only
                  within above-EU strata
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-semibold text-slate-900">E1 · Post-Award Variants</td>
                <td className="px-3 py-2 text-slate-600">Secondary (≥ 2) / attribute</td>
                <td className="px-3 py-2 font-mono">
                  {formatInt(Number(e1.multi_variant_cigs ?? 0))} multi-variant ·{" "}
                  {formatInt(Number(e1.variant_cigs ?? 0))} CIGs ({formatInt(Number(e1.total_variants ?? 0))}{" "}
                  variants)
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Count &amp; motivo only (no cost-overrun flag)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* 2024 Monthly Seasonality */}
      {perMonth.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Full-Year 2024 Monthly Volume &amp; Seasonality (12 ANAC CIG Files)
              </h2>
              <p className="text-xs text-slate-500">
                Note strong seasonality: Jan 2024 is smallest (PCP switch-over) and Dec 2024 is
                largest (year-end budget execution).
              </p>
            </div>
            <span className="font-mono text-xs text-slate-600">
              Total nationwide raw rows:{" "}
              {formatInt(perMonth.reduce((acc, m) => acc + m.raw_rows, 0))}
            </span>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Month</th>
                  <th className="px-3 py-2 text-right">Nationwide Raw</th>
                  <th className="px-3 py-2">Lombardia Non-Health Volume</th>
                  <th className="px-3 py-2 text-right">Direct Standalone</th>
                  <th className="px-3 py-2 text-right">Direct Other</th>
                  <th className="px-3 py-2 text-right">Competitive (Open/Restr)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {perMonth.map((m) => (
                  <tr key={m.month} className="hover:bg-slate-50">
                    <td className="px-3 py-1.5 font-semibold text-slate-900">{m.month}</td>
                    <td className="px-3 py-1.5 text-right text-slate-600">
                      {formatInt(m.raw_rows)}
                    </td>
                    <td className="w-64 px-3 py-1.5">
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-slate-800"
                            style={{
                              width: `${Math.max(
                                3,
                                Math.round((m.region_non_health_cigs / maxMonthCigs) * 100),
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="w-14 text-right font-semibold text-slate-900">
                          {formatInt(m.region_non_health_cigs)}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right text-slate-700">
                      {formatInt(m.direct_standalone)}
                    </td>
                    <td className="px-3 py-1.5 text-right text-slate-600">
                      {formatInt(m.direct_other)}
                    </td>
                    <td className="px-3 py-1.5 text-right text-slate-700">
                      {formatInt(m.competitive)} ({formatInt(m.open_restricted)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
