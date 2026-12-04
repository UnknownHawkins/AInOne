# AInOne — Error Handling & Resilience

> Verified against `apps/api/src/gateway.js` (`GatewayError`) and `apps/api/src/server.js` (`safeError`).

## 1. Error Class & Normalized Envelope
AInOne uses `GatewayError` (`apps/api/src/gateway.js`) across validation, auth, database ownership, and upstream gateway failures:
- Fields: `code`, `message`, `status` (HTTP status), `retryable`, `retryAfterMs`, `gateway`.
- Serialized via `safeError(error)` in `server.js`:

```json
{
  "error": {
    "code": "GATEWAY_RATE_LIMITED",
    "message": "Human-readable safe error message."
  }
}
```

- **Zero Leakage**: Non-`GatewayError` exceptions are masked behind `'INTERNAL_ERROR'` / `'The server could not process this request.'`. Stack traces, file paths, SQLite errors, and upstream API keys are never returned to clients.

## 2. HTTP Status Code Coverage
- `200` / `201`: Success / resource created
- `400`: `INVALID_JSON`, `MESSAGE_REQUIRED`, `INVALID_ROUTING_MODE`, `INVALID_ROUTING_PROFILE`, `INVALID_GATEWAY`, `INVALID_TITLE`, `INVALID_EMAIL`, `INVALID_PASSWORD`
- `401`: `UNAUTHORIZED` (missing, invalid, or expired bearer/session token)
- `403`: Registration disabled (`REGISTRATION_DISABLED`)
- `404`: `NOT_FOUND` (missing route, static file, or unowned conversation)
- `409`: Duplicate account registration (`EMAIL_EXISTS`)
- `413`: `REQUEST_TOO_LARGE` / `MESSAGE_TOO_LONG`
- `429`: `RATE_LIMITED` / `GATEWAY_RATE_LIMITED` (includes `Retry-After` header)
- `500` / `502` / `503` / `504`: `INTERNAL_ERROR`, `GATEWAY_UNAVAILABLE`, `GATEWAY_TIMEOUT`, `UPSTREAM_ERROR`

## 3. Retries, Fallback & Graceful Degradation
- **Bounded Retries**: `BaseGatewayAdapter` retries transient `429`/`5xx`/network errors up to `AI_MAX_RETRIES` (0–3, default `2`) with bounded backoff, respecting `Retry-After` headers.
- **Pre-Stream Fallback Guard**: If `allowFallback: true` is requested and the primary gateway fails *before* any `delta` or `tool_calls` chunk is emitted, `server.js` can fall back to another non-experimental enabled gateway. Once streaming tokens begin, fallback is blocked to prevent corrupted output.
- **Usage & SSE Resilience**: Failed or cancelled streams still persist final message status (`failed` / `cancelled`) and `usage_events` telemetry without destroying prior conversation history.
