# AInOne

Local-first unified AI gateway workspace and web IDE integrating **OmniRoute** (primary gateway) and **FreeLLMAPI** (local-only experimental gateway) behind a single normalized Node.js API, SQLite persistence layer, and zero-build Vanilla JS frontend.

---

## Key Capabilities

- **Unified Gateway Abstraction** (`apps/api/src/gateway.js`): Normalized adapter layer for **OmniRoute** (`http://localhost:20128/v1`) and **FreeLLMAPI** (`http://localhost:3001/v1`) with bounded retries, pre-stream fallback guarding, and normalized error handling (`apps/api/src/errors.js`).
- **Model Routing Profiles**: Supports `manual` model selection and `automatic` routing profiles (`balanced`, `fast`, `intelligence`, `reliability`, `coding`) mapped to each gateway's native strategy (`auto/*` for OmniRoute, `auto:*` for FreeLLMAPI).
- **SSE Chat Streaming & Context Builder** (`apps/api/src/server.js`, `apps/api/src/context.js`): Chunk-safe Server-Sent Events (SSE) streaming, client disconnect cancellation (`AbortController`), idempotency via `clientRequestId`, and token-budget-aware conversation context truncation.
- **Authentication, RBAC & Security** (`apps/api/src/auth.js`, `apps/api/src/clerk.js`, `apps/api/src/rateLimit.js`, `apps/api/src/logger.js`):
  - **Clerk RS256 JWT verification** via JWKS (`node:crypto`) and **timing-safe Local Developer Token** (`AINONE_LOCAL_AUTH_TOKEN`) for local/dev workflows.
  - Role-Based Access Control (`admin` vs `member`) protecting `/api/admin/*` endpoints and writing audit logs.
  - Sliding-window rate limiting, CSP & CORS origin enforcement, and automatic secret redaction in logs.
- **SQLite Persistence & Migrations** (`apps/api/src/database.js`, `migrations/`): Uses Node.js built-in `node:sqlite` (`DatabaseSync`) for users, conversations, messages, model catalog, user preferences, gateway health, audit logs, and token usage events.
- **Web IDE & Dashboard** (`apps/web/src/`): Vanilla HTML/CSS/JS workspace with Clerk auth gate, multi-view navigation (Chat, Models Library, Agents, Usage Analytics), Markdown/code rendering, and theme/model preferences.

---

## End-to-End Request Workflow

```text
Browser UI (apps/web/src/)
  │  1. User authenticates via Clerk (JWT) or Local Developer Token
  │  2. Sends prompt -> POST /api/conversations/:id/stream (or /messages)
  ▼
Node.js HTTP Server (apps/api/src/server.js)
  │  3. Security headers, CORS check & sliding-window RateLimiter
  │  4. Auth verification (clerk.js JWKS RS256 / auth.js timing-safe token)
  │  5. Persist user message in SQLite (database.js) with idempotency check
  │  6. Build bounded conversation context within token budget (context.js)
  ▼
GatewayManager (apps/api/src/gateway.js)
  │  7. Resolve manual model or automatic routing profile (balanced/fast/coding/...)
  │  8. Forward OpenAI-compatible request to OmniRoute or FreeLLMAPI
  │     (bounded retries + pre-stream fallback guard)
  ▼
Streaming Response & Persistence
  │  9. Stream SSE tokens back to browser (ui-logic.js createSseParser)
  │ 10. Normalize provider/estimated token usage (usage.js)
  │ 11. Save assistant message & usage_events row to SQLite (data/ainone.sqlite)
```

---

## Folder Structure

