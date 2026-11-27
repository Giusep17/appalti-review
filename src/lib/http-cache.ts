import type { AuthContext } from "./auth";

/**
 * Anonymous read-only responses contain only public, PII-masked analytic data and are
 * identical for every anonymous caller, so the CDN may cache them. Any response for a
 * sandbox or reviewer session carries review overlays (or reviewer-only rows) and must
 * never be stored by a shared cache. Session clients also request a distinct URL
 * (`view=session`) so a CDN that ignores `Vary` can never serve them a public entry.
 */
export const PUBLIC_CACHE_CONTROL = "public, s-maxage=3600, stale-while-revalidate=86400";
export const PRIVATE_CACHE_CONTROL = "private, no-store";
export const CACHE_VARY = "Cookie, x-reviewer-passcode";

export function cacheHeadersFor(auth: Pick<AuthContext, "mode">): Record<string, string> {
  return {
    "Cache-Control": auth.mode === "READ_ONLY" ? PUBLIC_CACHE_CONTROL : PRIVATE_CACHE_CONTROL,
    Vary: CACHE_VARY,
  };
}
