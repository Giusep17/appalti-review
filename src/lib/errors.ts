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

export class DomainValidationError extends Error {
  readonly field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = "DomainValidationError";
    this.field = field;
  }
}

export function handleApiError(err: unknown): NextResponse {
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