```text
AInOne/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── auth.js          # Local token verification, hashing & cookie helpers
│   │   │   ├── clerk.js         # Clerk Frontend API decoder & RS256 JWKS JWT verifier
│   │   │   ├── config.js        # .env loader, config validation & loopback checks
│   │   │   ├── context.js       # Token-budget conversation context builder
│   │   │   ├── database.js      # node:sqlite wrapper, migrations & queries
│   │   │   ├── errors.js        # AppError / GatewayError normalized error classes
│   │   │   ├── gateway.js       # GatewayManager, OmniRouteAdapter, FreeLLMAPIAdapter
│   │   │   ├── logger.js        # Structured JSON logger with secret redaction
│   │   │   ├── rateLimit.js     # Sliding-window per-IP/user rate limiter
│   │   │   ├── server.js        # HTTP server, static SPA host & /api/* route handlers
│   │   │   └── usage.js         # Token estimation & provider usage normalization
│   │   └── test/
│   │       ├── config.test.js   # Config & .env parser unit tests
│   │       ├── context.test.js  # Context truncation & tool-degradation tests
│   │       ├── dom.test.js      # HTML/SPA/CSP & Clerk view tests
│   │       ├── gateway.test.js  # Gateway sync & streaming completion tests
│   │       ├── routing.test.js  # Auto-routing & fallback guard tests
│   │       ├── security.test.js # RBAC, rate limit, SQLi & Clerk JWT tests
│   │       ├── smoke-test.mjs   # End-to-end live server smoke test script
│   │       ├── ui.test.js       # Frontend logic & markdown rendering tests
│   │       └── usage.test.js    # Token counting & usage normalization tests
│   └── web/
│       └── src/
│           ├── app.js           # Client app bootstrap, SSE streaming & API client
│           ├── index.html       # Single-page app shell & Clerk auth gate
│           ├── markdown.js      # Safe Markdown & fenced code block renderer
│           ├── store.js         # Client state, theme & local preferences store
│           ├── styles.css       # Application layout & theme styling
│           ├── ui-logic.js      # Model filtering, SSE parser & date grouping helpers
│           └── views.js         # DOM view renderers (Chat, Models, Agents, Usage, Modals)
├── migrations/
│   ├── 001_gateway_foundation.sql  # Core tables: users, conversations, messages, models, prefs, usage
│   ├── 002_milestone_50.sql        # Gateway health & routing profile enhancements
│   └── 003_security_hardening.sql  # Audit logs & security hardening schema updates
├── infrastructure/
│   ├── ai-gateways/
│   │   ├── freellmapi/          # Local-only FreeLLMAPI gateway setup & Docker config
│   │   └── omniroute/           # Primary OmniRoute gateway setup & Docker config
│   ├── docker/                  # Docker documentation
│   ├── documentation/           # Infrastructure documentation
│   └── scripts/                 # PowerShell scripts (install, start, stop, health-check)
├── docs/                        # Architecture, security, roadmap & milestone reports
├── team-modules/                # Role-based flat code modules for 5-member team collaboration
├── data/                        # Runtime SQLite database directory (ainone.sqlite)
├── .env.example                 # Environment variable template
├── Dockerfile                   # Non-root Node 22 Alpine production container
├── package.json                 # Scripts (start, dev, test, check) & project metadata
└── README.md                    # Project overview, workflow & documentation
```

---

## Tech Stack

- **Runtime & Backend:** Node.js (`>=22.22.2`, ES Modules), `node:http`, `node:sqlite`, `node:crypto`
- **Frontend:** Vanilla HTML5, CSS3, ES6 Modules, Fetch API, SSE (`ReadableStream`, `TextDecoder`, `AbortController`)
- **Authentication:** Clerk (RS256 JWKS JWT verification) + Local Developer Token (`AINONE_LOCAL_AUTH_TOKEN`)
- **AI Gateways:** OmniRoute (primary) & FreeLLMAPI (local experimental)
- **Testing:** Built-in `node:test` & `node:assert/strict` (31 unit/integration tests) + `smoke-test.mjs`
- **Containers & Scripts:** Docker (`node:22-alpine`) & PowerShell automation scripts

---

## Quick Start

### 1. Configure Environment

Copy `.env.example` to `.env` and set at least `AINONE_LOCAL_AUTH_TOKEN` (minimum 16 characters required by config validation):

```powershell
Copy-Item .env.example .env
```

### 2. Run Checks, Tests, and Server

```powershell
# Syntax check all backend and frontend JS files
npm run check

# Run unit & integration test suite (31 tests)
npm test

# Start the server (default http://localhost:8787)
npm start

# Or start with file watching for development
npm run dev
```

### 3. Optional: Start AI Gateways & Run Live Smoke Test

