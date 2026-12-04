# AInOne — System Architecture

> Reflects the verified codebase in `apps/api/src/*`, `apps/web/src/*`, `migrations/*`, and `infrastructure/*`.

## 1. High-Level System Diagram

```text
+-------------------------------------------------------------------+
| Browser Client (apps/web/src/)                                    |
| Vanilla ES Modules + CSS Design System (Dark/Light, 3-col shell)  |
| - State: store.js (sessionStorage token, localStorage UI prefs)   |
| - Views: Chat, AI Agents, Model Library, Usage & Health, Settings |
+---------------------------------+---------------------------------+
                                  | HTTPS / HTTP (Bearer token + JSON + SSE)
                                  v
+-------------------------------------------------------------------+
| AInOne HTTP API (apps/api/src/server.js, Node.js >=22.22.2)      |
| - Security headers (nosniff, DENY, no-referrer)                   |
| - Sliding-window RateLimiter (rateLimit.js)                       |
| - Auth middleware (local token / scrypt + SHA-256 sessions)       |
| - Static asset server (WEB_ROOT)                                  |
+----------------+--------------------------------+-----------------+
                 |                                |
                 v                                v
+--------------------------------+   +------------------------------+
| Core Services                  |   | Persistence (database.js)    |
| - context.js (token-budgeted)  |   | - node:sqlite (ainone.sqlite)|
| - usage.js (provider/estimated)|   | - Auto migrations (001, 002) |
| - logger.js (secret redaction) |   +------------------------------+
| - gateway.js (GatewayManager)  |
+--------+---------------+-------+
         |               |
         v               v
+----------------+  +---------------------------------------+
| OmniRoute      |  | FreeLLMAPI (Experimental / Loopback)  |
| :20128/v1      |  | :3001/v1 (disabled by default)        |
| (Primary)      |  | Strict localhost-only enforcement     |
+----------------+  +---------------------------------------+
```

## 2. Core Data & Request Flows

### Client -> API -> Services -> Database Flow
1. **Browser** sends authenticated JSON requests (`Authorization: Bearer <token>`) to `/api/*`.
2. **`server.js`** applies `SECURITY_HEADERS`, checks `RateLimiter` (`AI_RATE_LIMIT_RPM`), authenticates via `safeTokenEquals` (local dev token) or `user_sessions` (SHA-256 hash lookup), and validates input payloads.
3. **Chat / Stream Route** (`/api/conversations/:id/stream`):
   - Verifies conversation ownership (`ownConversation`).
   - Checks `clientRequestId` idempotency to prevent duplicate submissions.
   - Persists the user message and a `streaming` assistant placeholder in SQLite.
   - Calls `buildConversationContext()` (`apps/api/src/context.js`) to assemble a token-budgeted message slice from SQLite.
   - Calls `GatewayManager.resolve()` -> `OmniRouteAdapter` or `FreeLLMAPIAdapter`.
   - Streams SSE chunks (`delta`, `tool_calls`, `done`, `error`) back to the client while normalizing token usage (`usage.js`) and persisting final message + `usage_events` rows.

### State Management Flow (Frontend)
- **Server-authoritative state**: Conversations, messages, model catalog, gateways, routing preferences (`GET/PUT /api/preferences`), and usage telemetry.
- **Browser state (`store.js`)**:
  - `sessionStorage['ainone-token']`: Active bearer/session token.
  - `localStorage['ainone-ui-prefs-v1']`: Theme (`dark`/`light`/`system`), panel collapse state, favorite models, recent models, and local project tags.

### Authentication Flow
1. **Local Developer Token**: `AINONE_LOCAL_AUTH_TOKEN` validated with `crypto.timingSafeEqual` (`safeTokenEquals` in `auth.js`).
2. **Account Registration / Login**: Passwords hashed with `crypto.scryptSync` (16-byte random salt, 64-byte key). Sessions issue `ainone_<48-hex>` tokens stored as SHA-256 hashes in `user_sessions` with 7-day expiry.

### File Attachment Flow
- Users select or drag-and-drop files in the composer (`apps/web/src/app.js`, 512 KB cap per file).
- Text/code files are read via `File.text()` and appended as fenced blocks to the outgoing prompt.
- Image files generate local object-URL previews and forward filename/size metadata (binary multimodal upload is not yet supported by `/stream`).

### Real-Time Communication Flow (SSE)
- Backend `streamChat()` opens an upstream `fetch` stream with `AbortController` tied to `AI_REQUEST_TIMEOUT_MS` and `res.once('close', ...)`.
- `createSseParser()` in `ui-logic.js` parses LF/CRLF SSE frames across arbitrary TCP chunk boundaries.
- Pre-stream fallback (`allowFallback: true`) only triggers before any token/tool-call is emitted to the client.

### Third-Party Gateway Integrations
- **OmniRoute** (`infrastructure/ai-gateways/omniroute/`, port `20128`): Primary multi-provider gateway. Supports `HEAD /v1/models`, `GET /v1/models/health`, and `auto/*` routing strategies (`auto`, `auto/fast`, `auto/smart`, `auto/lkgp`, `auto/coding`).
- **FreeLLMAPI** (`infrastructure/ai-gateways/freellmapi/`, port `3001`): Optional single-user local experimental gateway. Enforced to loopback URLs in `config.js` unless `FREELLMAPI_ALLOW_NON_LOOPBACK=true`.

## 3. Tech Stack, Scalability & Operations
- **Runtime**: Zero-dependency Node.js `>=22.22.2` ESM (`node:http`, `node:sqlite`, `node:crypto`, `node:test`).
- **Frontend**: Vanilla ES Modules + CSS Custom Properties (`apps/web/src/`). No build step required.
- **Caching**: Model catalog cached in SQLite `ai_models` table via `POST /api/gateways/sync`; static UI served from disk.
- **Monitoring & Logging**: Structured console logger (`logger.js`) with regex + literal secret redaction; `/health` and `/api/usage` telemetry endpoints.
- **Deployment & Scaling**: Currently single-node local-first SQLite architecture. Scaling to multi-tenant cloud requires migrating SQLite -> PostgreSQL, in-memory `RateLimiter` -> Redis, and adding background job queues for async agent runs.
