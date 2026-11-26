"use client";

import { useState } from "react";
import type { AuthMode, ScopeType } from "@/lib/auth";

export interface ClientSessionState {
  mode: AuthMode;
  canWrite: boolean;
  canReadReviews: boolean;
  scopeType: ScopeType;
  actorLabel: string;
  passcodeConfigured: boolean;
}

interface SessionControlsProps {
  session: ClientSessionState;
  onSessionChange: (next: ClientSessionState) => void;
}

export function SessionControls({ session, onSessionChange }: SessionControlsProps) {
  const [busy, setBusy] = useState(false);
  const [showPasscodeModal, setShowPasscodeModal] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function startSandbox() {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "sandbox" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message ?? "Could not start sandbox session");
        return;
      }
      onSessionChange(data as ClientSessionState);
    } catch {
      setErrorMsg("Network error starting sandbox session");
    } finally {
      setBusy(false);
    }
  }

  async function submitPasscode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "passcode", passcode: passcodeInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message ?? "Passcode login failed");
        return;
      }
      setPasscodeInput("");
      setShowPasscodeModal(false);
      onSessionChange(data as ClientSessionState);
    } catch {
      setErrorMsg("Network error authenticating");
    } finally {
      setBusy(false);
    }
  }

  async function lockReadOnly() {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/session", { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        onSessionChange(data as ClientSessionState);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {session.mode === "READ_ONLY" && (
        <>
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700"
            title="Public visitors inspect read-only; official reviewer dispositions and notes remain private."
          >
            <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
            Public Read-Only
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={startSandbox}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? "Starting…" : "Start Sandbox"}
          </button>
          {session.passcodeConfigured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setErrorMsg(null);
                setShowPasscodeModal(true);
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              Reviewer Login
            </button>
          )}
        </>
      )}

      {session.mode === "SANDBOX" && (
        <>
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-800"
            title="Isolated per-session cookie writeback (max 100 events, 7-day retention; never modifies official reviews)."
          >
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-600" />
            Sandbox Writeback (Isolated)
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={lockReadOnly}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            Exit Sandbox
          </button>
        </>
      )}

      {session.mode === "PASSCODE" && (
        <>
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800"
            title="Authenticated official reviewer session (7-day signed cookie)."
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            Official Reviewer
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={lockReadOnly}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            Lock Session
          </button>
        </>
      )}

      {errorMsg && !showPasscodeModal && (
        <span className="text-xs font-medium text-rose-700">{errorMsg}</span>
      )}

      {showPasscodeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reviewer-login-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="reviewer-login-title" className="text-base font-semibold text-slate-900">
              Official Reviewer Passcode
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Official dispositions and reviewer notes are private to authenticated reviewers. For
              public demos or testing, use <strong>Sandbox Writeback</strong> instead.
            </p>
            <form onSubmit={submitPasscode} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="reviewer-passcode-input"
                  className="block text-xs font-medium text-slate-700"
                >
                  Passcode
                </label>
                <input
                  id="reviewer-passcode-input"
                  type="password"
                  required
                  autoFocus
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  placeholder="Enter reviewer passcode"
                />
              </div>
              {errorMsg && (
                <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {errorMsg}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowPasscodeModal(false);
                    setPasscodeInput("");
                    setErrorMsg(null);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || passcodeInput.length === 0}
                  className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy ? "Verifying…" : "Unlock Official Scope"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
