import { Suspense } from "react";
import { WorkbenchClient } from "@/components/WorkbenchClient";

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-7xl px-6 py-12 text-sm text-slate-500">
          Loading Appalti Review workbench…
        </main>
      }
    >
      <WorkbenchClient />
    </Suspense>
  );
}
