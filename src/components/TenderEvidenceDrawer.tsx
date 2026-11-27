"use client";

import { useEffect, useState } from "react";
import {
  C1_BADGE_DISPLAY,
  C3_TIER_DISPLAY,
  D2_STATUS_DISPLAY,
  formatEur,
  formatPct,
  REVIEW_STATUS_DISPLAY,
  RULE_DISPLAY,
  toneClasses,
} from "@/lib/format";
import {
  ALLOWED_TRANSITIONS,
  BENIGN_CHECK_IDS,
  BENIGN_CHECK_LABELS,
  REASON_CODE_LABELS,
  REASON_CODES_BY_STATUS,
  type BenignCheckId,
  type ReasonCode,
  type ReviewStatus,
  type TargetReviewStatus,
} from "@/lib/review-workflow";
import { CORRECTIONS_URL, methodologyUrlFor } from "@/lib/constants";
import type { FlagEventDto, TenderDetailPayload } from "@/lib/types";
import type { ClientSessionState } from "./SessionControls";

interface TenderEvidenceDrawerProps {
  cig: string | null;
  session: ClientSessionState;
  onClose: () => void;
  onSelectCig: (cig: string) => void;
  onStartSandbox: () => Promise<void>;
  onReviewSaved: () => void;
}

export function TenderEvidenceDrawer({
  cig,
  session,
  onClose,
  onSelectCig,
  onStartSandbox,
  onReviewSaved,
}: TenderEvidenceDrawerProps) {
  const [detail, setDetail] = useState<TenderDetailPayload | null>(null);
  const [loadedKey, setLoadedKey] = useState<string>("");
  const [localReload, setLocalReload] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Disposition form state
  const [toStatus, setToStatus] = useState<TargetReviewStatus>("UNDER_REVIEW");
  const [reasonCode, setReasonCode] = useState<ReasonCode | "">("");
  const [benignChecks, setBenignChecks] = useState<BenignCheckId[]>([]);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitOk, setSubmitOk] = useState<{ cig: string; text: string } | null>(null);

  const requestKey = cig ? `${cig}|${session.mode}|${localReload}` : "";
  const loading = Boolean(cig) && loadedKey !== requestKey;

  useEffect(() => {
    if (!cig) return;
    const controller = new AbortController();
    let cancelled = false;

    const viewParam = session.canReadReviews ? "?view=session" : "";
    fetch(`/api/tenders/${encodeURIComponent(cig)}${viewParam}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => ({ ok: res.ok, json: await res.json() }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(json.message ?? "Could not load tender evidence");
          setDetail(null);
          setLoadedKey(requestKey);
          return;
        }
        const payload = json as TenderDetailPayload;
        setError(null);
        setDetail(payload);
        setSubmitError(null);

        const cur: ReviewStatus = payload.reviewCase?.status ?? "NEW";
        const nextAllowed = ALLOWED_TRANSITIONS[cur];
        const defaultNext = nextAllowed[0] ?? "UNDER_REVIEW";
        setToStatus(defaultNext);
        const defaultCodes = REASON_CODES_BY_STATUS[defaultNext];
        setReasonCode(defaultNext === "UNDER_REVIEW" ? defaultCodes[0] : "");
        setBenignChecks(payload.reviewCase?.benignChecks ?? []);
        setNotes("");
        setLoadedKey(requestKey);
      })
      .catch((err) => {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setError("Network error while loading tender detail");
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [cig, requestKey, session.canReadReviews]);

  useEffect(() => {
    if (!cig) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cig, onClose]);

  if (!cig) return null;

  const currentStatus: ReviewStatus = detail?.reviewCase?.status ?? "NEW";
  const allowedNext = ALLOWED_TRANSITIONS[currentStatus];
  const reasonOptions = REASON_CODES_BY_STATUS[toStatus];

  function toggleBenignCheck(id: BenignCheckId) {
    setBenignChecks((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleSubmitTransition(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSubmitting(true);
    setSubmitError(null);
    setSubmitOk(null);
    try {
      const body: Record<string, unknown> = {
        cig: detail.tender.cig,
        toStatus,
        benignChecks,
        notes,
      };
      if (reasonCode) {
        body.reasonCode = reasonCode;
      }
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        const issueMsg =
          Array.isArray(json.issues) && json.issues.length > 0
            ? json.issues.map((i: { path?: string; message: string }) => i.message).join("; ")
            : null;
        setSubmitError(issueMsg || json.message || `Error ${res.status}`);
        return;
      }
      setSubmitOk({ cig: detail.tender.cig, text: `Recorded transition → ${toStatus}` });
      setLocalReload((n) => n + 1);
      onReviewSaved();
    } catch {
      setSubmitError("Network error submitting review transition");
    } finally {
      setSubmitting(false);
    }
  }

  const tender = detail?.tender;
  const falseBidEvent = detail?.flagEvents.find(
    (f) => f.ruleId === "C1_SOURCE_CONFLICT_DISMISSAL",
  );
  const c1AttrEvent = detail?.flagEvents.find((f) => f.ruleId === "C1_SINGLE_OFFER_ATTR");

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Tender Evidence ${cig}`}
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Drawer Header */}
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-base font-bold text-slate-900">{cig}</h2>
              {tender && (
                <>
                  <span className="rounded bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    {tender.procBucket}
                  </span>
                  <span className="font-mono text-xs text-slate-500">{tender.sourceMonth}</span>
                  {tender.isPnrrPnc && (
                    <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                      PNRR / PNC
                    </span>
                  )}
                  {tender.cupCount > 0 && (
                    <span className="rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                      CUP ×{tender.cupCount} (as-of Nov 2026)
                    </span>
                  )}
                </>
              )}
            </div>
            {tender && (
              <p className="mt-1 text-xs leading-snug text-slate-700">{tender.oggettoLotto}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          {loading && !detail && (
            <div className="py-10 text-center text-slate-500">Loading tender evidence…</div>
          )}
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-rose-800">
              {error}
            </div>
          )}

          {detail && tender && (
            <>
              {/* Key Facts Grid */}
              <section className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-4">
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Lot Value
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
                    {formatEur(tender.importoLotto, true)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Procedure Total
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
                    {formatEur(tender.importoComplessivoGara, true)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Award Amount
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
                    {formatEur(tender.importoAggiudicazione, true)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Bidding Window
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
                    {tender.windowDays !== null ? `${tender.windowDays} days` : "—"}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">Buyer</div>
                  <div className="mt-0.5 font-medium text-slate-900">{tender.buyerName}</div>
                  <div className="font-mono text-[11px] text-slate-500">{tender.buyerKey}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Procedure · Category · Dates
                  </div>
                  <div className="mt-0.5 text-slate-800">
                    {tender.tipoSceltaContraente} ({tender.oggettoPrincipaleContratto})
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    CPV: {tender.codCpv || "—"} · Pub {tender.dataPubblicazione ?? "—"} → Due{" "}
                    {tender.dataScadenzaOfferta ?? "—"}
                  </div>
                </div>
              </section>

              {/* Featured SOURCE_CONFLICT_FALSE_SINGLE_BID Dismissal Callout */}
              {falseBidEvent && (
                <section className="rounded-lg border border-emerald-300 bg-emerald-50/90 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-emerald-900">
                      Source Conflict Detected — False Single-Bid Prevented
                    </h3>
                    <span className="rounded-full border border-emerald-300 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                      0 triage signals
                    </span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-emerald-900">
                    ANAC PCP exported{" "}
                    <code className="rounded bg-white/80 px-1 font-mono">
                      num_imprese_offerenti = {String(falseBidEvent.evidence.num_imprese_offerenti ?? 1)}
                    </code>
                    , which naive single-bid screens flag as a red flag. Appalti Review&apos;s
                    flipped source-of-truth cross-check overruled it using{" "}
                    <code className="rounded bg-white/80 px-1 font-mono">
                      part_offer_count = {String(falseBidEvent.evidence.part_offer_count ?? "—")}
                    </code>{" "}
                    consortium-aware offers and{" "}
                    <code className="rounded bg-white/80 px-1 font-mono">
                      numero_offerte_ammesse = {String(falseBidEvent.evidence.numero_offerte_ammesse ?? "—")}
                    </code>{" "}
                    admitted offers.
                  </p>
                  <p className="mt-1.5 text-[11px] text-emerald-800">
                    {falseBidEvent.benignExplanation}
                  </p>
                </section>
              )}

              {/* Consortium-Aware Offer Breakdown (for competitive tenders with C1 attr) */}
              {c1AttrEvent && (
                <section className="rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-slate-900">
                      C1 Consortium-Aware Offer Breakdown (Base-Rate Attribute)
                    </h3>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(
                        C1_BADGE_DISPLAY[tender.c1ProvenanceBadge]?.tone ?? "slate",
                      )}`}
                    >
                      {C1_BADGE_DISPLAY[tender.c1ProvenanceBadge]?.label ??
                        tender.c1ProvenanceBadge}
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <MetricBox
                      label="part_offer_count (Primary)"
                      value={String(c1AttrEvent.evidence.part_offer_count ?? "—")}
                    />
                    <MetricBox
                      label="part_cf_count (Raw CFs)"
                      value={String(c1AttrEvent.evidence.part_cf_count ?? "—")}
                    />
                    <MetricBox
                      label="n_amm (Corroborating)"
                      value={String(c1AttrEvent.evidence.numero_offerte_ammesse ?? "—")}
                    />
                    <MetricBox
                      label="n_off (Weak 3rd Signal)"
                      value={String(c1AttrEvent.evidence.num_imprese_offerenti ?? "—")}
                    />
                  </div>
                  {tender.c1StructuralTag !== "NONE" && (
                    <div className="mt-2 rounded bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
                      Structural single-bid annotation:{" "}
                      <span className="font-mono font-semibold">{tender.c1StructuralTag}</span>{" "}
                      (excluded from co-occurrence escalation).
                    </div>
                  )}
                </section>
              )}

              {/* D2 NOT_EVALUABLE Notice (never shown as clean!) */}
              {tender.d2RotationStatus === "NOT_EVALUABLE" && (
                <section className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold text-slate-800">
                      Art. 49 Rotation Check — Not Evaluable
                    </h3>
                    <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-600">
                      NOT_EVALUABLE
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">
                    {D2_STATUS_DISPLAY.NOT_EVALUABLE.label}. Treat this as unverified rather than a
                    clean rotation result.
                  </p>
                </section>
              )}

              {/* Buyer D1 Context (vs 2.85% regional base rate) */}
              {detail.buyerD1Pattern && (
                <section className="rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-slate-900">
                      Buyer Art. 50 Near-Cap Pattern vs. {detail.d1RegionalBaseRatePct}% Base Rate
                    </h3>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(
                        detail.buyerD1Pattern.isBuyerBunchingFlagged ? "amber" : "slate",
                      )}`}
                    >
                      {detail.buyerD1Pattern.isBuyerBunchingFlagged
                        ? "D1 Buyer Pattern Flagged"
                        : "Below Buyer Threshold"}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <MetricBox
                      label="Standalone Direct"
                      value={String(detail.buyerD1Pattern.standaloneAwards)}
                    />
                    <MetricBox
                      label="Near-Cap (90–100%)"
                      value={String(detail.buyerD1Pattern.nearCap90Count)}
                    />
                    <MetricBox
                      label="Buyer Near-Cap Share"
                      value={formatPct(detail.buyerD1Pattern.nearCapShare)}
                    />
                    <MetricBox
                      label="vs. Regional Base"
                      value={
                        detail.buyerD1Pattern.ratioVsRegionalBase !== null
                          ? `${detail.buyerD1Pattern.ratioVsRegionalBase}×`
                          : "—"
                      }
                    />
                  </div>
                </section>
              )}

              {/* Indicator Evidence Cards */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Indicator Evidence &amp; Benign Explanations ({detail.flagEvents.length})
                </h3>
                {detail.flagEvents.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-500">
                    No active UI indicators on this tender.
                  </p>
                ) : (
                  detail.flagEvents.map((ev) => (
                    <FlagEventCard key={ev.ruleId} event={ev} onSelectCig={onSelectCig} />
                  ))
                )}
              </section>

              {/* Winners Table */}
              {detail.winners.length > 0 && (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Awarded Suppliers ({detail.winners.length})
                  </h3>
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Supplier</th>
                          <th className="px-3 py-2">Key / Class</th>
                          <th className="px-3 py-2">Role</th>
                          <th className="px-3 py-2">Award ID</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.winners.map((w) => (
                          <tr key={w.id}>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              {w.supplierName}
                              {w.isNaturalPerson && (
                                <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                  PII Masked
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                              {w.supplierKey} ({w.supplierCfClass})
                            </td>
                            <td className="px-3 py-2 text-slate-700">{w.ruolo || "—"}</td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                              {w.idAggiudicazione}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Variants Table */}
              {detail.variants.length > 0 && (
                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Post-Award Variants ({detail.variants.length})
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      Count &amp; motivo only (no cost-overrun amounts in ANAC varianti)
                    </span>
                  </div>
                  <div className="space-y-2">
                    {detail.variants.map((v) => (
                      <div
                        key={v.id}
                        className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-indigo-900">
                          <span>Approved: {v.dataApprovazioneVariante ?? "—"}</span>
                          <span>Award ID: {v.idAggiudicazione}</span>
                        </div>
                        <p className="mt-1 text-slate-800">{v.motivoVariante}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Gated Review Disposition & Append-Only Audit Trail */}
              <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Analyst Review Disposition &amp; Audit Trail
                  </h3>
                  {session.canReadReviews ? (
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${toneClasses(
                        REVIEW_STATUS_DISPLAY[currentStatus].tone,
                      )}`}
                    >
                      Current: {REVIEW_STATUS_DISPLAY[currentStatus].label}
                    </span>
                  ) : (
                    <span className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                      Read-Only (Private Official Reviews)
                    </span>
                  )}
                </div>

                {!session.canWrite ? (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white p-4">
                    <p className="leading-relaxed text-slate-700">
                      Public visitors inspect indicators read-only. Official reviewer dispositions
                      and free-text notes are kept private behind the reviewer passcode. To record
                      triage transitions, benign checklists, and inspect the append-only audit log,
                      start an isolated <strong>Sandbox Session</strong>.
                    </p>
                    <button
                      type="button"
                      onClick={() => void onStartSandbox()}
                      className="mt-3 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      Start Isolated Sandbox Session
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitTransition} className="mt-3 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="review-next-status"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          Next State ({currentStatus} →)
                        </label>
                        <select
                          id="review-next-status"
                          value={toStatus}
                          onChange={(e) => {
                            const next = e.target.value as TargetReviewStatus;
                            setToStatus(next);
                            const codes = REASON_CODES_BY_STATUS[next];
                            setReasonCode(next === "UNDER_REVIEW" ? codes[0] : "");
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          {allowedNext.map((st) => (
                            <option key={st} value={st}>
                              {REVIEW_STATUS_DISPLAY[st].label} ({st})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="review-reason-code"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          Structured Reason Code{" "}
                          {toStatus !== "UNDER_REVIEW" && (
                            <span className="text-rose-600">*</span>
                          )}
                        </label>
                        <select
                          id="review-reason-code"
                          required={toStatus !== "UNDER_REVIEW"}
                          value={reasonCode}
                          onChange={(e) => setReasonCode(e.target.value as ReasonCode | "")}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          <option value="">Select reason code…</option>
                          {reasonOptions.map((code) => (
                            <option key={code} value={code}>
                              {REASON_CODE_LABELS[code]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Benign-Explanation Checklist (Strict Enum IDs) */}
                    <div>
                      <div className="text-[11px] font-semibold text-slate-700">
                        Benign-Explanation Verification Checklist
                      </div>
                      <div className="mt-1.5 grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto rounded-md border border-slate-200 bg-white p-2.5">
                        {BENIGN_CHECK_IDS.map((id) => (
                          <label
                            key={id}
                            className="flex cursor-pointer items-start gap-2 text-[11px] text-slate-700"
                          >
                            <input
                              type="checkbox"
                              checked={benignChecks.includes(id)}
                              onChange={() => toggleBenignCheck(id)}
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <span>{BENIGN_CHECK_LABELS[id]}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="review-notes"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        Reviewer Notes (no personal Codici Fiscali — blocked at write time)
                      </label>
                      <textarea
                        id="review-notes"
                        rows={3}
                        maxLength={2000}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Record factual dossier observations, TED dispatch checks, or Art. 49/50 rationale…"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>

                    {submitError && (
                      <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                        {submitError}
                      </div>
                    )}
                    {submitOk && submitOk.cig === tender.cig && (
                      <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                        {submitOk.text}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        Scope:{" "}
                        <span className="font-mono font-semibold text-slate-700">
                          {session.scopeType}
                        </span>{" "}
                        · Server actor:{" "}
                        <span className="font-mono text-slate-700">{session.actorLabel}</span>
                      </span>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="rounded-md bg-slate-900 px-4 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
                      >
                        {submitting ? "Recording…" : `Record ${toStatus}`}
                      </button>
                    </div>
                  </form>
                )}

                {/* Append-Only Audit Trail */}
                {session.canReadReviews && detail.reviewEvents.length > 0 && (
                  <div className="mt-4 border-t border-slate-200 pt-3">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Append-Only Audit Trail ({detail.reviewEvents.length})
                    </h4>
                    <ol className="mt-2 space-y-2">
                      {detail.reviewEvents.map((ev) => (
                        <li
                          key={ev.id}
                          className="rounded-md border border-slate-200 bg-white p-2.5 text-[11px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-mono font-semibold text-slate-900">
                              {ev.fromStatus ?? "NEW"} → {ev.toStatus}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {new Date(ev.createdAt).toLocaleString()} · {ev.actorLabel} ({ev.actorMode})
                            </span>
                          </div>
                          {ev.snapshotId && (
                            <div
                              className="mt-0.5 font-mono text-[10px] text-slate-400"
                              title="Data snapshot and rule version this disposition was made against"
                            >
                              judged on {ev.snapshotId} · {ev.ruleVersion}
                            </div>
                          )}
                          {ev.reasonCode && (
                            <div className="mt-1 font-medium text-slate-700">
                              {REASON_CODE_LABELS[ev.reasonCode as ReasonCode] ?? ev.reasonCode}
                            </div>
                          )}
                          {ev.benignChecks.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {ev.benignChecks.map((cid) => (
                                <span
                                  key={cid}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                                >
                                  ✓ {cid}
                                </span>
                              ))}
                            </div>
                          )}
                          {ev.notes && <p className="mt-1 text-slate-600">{ev.notes}</p>}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

function MetricBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2">
      <div className="text-[10px] text-slate-500">{label}</div>
      <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900">{value}</div>
    </div>
  );
}

function FlagEventCard({
  event,
  onSelectCig,
}: {
  event: FlagEventDto;
  onSelectCig: (cig: string) => void;
}) {
  const spec = RULE_DISPLAY[event.ruleId] ?? {
    label: event.ruleId,
    shortLabel: event.ruleId,
    tone: "slate" as const,
    description: "",
  };
  const ev = event.evidence;
  const lotCigs = Array.isArray(ev.lot_cigs)
    ? ev.lot_cigs.filter((x): x is string => typeof x === "string")
    : [];
  const prevCig = typeof ev.previous_cig === "string" ? ev.previous_cig : null;
  const repCig = typeof ev.representative_cig === "string" ? ev.representative_cig : null;
  const c3Tier = typeof ev.below_30d_tier === "string" ? ev.below_30d_tier : null;

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${toneClasses(spec.tone)}`}
          >
            {spec.label}
          </span>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
            {event.uiRole}
          </span>
          {c3Tier && c3Tier !== "NONE" && C3_TIER_DISPLAY[c3Tier] && (
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${toneClasses(
                C3_TIER_DISPLAY[c3Tier].tone,
              )}`}
            >
              {C3_TIER_DISPLAY[c3Tier].label}
            </span>
          )}
        </div>
      </div>

      <div className="mt-1.5 text-[11px] font-medium text-slate-600">{event.statutoryRef}</div>

      {/* Key structured evidence entries */}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 rounded bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-800">
        {Object.entries(ev)
          .filter(([k]) => k !== "lot_cigs")
          .map(([k, v]) => (
            <span key={k}>
              <span className="text-slate-500">{k}:</span>{" "}
              {v === null || v === undefined ? "—" : String(v)}
            </span>
          ))}
      </div>

      {/* Clickable cross-links (previous D2 CIG or C3 procedure lot CIGs) */}
      {prevCig && (
        <div className="mt-2 flex items-center gap-1.5 text-[11px]">
          <span className="text-slate-500">Preceding procedure CIG:</span>
          <button
            type="button"
            onClick={() => onSelectCig(prevCig)}
            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-800 hover:bg-slate-100"
          >
            {prevCig}
          </button>
        </div>
      )}

      {repCig && event.ruleId === "C3_PROCEDURE_LOT_REF" && (
        <div className="mt-2 flex items-center gap-1.5 text-[11px]">
          <span className="text-slate-500">Lead scored CIG:</span>
          <button
            type="button"
            onClick={() => onSelectCig(repCig)}
            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-800 hover:bg-slate-100"
          >
            {repCig}
          </button>
        </div>
      )}

      {lotCigs.length > 1 && (
        <div className="mt-2">
          <div className="text-[11px] text-slate-500">
            Procedure lots ({lotCigs.length} total, scored once at procedure level):
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {lotCigs.slice(0, 16).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onSelectCig(c)}
                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:bg-slate-200"
              >
                {c}
              </button>
            ))}
            {lotCigs.length > 16 && (
              <span className="px-1 text-[10px] text-slate-500">
                +{lotCigs.length - 16} more lots
              </span>
            )}
          </div>
        </div>
      )}

      <div className="mt-2.5 border-t border-slate-100 pt-2 text-[11px] leading-relaxed text-slate-600">
        <span className="font-semibold text-slate-700">Primary benign explanation:</span>{" "}
        {event.benignExplanation}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px]">
        <a
          href={methodologyUrlFor(event.ruleId)}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-indigo-700 underline-offset-2 hover:underline"
        >
          Methodology ↗
        </a>
        <a
          href={`${CORRECTIONS_URL}${encodeURIComponent(event.cig)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-slate-600 underline-offset-2 hover:underline"
        >
          Report a data error or correction ↗
        </a>
        <span className="text-slate-400">Audit cue from public data — not a finding of wrongdoing.</span>
      </div>
    </div>
  );
}
