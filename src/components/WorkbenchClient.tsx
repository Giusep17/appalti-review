"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ANAC_ATTRIBUTION,
  ANAC_LICENCE,
  CORRECTIONS_URL,
  CUP_TAG_AS_OF_DATE,
  METHODOLOGY_URL,
  REPO_URL,
} from "@/lib/constants";
import { BuyerPatternsView } from "./BuyerPatternsView";
import { LineageView } from "./LineageView";
import { SessionControls, type ClientSessionState } from "./SessionControls";
import { TenderEvidenceDrawer } from "./TenderEvidenceDrawer";
import {
  DEFAULT_QUEUE_FILTERS,
  TriageQueueView,
  type QueueFilterState,
} from "./TriageQueueView";

type PrimaryTab = "queue" | "buyers" | "lineage";

const INITIAL_SESSION: ClientSessionState = {
  mode: "READ_ONLY",
  canWrite: false,
  canReadReviews: false,
  scopeType: "none",
  actorLabel: "public-readonly",
  passcodeConfigured: false,
};

export function WorkbenchClient() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<PrimaryTab>("queue");
  const [session, setSession] = useState<ClientSessionState>(INITIAL_SESSION);
  const [queueFilters, setQueueFilters] = useState<QueueFilterState>(DEFAULT_QUEUE_FILTERS);
  const [selectedCig, setSelectedCig] = useState<string | null>(() => {
    const paramCig = searchParams.get("cig");
    return paramCig ? paramCig.trim().toUpperCase() : null;
  });
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/session", { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<ClientSessionState>) : null))
      .then((json) => {
        if (json) setSession(json);
      })
      .catch(() => {
        // Ignore abort / network errors on initial read-only session probe
      });
    return () => controller.abort();
  }, []);

  const handleSelectCig = useCallback(
    (cig: string) => {
      const norm = cig.trim().toUpperCase();
      setSelectedCig(norm);
      const next = new URLSearchParams(searchParams.toString());
      next.set("cig", norm);
      router.replace(`/?${next.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const handleCloseDrawer = useCallback(() => {
    setSelectedCig(null);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("cig");
    const qs = next.toString();
    router.replace(qs ? `/?${qs}` : "/", { scroll: false });
  }, [router, searchParams]);

  const handleFilterQueueByBuyer = useCallback((buyerKey: string) => {
    setQueueFilters({
      ...DEFAULT_QUEUE_FILTERS,
      buyerKey,
      page: 1,
    });
    setActiveTab("queue");
  }, []);

  const handleStartSandboxFromDrawer = useCallback(async () => {
    const res = await fetch("/api/auth/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "sandbox" }),
    });
    if (res.ok) {
      const next = (await res.json()) as ClientSessionState;
      setSession(next);
      setRefreshNonce((n) => n + 1);
    }
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Institutional Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 font-mono text-xs font-bold tracking-tight text-white">
                AR
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-base font-bold tracking-tight text-slate-900">
                    Appalti Review
                  </h1>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                    Lombardia 2024 · Non-Health
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Public-Procurement Integrity Triage Workbench · Objective audit cues, never
                  allegations of wrongdoing
                </p>
              </div>
            </div>

            <SessionControls
              session={session}
              onSessionChange={(next) => {
                setSession(next);
                setRefreshNonce((n) => n + 1);
              }}
            />
          </div>

          {/* Primary Navigation Tabs + Provenance Strip */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
            <nav aria-label="Workbench views" className="flex flex-wrap items-center gap-1">
              <TabButton
                active={activeTab === "queue"}
                onClick={() => setActiveTab("queue")}
                label="1. Triage Queue"
              />
              <TabButton
                active={activeTab === "buyers"}
                onClick={() => setActiveTab("buyers")}
                label="2. Buyer–Supplier Patterns"
              />
              <TabButton
                active={activeTab === "lineage"}
                onClick={() => setActiveTab("lineage")}
                label="3. Snapshot & Lineage"
              />
            </nav>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span className="font-mono">Analytic Base: Jan 2026</span>
              <span>·</span>
              <span
                className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-800"
                title="CUP tags come from the Nov 2026 file and are strictly separated from the frozen Jan 2026 analytic base."
              >
                CUP Tags: {CUP_TAG_AS_OF_DATE}
              </span>
              <span>·</span>
              <span>{ANAC_LICENCE}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        {activeTab === "queue" && (
          <TriageQueueView
            filters={queueFilters}
            onFiltersChange={setQueueFilters}
            session={session}
            refreshNonce={refreshNonce}
            onSelectCig={handleSelectCig}
          />
        )}
        {activeTab === "buyers" && (
          <BuyerPatternsView
            onSelectCig={handleSelectCig}
            onFilterQueueByBuyer={handleFilterQueueByBuyer}
            sessionView={session.canReadReviews}
          />
        )}
        {activeTab === "lineage" && <LineageView />}
      </main>

      {/* CC BY-SA 4.0 attribution, corrections channel, and disclaimer */}
      <footer className="mx-auto max-w-7xl px-4 pb-8 sm:px-6">
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-[11px] leading-relaxed text-slate-600">
          <p>
            <span className="font-semibold text-slate-800">Data:</span> {ANAC_ATTRIBUTION.creator} ·{" "}
            <a
              href={ANAC_ATTRIBUTION.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-700 underline-offset-2 hover:underline"
            >
              dati.anticorruzione.it/opendata
            </a>{" "}
            · licensed{" "}
            <a
              href={ANAC_ATTRIBUTION.licenceUrl}
              target="_blank"
              rel="license noopener noreferrer"
              className="text-indigo-700 underline-offset-2 hover:underline"
            >
              {ANAC_ATTRIBUTION.licenceName}
            </a>
            .
          </p>
          <p className="mt-1">
            <span className="font-semibold text-slate-800">Changes made:</span>{" "}
            {ANAC_ATTRIBUTION.modifications.join("; ")}. {ANAC_ATTRIBUTION.derivedLicenceNotice}
          </p>
          <p className="mt-1">
            <a
              href={METHODOLOGY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-700 underline-offset-2 hover:underline"
            >
              Methodology
            </a>{" "}
            ·{" "}
            <a
              href={CORRECTIONS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-700 underline-offset-2 hover:underline"
            >
              Report a data error or request a correction
            </a>{" "}
            ·{" "}
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-700 underline-offset-2 hover:underline"
            >
              Source code (MIT)
            </a>
          </p>
        </div>
      </footer>

      {/* View 4: Slide-Over Tender Evidence Drawer */}
      <TenderEvidenceDrawer
        cig={selectedCig}
        session={session}
        onClose={handleCloseDrawer}
        onSelectCig={handleSelectCig}
        onStartSandbox={handleStartSandboxFromDrawer}
        onReviewSaved={() => setRefreshNonce((n) => n + 1)}
      />
    </div>
  );
}

function TabButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
        active
          ? "bg-slate-900 text-white shadow-2xs"
          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      }`}
    >
      {label}
    </button>
  );
}
