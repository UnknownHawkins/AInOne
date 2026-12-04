# AInOne — Security Architecture & Controls

> Verified against `apps/api/src/{auth,config,logger,rateLimit,server,gateway}.js`.

## 1. Authentication (`apps/api/src/auth.js`, `server.js`)
- **Mandatory Bearer Auth**: All `/api/*` endpoints (except `/api/auth/login` and `/api/auth/register`) require `Authorization: Bearer <token>`. Startup fails if `AINONE_LOCAL_AUTH_TOKEN` is missing or `< 16` characters.
- **Timing-Safe Comparison**: `safeTokenEquals()` uses `crypto.timingSafeEqual` for local developer token verification.
- **Password Hashing**: User accounts use `crypto.scryptSync(password, random16ByteSalt, 64)` stored as `scrypt:<salt>:<hex>`.
- **Session Management**: `createSessionToken()` issues `ainone_<48-hex>` tokens; only their SHA-256 hash (`hashToken()`) is persisted in `user_sessions` with 7-day expiration and `POST /api/auth/logout` revocation.

## 2. Authorization & Tenant Isolation
- **Resource Ownership**: `ownConversation(db, userId, id)` in `server.js` enforces that every conversation, message, and usage query is scoped to the authenticated `userId`.
- **Roles**: `users.role` supports `admin` (local-developer) and `member` (registered users).

## 3. Input, XSS & Injection Security
- **Payload Limits**: `readJsonBody()` enforces `AI_MAX_REQUEST_BYTES` (default 1 MB, 413 on overflow) and `validateChatInput()` caps messages at 100,000 characters and validates enums (`routingMode`, `routingProfile`, `tools`, `clientRequestId`).
- **SQL Injection Prevention**: Every SQLite query in `database.js` uses parameterized prepared statements (`db.prepare(...).get/all/run(...)`).
- **XSS Prevention**: Browser rendering (`ui-logic.js`, `markdown.js`) runs all untrusted text and Markdown through `escapeHtml()` before DOM insertion; Markdown links allow `http://` and `https://` only.
- **Path Traversal Prevention**: `serveStatic()` in `server.js` uses `basename(path)` against `WEB_ROOT` and restricts extensions to `.html`, `.js`, `.css`.

## 4. API, Secrets & Infrastructure Security
- **Rate Limiting**: `RateLimiter` (`rateLimit.js`) applies a per-token/IP sliding window (`AI_RATE_LIMIT_RPM=120`, returning `429` + `Retry-After`).
- **Secret Isolation & Redaction**: Gateway keys (`OMNIROUTE_API_KEY`, `FREELLMAPI_API_KEY`) live only in `.env` (gitignored) and are never sent to the browser. `logger.js` redacts known secrets and `Bearer` / `sk-*` / `omni-*` / `freellmapi-*` patterns.
- **FreeLLMAPI Loopback Enforcement**: `config.js` blocks non-loopback `FREELLMAPI_BASE_URL` when enabled unless `FREELLMAPI_ALLOW_NON_LOOPBACK=true`, and `GatewayManager.fallbackCandidate()` never auto-falls back to experimental gateways.
- **Security Headers**: Every HTTP response sets `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, and `cache-control: no-store` on JSON.

## 5. Production Hardening Gaps (For Multi-Tenant Cloud Deployment)
- **Not yet implemented** (out of scope for local-first foundation): OAuth 2.0 / MFA, TLS termination (use reverse proxy/Caddy/Nginx in front of port `8787`), Redis-backed distributed rate limiting, and explicit `Content-Security-Policy` / `CORS` allowlist headers.