```powershell
# Manage local AI gateway containers (OmniRoute / FreeLLMAPI)
.\infrastructure\scripts\start-ai-infrastructure.ps1
.\infrastructure\scripts\check-ai-health.ps1

# Run live smoke test against a running server
node apps/api/test/smoke-test.mjs http://localhost:8787
```

### 4. Optional: Run with Docker

```powershell
docker build -t ainone .
docker run --rm -p 8787:8787 --env-file .env ainone
```

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8787` | HTTP server port |
| `AINONE_DATA_DIR` | `./data` | Directory for SQLite database (`ainone.sqlite`) |
| `AINONE_LOCAL_AUTH_TOKEN` | *(required)* | Bearer token for local/developer auth |
| `AINONE_DEV_USER_ID` | `local-developer` | User ID mapped to local developer token |
| `AINONE_ALLOW_REGISTRATION` | `true` | Registration flag |
| `AI_REQUEST_TIMEOUT_MS` | `120000` | Upstream gateway request timeout (ms) |
| `AI_MAX_REQUEST_BYTES` | `1048576` | Max JSON request payload size (1 MB) |
| `AI_MAX_RETRIES` | `2` | Bounded retry count for gateway calls |
| `AI_RATE_LIMIT_RPM` | `120` | Requests per minute rate limit |
| `AI_DEFAULT_GATEWAY` | `omniroute` | Default active gateway (`omniroute` or `freellmapi`) |
| `OMNIROUTE_BASE_URL` | `http://localhost:20128/v1` | Primary OmniRoute OpenAI-compatible base URL |
| `OMNIROUTE_API_KEY` | *(blank)* | Optional API key for OmniRoute |
| `OMNIROUTE_ENABLED` | `true` | Enable OmniRoute adapter |
| `FREELLMAPI_BASE_URL` | `http://localhost:3001/v1` | Loopback-only experimental gateway URL |
| `FREELLMAPI_API_KEY` | *(blank)* | Optional API key for FreeLLMAPI |
| `FREELLMAPI_ENABLED` | `false` | Enable FreeLLMAPI adapter |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | *(blank)* | Optional Clerk publishable key for browser UI |
| `CLERK_SECRET_KEY` | *(blank)* | Optional Clerk secret key |

---

## API Endpoints

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Service status & configured gateways |
| `GET` | `/api/auth/clerk-config` | Public | Browser-safe Clerk publishable configuration |
| `GET` | `/api/auth/me` | Required | Current authenticated user profile |
| `POST` | `/api/auth/logout` | Required | Clear auth state / logout |
| `GET` | `/api/gateways` | Required | List gateways & latest health status |
| `POST` | `/api/gateways/sync` | Required | Health-check & sync model catalog from gateways |
| `GET` | `/api/models` | Required | Query synced models with filters |
| `GET` / `PUT` | `/api/preferences` | Required | Read or update gateway & routing preferences |
| `GET` | `/api/usage` | Required | Token & request usage analytics summary |
| `GET` / `POST` | `/api/conversations` | Required | List or create conversations |
| `GET` / `PATCH` / `DELETE` | `/api/conversations/:id` | Required | Get, update, or delete a conversation |
| `GET` / `POST` | `/api/conversations/:id/messages` | Required | List messages or run non-streaming completion |
| `POST` | `/api/conversations/:id/stream` | Required | Run SSE streaming chat completion |
| `GET` | `/api/admin/users` | Admin | List users (RBAC protected) |
| `GET` | `/api/admin/audit-logs` | Admin | View security audit logs (RBAC protected) |

---

## Documentation

- [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) — Setup, Docker gateway startup, and testing
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture and adapter design
- [docs/Database.md](docs/Database.md) — SQLite schema and migration design
- [docs/Security.md](docs/Security.md) & [docs/SecurityAudit.md](docs/SecurityAudit.md) — Auth, RBAC, and security controls
- [docs/ErrorHandling.md](docs/ErrorHandling.md) — Normalized error model
- [docs/PROJECT_AUDIT.md](docs/PROJECT_AUDIT.md) — Codebase discovery and audit
- [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) — Milestone roadmap
- [docs/MILESTONE_30_REPORT.md](docs/MILESTONE_30_REPORT.md) & [docs/MILESTONE_50_REPORT.md](docs/MILESTONE_50_REPORT.md) — Milestone progress reports
