/** Typed engine errors (Epic 02 "Error model"). Every code has user copy in Epic 15. */
export type ErrorCode =
  | "INPUT_INVALID"
  | "SOURCE_NOT_FOUND"
  | "SOURCE_AUTH_REQUIRED"
  | "GITHUB_RATE_LIMITED"
  | "GITHUB_APP_NOT_INSTALLED"
  | "GITHUB_ERROR"
  | "GIT_MISSING"
  | "GIT_FAILED"
  | "CHANGE_EMPTY"
  | "CHANGE_TOO_LARGE"
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_NOT_INSTALLED"
  | "PROVIDER_AUTH_FAILED"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_OVERLOADED"
  | "PROVIDER_FAILED"
  | "MODEL_OUTPUT_INVALID"
  | "MODEL_CONTEXT_EXCEEDED"
  | "STORE_UNAVAILABLE"
  | "CANCELLED";

export class EngineError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(
    code: ErrorCode,
    message: string,
    opts: { hint?: string; details?: unknown; cause?: unknown } = {},
  ) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "EngineError";
    this.code = code;
    if (opts.hint !== undefined) this.hint = opts.hint;
    if (opts.details !== undefined) this.details = opts.details;
  }
}

export function isEngineError(e: unknown, code?: ErrorCode): e is EngineError {
  return e instanceof EngineError && (code === undefined || e.code === code);
}
