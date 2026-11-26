import { ANALYTIC_CUTOFF_LABEL, ANAC_LICENCE, CUP_TAG_AS_OF_DATE } from "@/lib/constants";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
        Appalti Review — Lombardia 2024 Triage Workbench
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        Backend API (M4) active. Operational 4-view UI is implemented in M5.
      </p>
      <dl className="mt-6 grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-white p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="font-medium text-slate-500">Analytic Cut-Off</dt>
          <dd className="mt-1 text-slate-900">{ANALYTIC_CUTOFF_LABEL}</dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">CUP Tag Provenance</dt>
          <dd className="mt-1 text-slate-900">{CUP_TAG_AS_OF_DATE} (tag only)</dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">Data Licence</dt>
          <dd className="mt-1 text-slate-900">{ANAC_LICENCE}</dd>
        </div>
      </dl>
    </main>
  );
}
