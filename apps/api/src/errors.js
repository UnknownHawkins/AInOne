/**
 * Centralized application error with safe HTTP status and machine-readable code.
 */
export class AppError extends Error {
  constructor(code, message, { status = 500, retryable = false, retryAfterSec = null, details = undefined } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfterSec = retryAfterSec;
    this.details = details;
  }
}
