import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { PiiLeakError } from "./pii-guard";
import type { ReviewStatus } from "./review-workflow";

export class TenderNotFoundError extends Error {
  readonly cig: string;
  constructor(cig: string) {
    super(`Tender CIG "${cig}" not found in the Lombardia 2024 snapshot`);
    this.name = "TenderNotFoundError";
    this.cig = cig;
  }
}

export class TransitionConflictError extends Error {
  readonly fromStatus: ReviewStatus;
  readonly toStatus: ReviewStatus;
  readonly allowedNext: readonly string[];

  constructor(fromStatus: ReviewStatus, toStatus: ReviewStatus, allowedNext: readonly string[]) {
    super(
      `Invalid review transition ${fromStatus} -> ${toStatus}. Allowed next states: ${allowedNext.join(", ")}`,
    );
    this.name = "TransitionConflictError";
    this.fromStatus = fromStatus;
    this.toStatus = toStatus;
    this.allowedNext = allowedNext;
  }
}

export class ConcurrentModificationError extends Error {
  readonly cig: string;
  constructor(cig: string) {
    super(
      `Concurrent review update detected for CIG "${cig}". Refresh the latest review state and retry.`,
    );
    this.name = "ConcurrentModificationError";
    this.cig = cig;
  }
}

export class DomainValidationError extends Error {
  readonly field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = "DomainValidationError";
    this.field = field;
  }
}

export class PayloadTooLargeError extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`Request body exceeds the ${maxBytes}-byte limit`);
    this.name = "PayloadTooLargeError";
    this.maxBytes = maxBytes;
  }
}

export class SandboxQuotaError extends Error {
  readonly maxEvents: number;
  readonly quotaScope: "SESSION" | "GLOBAL";
  constructor(maxEvents: number, quotaScope: "SESSION" | "GLOBAL" = "SESSION") {
    super(
      quotaScope === "GLOBAL"
        ? `The public sandbox is full (${maxEvents} audit events across all sandbox sessions). Sandbox rows expire after 7 days; please try again later.`
        : `Sandbox session reached its limit of ${maxEvents} audit events. Start a new sandbox session or use reviewer passcode mode.`,
    );
    this.name = "SandboxQuotaError";
    this.maxEvents = maxEvents;
    this.quotaScope = quotaScope;
  }
}

export class PrivacyWithheldError extends Error {
  readonly cig: string;
  constructor(cig: string) {
    super(
      `Indicators for tender ${cig} are withheld from the public view because it was awarded to a pseudonymised natural person (GDPR Recital 26). Official reviewers can access it.`,
    );
    this.name = "PrivacyWithheldError";
    this.cig = cig;
  }
}

export function isPrismaUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof PayloadTooLargeError) {
    return NextResponse.json(
      {
        error: "PAYLOAD_TOO_LARGE",
        message: err.message,
        maxBytes: err.maxBytes,
      },
      { status: 413 },
    );
  }

  if (err instanceof SandboxQuotaError) {
    return NextResponse.json(
      {
        error: err.quotaScope === "GLOBAL" ? "SANDBOX_GLOBAL_QUOTA_EXCEEDED" : "SANDBOX_QUOTA_EXCEEDED",
        message: err.message,
        maxEvents: err.maxEvents,
      },
      { status: 429, headers: { "Cache-Control": "private, no-store", "Retry-After": "3600" } },
    );
  }

  if (err instanceof PrivacyWithheldError) {
    return NextResponse.json(
      { error: "PRIVACY_WITHHELD", message: err.message },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: "Request validation failed",
        issues: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }

  if (err instanceof DomainValidationError) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: err.message,
        issues: err.field ? [{ path: err.field, message: err.message }] : [],
      },
      { status: 400 },
    );
  }

  if (err instanceof TenderNotFoundError) {
    return NextResponse.json(
      {
        error: "NOT_FOUND",
        message: err.message,
        cig: err.cig,
      },
      { status: 404 },
    );
  }

  if (err instanceof TransitionConflictError) {
    return NextResponse.json(
      {
        error: "INVALID_TRANSITION",
        message: err.message,
        fromStatus: err.fromStatus,
        toStatus: err.toStatus,
        allowedNext: err.allowedNext,
      },
      { status: 409 },
    );
  }

  if (err instanceof ConcurrentModificationError || isPrismaUniqueConstraintError(err)) {
    return NextResponse.json(
      {
        error: "CONCURRENT_MODIFICATION",
        message:
          err instanceof ConcurrentModificationError
            ? err.message
            : "Concurrent write conflict detected. Refresh the latest state and retry.",
      },
      { status: 409 },
    );
  }

  if (err instanceof PiiLeakError) {
    return NextResponse.json(
      {
        error: "PII_SAFETY_BLOCK",
        message: err.message,
      },
      { status: 500 },
    );
  }

  console.error("[appalti-review API error]", err);
  return NextResponse.json(
    {
      error: "INTERNAL_ERROR",
      message: "Unexpected server error",
    },
    { status: 500 },
  );
}
