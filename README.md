<div align="center">

# AInOne

**Local-First Unified AI Gateway, Multi-Model Router, and Zero-Build Web IDE**

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.22.2-16A34A?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![SQLite](https://img.shields.io/badge/Storage-node%3Asqlite-0F172A?style=flat-square&logo=sqlite&logoColor=38BDF8)](https://nodejs.org/api/sqlite.html)
[![Auth](https://img.shields.io/badge/Auth-Clerk%20RS256%20%2B%20Local%20Token-6366F1?style=flat-square)](docs/Security.md)
[![Tests](https://img.shields.io/badge/Verification-31%2F31%20Passing-22C55E?style=flat-square)](apps/api/test/)
[![Docker](https://img.shields.io/badge/Container-Alpine%20Non--Root-0EA5E9?style=flat-square&logo=docker&logoColor=white)](Dockerfile)

</div>

---

> [!IMPORTANT]
> **Security Boundary:** Upstream gateway credentials (`OMNIROUTE_API_KEY`, `FREELLMAPI_API_KEY`) are strictly confined to the server runtime and are never exposed to the browser client. All inference traffic traverses the Node.js HTTP boundary with Clerk RS256 JWKS verification, timing-safe local token authentication, sliding-window rate limiting, and structured log redaction.

---

## Table of Contents

1. [Executive Overview](#1-executive-overview)
2. [System Architecture and Request Lifecycle](#2-system-architecture-and-request-lifecycle)
3. [Core Subsystems](#3-core-subsystems)
4. [Routing and Fallback Specification](#4-routing-and-fallback-specification)
5. [Security and Reliability Controls](#5-security-and-reliability-controls)
6. [Repository Structure](#6-repository-structure)
7. [API Specification](#7-api-specification)
8. [Environment Configuration](#8-environment-configuration)
9. [Deployment and Operations](#9-deployment-and-operations)
10. [Verification and Documentation](#10-verification-and-documentation)

---

## 1. Executive Overview

**AInOne** is a local-first AI control plane and web workspace that consolidates heterogeneous LLM inference gateways—**OmniRoute** (primary) and **FreeLLMAPI** (local-only experimental)—behind a single OpenAI-compatible normalization layer, deterministic SQLite persistence, and a dependency-free ES Module frontend.

- **Zero-Framework Runtime:** Implemented directly on Node.js `>=22.22.2` standard library modules (`node:http`, `node:sqlite`, `node:crypto`, `node:test`) without external runtime bundler or framework overhead.
- **Unified Gateway Abstraction:** Normalizes health checks, model catalog synchronization, routing strategies, token usage accounting, and error contracts across upstream gateways.
- **Persistent Observability:** Records conversations, messages, model availability, gateway health telemetry, token usage events, and administrative audit logs in `data/ainone.sqlite`.

---

## 2. System Architecture and Request Lifecycle

### 2.1 Component Topology

```mermaid
flowchart TB
    subgraph Client["Browser Client (apps/web/src)"]
        UI["index.html · views.js · styles.css"]
        Stream["app.js · ui-logic.js (SSE ReadableStream)"]
        Store["store.js · markdown.js"]
    end

    subgraph ControlPlane["AInOne Node.js Control Plane (apps/api/src)"]
        Server["server.js<br/>CSP · CORS · Routing · SSE Host"]
        Sec["auth.js · clerk.js · rateLimit.js<br/>RS256 JWKS · Timing-Safe Token · Rate Limiter"]
        Ctx["context.js<br/>Token-Budget Window · Tool Degradation"]
        GW["gateway.js (GatewayManager)<br/>Bounded Retries · Pre-Stream Fallback Guard"]
        Usage["usage.js · logger.js<br/>Usage Normalizer · Secret Redaction"]
        DB[("database.js<br/>node:sqlite · data/ainone.sqlite")]
    end

    subgraph Gateways["Upstream AI Gateways"]
        Omni["OmniRoute (Primary)<br/>http://localhost:20128/v1"]
        Free["FreeLLMAPI (Loopback Experimental)<br/>http://localhost:3001/v1"]
    end

    Client -->|Fetch + Bearer JWT / Local Token| Server
    Server --> Sec
    Sec --> DB
    Server --> Ctx
    Ctx --> GW
    GW -->|auto/* or provider/model| Omni
    GW -->|auto:* or model| Free
    GW --> Usage
    Usage --> DB
    Server -->|Chunk-Safe SSE Stream| Stream
```

### 2.2 End-to-End Streaming Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Client as Web Client (app.js)
    participant Server as HTTP Server (server.js)
    participant Guard as RateLimit and Auth
    participant DB as SQLite (database.js)
    participant Router as GatewayManager
    participant Upstream as OmniRoute / FreeLLMAPI

    User->>Client: Submit prompt (manual model or automatic profile)
    Client->>Server: POST /api/conversations/:id/stream (clientRequestId)
    Server->>Guard: Enforce RateLimiter and verify Clerk JWT or Local Token
    Guard-->>Server: Authenticated userId and role (admin | member)
    Server->>DB: Verify idempotency and persist user message
    Server->>DB: Retrieve conversation history
    Server->>Server: Construct bounded context via buildConversationContext()
    Server->>Router: Resolve target (manual model or auto/* / auto:*)
    Router->>Upstream: Dispatch OpenAI-compatible streaming request
    loop Chunk-Safe SSE (LF and CRLF)
        Upstream-->>Router: Token delta chunks
        Router-->>Server: Normalized SSE events
        Server-->>Client: Stream tokens (cancellable via AbortController)
    end
    Upstream-->>Router: Completion signal and optional provider usage
    Server->>Server: Normalize usage via normalizeUsage()
    Server->>DB: Persist assistant message and usage_events record
```

---

## 3. Core Subsystems

| Subsystem | Module(s) | Responsibilities |
| :--- | :--- | :--- |
| **HTTP & SSE Server** | [`server.js`](apps/api/src/server.js), [`errors.js`](apps/api/src/errors.js) | Serves static SPA assets, enforces security headers (CSP, CORS), dispatches `/api/*` routes, and streams SSE responses with normalized `AppError` / `GatewayError` payloads. |
| **Gateway Abstraction** | [`gateway.js`](apps/api/src/gateway.js) | Implements `BaseGatewayAdapter`, `OmniRouteAdapter`, `FreeLLMAPIAdapter`, and `GatewayManager` with bounded retries (`AI_MAX_RETRIES`), timeouts, and availability filtering (`needsKey`, exhausted). |
| **Context Engine** | [`context.js`](apps/api/src/context.js) | Preserves system instructions, deduplicates consecutive user turns, performs reverse chronological truncation against token and message limits, removes orphan tool turns, and degrades unsupported tool messages. |
| **Persistence Layer** | [`database.js`](apps/api/src/database.js), `migrations/` | Wraps `node:sqlite` (`DatabaseSync`) with ordered SQL migrations (`001`–`003`) for users, conversations, messages, model catalogs, preferences, gateway health, usage events, and audit logs. |
| **Authentication & RBAC** | [`clerk.js`](apps/api/src/clerk.js), [`auth.js`](apps/api/src/auth.js) | Verifies Clerk RS256 JWTs against JWKS using `node:crypto` and validates `AINONE_LOCAL_AUTH_TOKEN` via `timingSafeEqual`; enforces `admin` vs `member` RBAC on administrative endpoints. |
| **Telemetry & Rate Limiting** | [`usage.js`](apps/api/src/usage.js), [`rateLimit.js`](apps/api/src/rateLimit.js), [`logger.js`](apps/api/src/logger.js) | Normalizes provider-reported vs estimated token counts, enforces sliding-window RPM limits (`429` + `Retry-After`), and redacts sensitive tokens from structured JSON logs. |
| **Web IDE Client** | [`apps/web/src/`](apps/web/src/app.js) | Provides Chat, Models Library, Agent Presets, Usage Analytics, Command Palette, Settings Modal, chunk-safe SSE parsing (`ui-logic.js`), and HTML-escaped Markdown rendering (`markdown.js`). |

---

## 4. Routing and Fallback Specification

| Routing Mode / Profile | OmniRoute Target | FreeLLMAPI Target | Selection Semantics |
| :--- | :--- | :--- | :--- |
| `manual` | `<provider>/<model_id>` | `<model_id>` | Direct execution against an explicitly selected model. |
| `balanced` *(automatic)* | `auto/balanced` | `auto:balanced` | Balanced trade-off across latency, cost, and capability. |
| `fast` *(automatic)* | `auto/fast` | `auto:fast` | Prioritizes lowest time-to-first-token. |
| `intelligence` *(automatic)* | `auto/intelligence` | `auto:intelligence` | Prioritizes highest reasoning accuracy. |
| `reliability` *(automatic)* | `auto/reliability` | `auto:reliability` | Prioritizes high-availability upstream providers. |
| `coding` *(automatic)* | `auto/coding` | `auto:coding` | Optimized for software engineering and code synthesis. |

> [!NOTE]
> **Fallback Policy:** `GatewayManager.fallbackCandidate` strictly prohibits automatic fallback from the primary gateway (`omniroute`) to the experimental local-only gateway (`freellmapi`).

---

## 5. Security and Reliability Controls

| Threat / Failure Vector | Mitigation Control | Source Reference |
| :--- | :--- | :--- |
| **JWT Forgery / Timing Side-Channels** | RS256 JWKS signature/issuer validation and `crypto.timingSafeEqual` | [`clerk.js`](apps/api/src/clerk.js), [`auth.js`](apps/api/src/auth.js) |
| **Unauthorized Admin Access** | Role-Based Access Control (`admin` required for `/api/admin/*`) with audit logging | [`server.js`](apps/api/src/server.js), [`database.js`](apps/api/src/database.js) |
| **Request Flooding** | Sliding-window rate limiter (`AI_RATE_LIMIT_RPM`) returning HTTP `429` | [`rateLimit.js`](apps/api/src/rateLimit.js) |
| **Credential Exposure in Logs** | Automated secret pattern redaction prior to log emission | [`logger.js`](apps/api/src/logger.js) |
| **Experimental Gateway Exposure** | Strict loopback host validation (`localhost`, `127.0.0.1`, `::1`) for `FREELLMAPI_BASE_URL` | [`config.js`](apps/api/src/config.js) |
| **Duplicate Message Persistence** | Per-conversation `clientRequestId` idempotency verification | [`database.js`](apps/api/src/database.js), [`server.js`](apps/api/src/server.js) |
| **SQL Injection** | Parameterized prepared statements via `DatabaseSync` | [`database.js`](apps/api/src/database.js) |

---

## 6. Repository Structure

<details>
<summary>Expand repository directory layout</summary>

```text
AInOne/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── auth.js          # Timing-safe local token verification, hashing & cookie parsing
│   │   │   ├── clerk.js         # Clerk Frontend API decoder & RS256 JWKS verifier
│   │   │   ├── config.js        # .env parser, environment validation & loopback enforcement
│   │   │   ├── context.js       # Token-budget conversation context builder
│   │   │   ├── database.js      # node:sqlite persistence layer & migration runner
│   │   │   ├── errors.js        # AppError / GatewayError normalized error classes
│   │   │   ├── gateway.js       # GatewayManager, OmniRouteAdapter & FreeLLMAPIAdapter
│   │   │   ├── logger.js        # Structured JSON logger with secret redaction
│   │   │   ├── rateLimit.js     # Sliding-window rate limiter
│   │   │   ├── server.js        # HTTP server, SPA static host & /api/* handlers
│   │   │   └── usage.js         # Token estimation & provider usage normalization
│   │   └── test/
│   │       ├── config.test.js   # Configuration & .env parser unit tests
│   │       ├── context.test.js  # Context truncation & tool-degradation tests
│   │       ├── dom.test.js      # SPA shell, Clerk auth gate & CSP header tests
│   │       ├── gateway.test.js  # Model sync & SSE completion persistence tests
│   │       ├── routing.test.js  # Auto-routing profiles & fallback guard tests
│   │       ├── security.test.js # RBAC, rate limit, SQLi & Clerk JWT tests
│   │       ├── smoke-test.mjs   # Standalone live server smoke test
│   │       ├── ui.test.js       # Frontend logic, SSE parser & markdown tests
│   │       └── usage.test.js    # Usage normalization & fallback estimation tests
│   └── web/
│       └── src/
│           ├── app.js           # Client application controller & SSE consumer
│           ├── index.html       # Single-page IDE shell & Clerk auth gate
│           ├── markdown.js      # HTML-escaped Markdown & code block renderer
│           ├── store.js         # Client state, theme & model preference store
│           ├── styles.css       # Application layout & theme styles
│           ├── ui-logic.js      # Model filtering, SSE parser & date grouping
│           └── views.js         # DOM view renderers (Chat, Models, Agents, Usage, Modals)
├── migrations/
│   ├── 001_gateway_foundation.sql  # Core tables: users, conversations, messages, models, prefs, usage
│   ├── 002_milestone_50.sql        # Gateway health history & routing profile columns
│   └── 003_security_hardening.sql  # Security audit logs & RBAC schema updates
├── infrastructure/
│   ├── ai-gateways/
│   │   ├── freellmapi/          # Local-only FreeLLMAPI gateway & Docker configuration
│   │   └── omniroute/           # Primary OmniRoute gateway & Docker configuration
│   ├── docker/                  # Container documentation
│   ├── documentation/           # Infrastructure documentation
│   └── scripts/                 # PowerShell operational scripts (install, start, stop, health)
├── docs/                        # Architecture, database, security & milestone documentation
├── team-modules/                # Role-based flat module bundles for 5-member collaboration
├── data/                        # Runtime SQLite database directory (ainone.sqlite)
├── .env.example                 # Environment configuration template
├── Dockerfile                   # Non-root Node 22 Alpine container definition
└── package.json                 # NPM scripts and project metadata
```

</details>

---

## 7. API Specification

<details>
<summary>Expand REST and SSE endpoint reference (16 endpoints)</summary>

| Method | Path | Authorization | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Returns service health, `defaultGateway`, and configured gateways. |
| `GET` | `/api/auth/clerk-config` | Public | Returns browser-safe Clerk publishable configuration. |
| `GET` | `/api/auth/me` | Authenticated | Returns active user profile and `authMode`. |
| `POST` | `/api/auth/logout` | Authenticated | Clears active authentication session state. |
| `GET` | `/api/gateways` | Authenticated | Lists configured gateways and latest health telemetry. |
| `POST` | `/api/gateways/sync` | Authenticated | Executes gateway health checks and synchronizes the model catalog. |
| `GET` | `/api/models` | Authenticated | Queries synchronized models with optional filters. |
| `GET` / `PUT` | `/api/preferences` | Authenticated | Retrieves or updates user gateway and routing preferences. |
| `GET` | `/api/usage` | Authenticated | Returns aggregated token and request usage metrics. |
| `GET` / `POST` | `/api/conversations` | Authenticated | Lists or creates user conversations. |
| `GET` / `PATCH` / `DELETE` | `/api/conversations/:id` | Authenticated | Retrieves, updates, or deletes a specific conversation. |
| `GET` / `POST` | `/api/conversations/:id/messages` | Authenticated | Retrieves message history or executes a non-streaming completion. |
| `POST` | `/api/conversations/:id/stream` | Authenticated | Executes a real-time SSE streaming chat completion. |
| `GET` | `/api/admin/users` | Admin (`RBAC`) | Lists registered users; restricted to `admin` role. |
| `GET` | `/api/admin/audit-logs` | Admin (`RBAC`) | Retrieves security audit logs; restricted to `admin` role. |

</details>

---

## 8. Environment Configuration

<details>
<summary>Expand environment variable reference (<code>.env.example</code>)</summary>

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8787` | HTTP server listening port |
| `AINONE_DATA_DIR` | `./data` | Directory containing `ainone.sqlite` |
| `AINONE_LOCAL_AUTH_TOKEN` | *(required, >=16 chars)* | Bearer token for local developer authentication |
| `AINONE_DEV_USER_ID` | `local-developer` | User identifier mapped to the local developer token |
| `AINONE_ALLOW_REGISTRATION` | `true` | Controls user registration availability |
| `AI_REQUEST_TIMEOUT_MS` | `120000` | Upstream gateway request timeout in milliseconds |
| `AI_MAX_REQUEST_BYTES` | `1048576` | Maximum JSON request body size in bytes (1 MB) |
| `AI_MAX_RETRIES` | `2` | Maximum bounded retry attempts for upstream gateway calls |
| `AI_RATE_LIMIT_RPM` | `120` | Sliding-window requests-per-minute threshold |
| `AI_DEFAULT_GATEWAY` | `omniroute` | Active default gateway (`omniroute` or `freellmapi`) |
| `OMNIROUTE_BASE_URL` | `http://localhost:20128/v1` | Primary OmniRoute OpenAI-compatible base URL |
| `OMNIROUTE_API_KEY` | *(blank)* | Optional API key for OmniRoute |
| `OMNIROUTE_ENABLED` | `true` | Enables or disables the OmniRoute adapter |
| `FREELLMAPI_BASE_URL` | `http://localhost:3001/v1` | Loopback-only experimental gateway base URL |
| `FREELLMAPI_API_KEY` | *(blank)* | Optional API key for FreeLLMAPI |
| `FREELLMAPI_ENABLED` | `false` | Enables or disables the FreeLLMAPI adapter |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | *(blank)* | Optional Clerk publishable key for frontend authentication |
| `CLERK_SECRET_KEY` | *(blank)* | Optional Clerk secret key |

</details>

---

## 9. Deployment and Operations

### 9.1 Local Runtime (PowerShell)

```powershell
# 1. Provision environment file and configure AINONE_LOCAL_AUTH_TOKEN (>= 16 characters)
Copy-Item .env.example .env

# 2. Validate syntax across all 16 source modules and execute the 31-test suite
npm run check
npm test

# 3. Start the HTTP server (http://localhost:8787)
npm start
```

> [!TIP]
> Execute `npm run dev` to launch the server with `node --watch` for automatic restarts during development.

### 9.2 Upstream Gateways and Live Smoke Verification

```powershell
# Start local OmniRoute / FreeLLMAPI containers and verify upstream health
.\infrastructure\scripts\start-ai-infrastructure.ps1
.\infrastructure\scripts\check-ai-health.ps1

# Execute the live end-to-end smoke test against a running instance
node apps/api/test/smoke-test.mjs http://localhost:8787
```

### 9.3 Containerized Deployment (Docker)

The [`Dockerfile`](Dockerfile) builds a minimal `node:22-alpine` image running as the non-root `node` user with an integrated `/health` check:

```powershell
docker build -t ainone .
docker run --rm -p 8787:8787 --env-file .env ainone
```

---

## 10. Verification and Documentation

- **`npm run check`**: Executes `node --check` across all 16 backend and frontend JavaScript modules.
- **`npm test`**: Runs 31 unit and integration tests via `node --test --test-isolation=none apps/api/test/*.test.js`.
- **`apps/api/test/smoke-test.mjs`**: Zero-dependency live HTTP/SSE smoke test script.

| Document | Subject |
| :--- | :--- |
| [GETTING_STARTED.md](docs/GETTING_STARTED.md) | Environment setup, gateway provisioning, and test execution |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, adapter design, and request flow |
| [Database.md](docs/Database.md) | SQLite schema specification and migration history |
| [Security.md](docs/Security.md) and [SecurityAudit.md](docs/SecurityAudit.md) | Clerk JWKS verification, RBAC, rate limiting, and audit findings |
| [ErrorHandling.md](docs/ErrorHandling.md) | Normalized `AppError` and `GatewayError` contract |
| [PROJECT_AUDIT.md](docs/PROJECT_AUDIT.md) | Codebase inventory and technical audit |
| [IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) | Phased delivery roadmap |
| [MILESTONE_30_REPORT.md](docs/MILESTONE_30_REPORT.md) and [MILESTONE_50_REPORT.md](docs/MILESTONE_50_REPORT.md) | Milestone engineering reports (30% and 50%) |
