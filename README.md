<div align="center">

# ⚡ AInOne

**Local-First Unified AI Gateway, Multi-Model Router & Zero-Build Web IDE**

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.22.2-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)
[![Auth](https://img.shields.io/badge/Auth-Clerk%20RS256%20%2B%20Local%20Token-6C47FF?style=for-the-badge)](docs/Security.md)
[![Tests](https://img.shields.io/badge/Tests-31%2F31%20Passing-2EA44F?style=for-the-badge)](apps/api/test/)
[![Docker](https://img.shields.io/badge/Docker-Alpine%20Non--Root-2496ED?style=for-the-badge&logo=docker&logoColor=white)](Dockerfile)

*One normalized API, one local SQLite brain, and one sleek Vanilla JS IDE — routing seamlessly across **OmniRoute** and **FreeLLMAPI** with real-time SSE streaming, token-budget context control, and defense-in-depth security.*

</div>

---

## 📑 Table of Contents

- [Why AInOne?](#-why-ainone)
- [System Architecture & Workflow](#-system-architecture--workflow)
- [Core Engineering Pillars](#-core-engineering-pillars)
- [Routing Strategy Matrix](#-routing-strategy-matrix)
- [Repository Topology](#-repository-topology)
- [Database & Migrations](#-database--migrations)
- [API Reference](#-api-reference)
- [Environment Configuration](#-environment-configuration)
- [Quick Start & Deployment](#-quick-start--deployment)
- [Verification & Test Suite](#-verification--test-suite)
- [Documentation Index](#-documentation-index)

---

## 🎯 Why AInOne?

Modern AI development fragments across multiple LLM providers, incompatible routing strategies, inconsistent token usage reporting, and exposed browser API keys. **AInOne** unifies these behind a **local-first control plane**:

- **Zero-Framework Bloat:** Built directly on Node.js `>=22.22.2` native primitives (`node:http`, `node:sqlite`, `node:crypto`, `node:test`) and a zero-build ES Module Vanilla JS frontend.
- **Keys Never Touch the Browser:** All gateway credentials stay server-side with automatic log secret redaction.
- **Deterministic & Observable:** Every prompt, model sync, gateway health check, usage event, and admin action is persisted locally in `data/ainone.sqlite`.

---

## 🏗 System Architecture & Workflow

### High-Level Component Topology

```mermaid
flowchart LR
    UI["🌐 Web IDE (apps/web/src)<br/>Vanilla JS + SSE ReadableStream"] -->|HTTPS / Fetch + Bearer JWT| API["🛡️ HTTP Server (server.js)<br/>CSP · CORS · RateLimiter"]
    API --> AUTH["🔐 Auth & RBAC<br/>clerk.js (RS256 JWKS) · auth.js"]
    API --> CTX["🧠 Context Engine (context.js)<br/>Token Budget · Tool Degradation"]
    API --> DB[("🗄️ SQLite (database.js)<br/>node:sqlite · 3 Migrations")]
    CTX --> GW["🔀 GatewayManager (gateway.js)<br/>Retries · Fallback Guard"]
    GW -->|Primary| OMNI["⚡ OmniRoute<br/>localhost:20128/v1"]
    GW -->|Experimental Loopback| FREE["🧪 FreeLLMAPI<br/>localhost:3001/v1"]
    GW --> USAGE["📊 Usage Normalizer (usage.js)<br/>Provider + Estimated Tokens"]
    USAGE --> DB
```

### End-to-End Streaming Request Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Web as Web IDE (app.js / ui-logic.js)
    participant Server as Node API (server.js)
    participant Auth as Auth & RateLimit
    participant DB as SQLite (database.js)
    participant GW as GatewayManager (gateway.js)
    participant Upstream as OmniRoute / FreeLLMAPI

    User->>Web: Submit prompt (manual model or auto profile)
    Web->>Server: POST /api/conversations/:id/stream (clientRequestId)
    Server->>Auth: Check RateLimiter + Verify Clerk JWT / Local Token
    Auth-->>Server: Authenticated userId + role
    Server->>DB: Idempotency check & persist user message
    Server->>DB: Fetch conversation history
    Server->>Server: Build bounded context (context.js) within token budget
    Server->>GW: Resolve target (manual or auto/* / auto:*)
    GW->>Upstream: OpenAI-compatible streaming request (bounded retries)
    loop Chunk-safe SSE Stream
        Upstream-->>GW: Delta token chunks
        GW-->>Server: Normalized SSE events
        Server-->>Web: Stream tokens (supports AbortController cancel)
    end
    Upstream-->>GW: Completion + provider usage (or omitted)
    GW->>Server: normalizeUsage() -> provider or estimated tokens
    Server->>DB: Persist assistant message + usage_events row
```

---

## 🚀 Core Engineering Pillars

### 1. Unified Gateway Abstraction & Pre-Stream Fallback Guard (`apps/api/src/gateway.js`)
- **Normalized Adapters:** `OmniRouteAdapter` (primary) and `FreeLLMAPIAdapter` (local-only experimental) share a common `BaseGatewayAdapter` contract for health checks, model catalog syncing, and chat completions.
- **Safety Guarantees:** Bounded retries (`AI_MAX_RETRIES`), request timeouts (`AI_REQUEST_TIMEOUT_MS`), and a strict fallback guard (`GatewayManager.fallbackCandidate`) that **never** automatically falls back to experimental `freellmapi`.
- **Availability Awareness:** Automatically marks `needsKey` and exhausted models as unavailable during catalog sync.

### 2. Token-Budget Context Engine (`apps/api/src/context.js`)
- Preserves system instructions and deduplicates consecutive user turns.
- Walks conversation history backwards from newest to oldest to stay within both message-count and token budgets.
- Drops orphan tool turns after truncation and gracefully degrades tool messages when the target model lacks tool support.

### 3. Defense-in-Depth Security (`auth.js`, `clerk.js`, `rateLimit.js`, `logger.js`, `config.js`)
- **Dual Auth Modes:**
  - **Clerk RS256 JWT Verification:** Decodes Frontend API from `pk_*` keys and verifies RS256 signatures against JWKS using native `node:crypto` (no external JWT bloat).
  - **Local Developer Token:** Timing-safe (`timingSafeEqual`) Bearer authentication via `AINONE_LOCAL_AUTH_TOKEN` for offline/local development.
- **RBAC & Audit Trail:** Admin endpoints (`/api/admin/users`, `/api/admin/audit-logs`) enforce `admin` role checks and record denied/sensitive actions in `audit_logs`.
- **Hardened HTTP Layer:** Clerk-compatible Content Security Policy (`CSP`), `Referrer-Policy`, strict CORS origin checks, sliding-window `RateLimiter` (`429` + `Retry-After`), loopback enforcement for `FREELLMAPI_BASE_URL`, and automatic secret redaction in structured logs.

### 4. Zero-Build Web IDE (`apps/web/src/`)
- Multi-view workspace: **Chat**, **Models Library**, **Agents** (preset system prompts), **Usage Analytics**, **Command Palette**, and **Settings Modal**.
- Chunk-safe CRLF/LF SSE parser (`createSseParser`), XSS-safe Markdown + fenced code block renderer (`markdown.js`), date-grouped conversation sidebar, and local theme/favorite model persistence (`store.js`).

---

## 🔀 Routing Strategy Matrix

| Mode / Profile | OmniRoute Target | FreeLLMAPI Target | Behavior |
| :--- | :--- | :--- | :--- |
| **Manual** | `<provider>/<model_id>` | `<model_id>` | Routes directly to user-selected model |
| **Balanced** *(auto)* | `auto/balanced` | `auto:balanced` | Balanced cost, speed & quality |
| **Fast** *(auto)* | `auto/fast` | `auto:fast` | Low-latency responses |
| **Intelligence** *(auto)* | `auto/intelligence` | `auto:intelligence` | Highest reasoning capability |
| **Reliability** *(auto)* | `auto/reliability` | `auto:reliability` | High-availability routing |
| **Coding** *(auto)* | `auto/coding` | `auto:coding` | Optimized for code generation & debugging |

---

## 📁 Repository Topology

```text
AInOne/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── auth.js          # Local token verification, hashing & cookie parsing
│   │   │   ├── clerk.js         # Clerk Frontend API decoder & RS256 JWKS verifier
│   │   │   ├── config.js        # .env parser, strict validation & loopback guard
│   │   │   ├── context.js       # Token-budget context builder & tool degradation
│   │   │   ├── database.js      # node:sqlite engine, migrations & typed queries
│   │   │   ├── errors.js        # AppError / GatewayError normalized error hierarchy
│   │   │   ├── gateway.js       # GatewayManager, OmniRouteAdapter, FreeLLMAPIAdapter
│   │   │   ├── logger.js        # Structured JSON logger with secret redaction
│   │   │   ├── rateLimit.js     # Sliding-window rate limiter
│   │   │   ├── server.js        # HTTP server, SPA host & REST/SSE route handlers
│   │   │   └── usage.js         # Token estimator & provider usage normalizer
│   │   └── test/
│   │       ├── config.test.js   # Config validation & .env parsing tests
│   │       ├── context.test.js  # Context truncation & tool-degradation tests
│   │       ├── dom.test.js      # SPA shell, Clerk auth gate & CSP header tests
│   │       ├── gateway.test.js  # Model sync & SSE completion persistence tests
│   │       ├── routing.test.js  # Auto-routing profiles & fallback guard tests
│   │       ├── security.test.js # RBAC, rate limit, SQLi & Clerk JWT tests
│   │       ├── smoke-test.mjs   # Live HTTP/SSE smoke test runner
│   │       ├── ui.test.js       # Frontend logic, SSE parser & markdown tests
│   │       └── usage.test.js    # Usage normalization & fallback estimation tests
│   └── web/
│       └── src/
│           ├── app.js           # Client bootstrap, SSE stream consumer & API client
│           ├── index.html       # Single-page IDE shell & Clerk auth gate
│           ├── markdown.js      # HTML-escaped Markdown & code block renderer
│           ├── store.js         # Client state, theme & recent/favorite model store
│           ├── styles.css       # Dark/light IDE styling & layout
│           ├── ui-logic.js      # Model filtering, SSE parser & date grouping
│           └── views.js         # View renderers (Chat, Models, Agents, Usage, Modals)
├── migrations/
│   ├── 001_gateway_foundation.sql  # Users, conversations, messages, models, prefs, usage
│   ├── 002_milestone_50.sql        # Gateway health tracking & routing profile columns
│   └── 003_security_hardening.sql  # Audit logs & security hardening schema updates
├── infrastructure/
│   ├── ai-gateways/
│   │   ├── freellmapi/          # Local-only FreeLLMAPI gateway & Docker setup
│   │   └── omniroute/           # Primary OmniRoute gateway & Docker setup
│   ├── docker/                  # Containerization guides
│   ├── documentation/           # Infrastructure guides
│   └── scripts/                 # PowerShell scripts (install, start, stop, health)
├── docs/                        # Architecture, security, roadmap & milestone reports
├── team-modules/                # Role-based flat code modules for 5-member team handoff
├── data/                        # Runtime SQLite database (ainone.sqlite)
├── .env.example                 # Environment configuration template
├── Dockerfile                   # Non-root Node 22 Alpine production image
└── package.json                 # Scripts (start, dev, test, check)
```

---

## 🗄 Database & Migrations

AInOne uses Node's built-in `node:sqlite` (`DatabaseSync`) with automatic ordered SQL migrations in `migrations/`:

1. [`001_gateway_foundation.sql`](migrations/001_gateway_foundation.sql) — Core schema (`users`, `conversations`, `messages`, `ai_models`, `user_preferences`, `usage_events`, `schema_migrations`).
2. [`002_milestone_50.sql`](migrations/002_milestone_50.sql) — Gateway health history (`gateway_health`) and routing profile columns.
3. [`003_security_hardening.sql`](migrations/003_security_hardening.sql) — Security audit trail (`audit_logs`) and hardened user/RBAC metadata.

---

## 📡 API Reference

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Liveness probe, default gateway & gateway list |
| `GET` | `/api/auth/clerk-config` | Public | Browser-safe Clerk publishable configuration |
| `GET` | `/api/auth/me` | Required | Active user identity & `authMode` |
| `POST` | `/api/auth/logout` | Required | Logout / clear session state |
| `GET` | `/api/gateways` | Required | List configured gateways & latest health |
| `POST` | `/api/gateways/sync` | Required | Health-check gateways & sync model catalog |
| `GET` | `/api/models` | Required | Filterable list of synced AI models |
| `GET` / `PUT` | `/api/preferences` | Required | Read or update gateway & routing preferences |
| `GET` | `/api/usage` | Required | Aggregated token & request usage analytics |
| `GET` / `POST` | `/api/conversations` | Required | List or create conversations |
| `GET` / `PATCH` / `DELETE` | `/api/conversations/:id` | Required | Read, rename/update, or delete a conversation |
| `GET` / `POST` | `/api/conversations/:id/messages` | Required | Fetch message history or run non-streaming chat |
| `POST` | `/api/conversations/:id/stream` | Required | Stream real-time SSE chat completion |
| `GET` | `/api/admin/users` | Admin | List registered users *(RBAC protected)* |
| `GET` | `/api/admin/audit-logs` | Admin | Inspect security audit logs *(RBAC protected)* |

---

## ⚙ Environment Configuration

Copy `.env.example` to `.env` before running:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8787` | HTTP server listening port |
| `AINONE_DATA_DIR` | `./data` | Directory storing `ainone.sqlite` |
| `AINONE_LOCAL_AUTH_TOKEN` | *(required, ≥16 chars)* | Bearer token for local developer authentication |
| `AINONE_DEV_USER_ID` | `local-developer` | User ID bound to the local developer token |
| `AINONE_ALLOW_REGISTRATION` | `true` | Enable/disable user registration |
| `AI_REQUEST_TIMEOUT_MS` | `120000` | Upstream gateway timeout in milliseconds |
| `AI_MAX_REQUEST_BYTES` | `1048576` | Maximum JSON request body size (1 MB) |
| `AI_MAX_RETRIES` | `2` | Bounded retry attempts for gateway requests |
| `AI_RATE_LIMIT_RPM` | `120` | Sliding-window requests-per-minute limit |
| `AI_DEFAULT_GATEWAY` | `omniroute` | Default gateway (`omniroute` or `freellmapi`) |
| `OMNIROUTE_BASE_URL` | `http://localhost:20128/v1` | Primary OmniRoute OpenAI-compatible endpoint |
| `OMNIROUTE_API_KEY` | *(blank)* | Optional API key for OmniRoute |
| `OMNIROUTE_ENABLED` | `true` | Toggle OmniRoute adapter |
| `FREELLMAPI_BASE_URL` | `http://localhost:3001/v1` | Loopback-only experimental gateway endpoint |
| `FREELLMAPI_API_KEY` | *(blank)* | Optional API key for FreeLLMAPI |
| `FREELLMAPI_ENABLED` | `false` | Toggle FreeLLMAPI adapter |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | *(blank)* | Optional Clerk publishable key for browser UI |
| `CLERK_SECRET_KEY` | *(blank)* | Optional Clerk secret key |

---

## ⚡ Quick Start & Deployment

### Local Development (PowerShell)

```powershell
# 1. Create environment file (set AINONE_LOCAL_AUTH_TOKEN to a strong 16+ char secret)
Copy-Item .env.example .env

# 2. Run syntax checks & full test suite
npm run check
npm test

# 3. Start AInOne (http://localhost:8787)
npm start

# Optional: watch mode during development
npm run dev
```

### Local AI Gateways & Live Smoke Test

```powershell
# Start OmniRoute / FreeLLMAPI containers & verify health
.\infrastructure\scripts\start-ai-infrastructure.ps1
.\infrastructure\scripts\check-ai-health.ps1

# Run live end-to-end API smoke test against running server
node apps/api/test/smoke-test.mjs http://localhost:8787
```

### Production Container (Docker)

Runs as non-root user `node` on `node:22-alpine` with a built-in `/health` check:

```powershell
docker build -t ainone .
docker run --rm -p 8787:8787 --env-file .env ainone
```

---

## 🧪 Verification & Test Suite

- **`npm run check`** — Runs `node --check` across all **16** backend and frontend source modules.
- **`npm test`** — Executes **31 unit & integration tests** via `node --test --test-isolation=none apps/api/test/*.test.js` covering config validation, context truncation, DOM/CSP headers, gateway sync & streaming, auto-routing & fallback guards, RBAC/rate-limiting/SQLi/Clerk RS256 JWT verification, UI logic, and usage normalization.
- **`node apps/api/test/smoke-test.mjs`** — Standalone zero-dependency smoke test against a live server.

---

## 📚 Documentation Index

| Document | Focus |
| :--- | :--- |
| [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) | Environment setup, gateway startup & testing |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, adapter pattern & data flow |
| [docs/Database.md](docs/Database.md) | SQLite schema, tables & migration details |
| [docs/Security.md](docs/Security.md) & [docs/SecurityAudit.md](docs/SecurityAudit.md) | Clerk JWKS, RBAC, rate limiting & security audit |
| [docs/ErrorHandling.md](docs/ErrorHandling.md) | Normalized `AppError` / `GatewayError` contract |
| [docs/PROJECT_AUDIT.md](docs/PROJECT_AUDIT.md) | Codebase audit & technical inventory |
| [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) | Development phases & upcoming milestones |
| [docs/MILESTONE_30_REPORT.md](docs/MILESTONE_30_REPORT.md) & [docs/MILESTONE_50_REPORT.md](docs/MILESTONE_50_REPORT.md) | 30% and 50% milestone engineering reports |
