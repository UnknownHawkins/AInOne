<div align="center">

<br />

# ⚡ AInOne

### *Local-First Unified AI Gateway, Multi-Model Router & Zero-Build Web IDE*

<p align="center">
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D22.22.2-16A34A?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >=22.22.2" /></a>
  <a href="https://nodejs.org/api/sqlite.html"><img src="https://img.shields.io/badge/Database-node%3Asqlite-0F172A?style=flat-square&logo=sqlite&logoColor=38BDF8" alt="SQLite" /></a>
  <a href="docs/Security.md"><img src="https://img.shields.io/badge/Auth-Clerk%20RS256%20%2B%20Local%20Token-6366F1?style=flat-square&logo=jsonwebtokens&logoColor=white" alt="Auth" /></a>
  <a href="apps/api/test/"><img src="https://img.shields.io/badge/Test%20Suite-31%2F31%20Passing-22C55E?style=flat-square&logo=checkmarx&logoColor=white" alt="31/31 Passing" /></a>
  <a href="Dockerfile"><img src="https://img.shields.io/badge/Container-Alpine%20Non--Root-0EA5E9?style=flat-square&logo=docker&logoColor=white" alt="Docker" /></a>
  <img src="https://img.shields.io/badge/Frontend-Zero--Build%20ESM-F59E0B?style=flat-square&logo=javascript&logoColor=white" alt="Zero-Build ESM" />
</p>

<p align="center">
  <a href="#-architecture--data-flow">Architecture</a> •
  <a href="#-core-capabilities">Capabilities</a> •
  <a href="#-routing--fallback-matrix">Routing Matrix</a> •
  <a href="#-security--reliability-guarantees">Security</a> •
  <a href="#-api-reference">API</a> •
  <a href="#-quick-start">Quick Start</a>
</p>

</div>

---

> [!IMPORTANT]
> **Security-First Control Plane:** Upstream gateway API keys (`OMNIROUTE_API_KEY`, `FREELLMAPI_API_KEY`) **never** reach the browser. All inference traffic flows through AInOne's hardened Node.js HTTP boundary with Clerk RS256 JWKS verification, timing-safe local token auth, sliding-window rate limiting, and automatic log secret redaction.

---

## 🎯 Executive Overview

Modern AI engineering suffers from fragmented provider SDKs, inconsistent token accounting, exposed client-side secrets, and fragile streaming implementations. **AInOne** solves this with a **zero-framework, local-first AI control plane** built directly on **Node.js `>=22.22.2`** native primitives:

- **Single Normalized API:** Unifies **OmniRoute** (primary production gateway) and **FreeLLMAPI** (local-only experimental gateway) behind a consistent OpenAI-compatible contract.
- **Deterministic Local Persistence:** Powered by built-in `node:sqlite` (`DatabaseSync`) with ordered SQL migrations for users, conversations, messages, model catalogs, health telemetry, audit logs, and token usage.
- **Zero-Build Web IDE:** A fast, dependency-free Vanilla HTML/CSS/ESM frontend with real-time SSE streaming, Markdown/code rendering, and multi-view workspace navigation.

---

## 🏗 Architecture & Data Flow

### System Topology

```mermaid
flowchart TB
    subgraph Client["🌐 Browser Workspace (apps/web/src)"]
        UI["index.html · views.js · styles.css"]
        Stream["app.js · ui-logic.js (SSE ReadableStream)"]
        Store["store.js · markdown.js"]
    end

    subgraph ControlPlane["🛡️ AInOne Node.js Control Plane (apps/api/src)"]
        Server["server.js<br/>CSP · CORS · Routing · SSE Host"]
        Sec["auth.js · clerk.js · rateLimit.js<br/>RS256 JWKS · Timing-Safe Token · 429 Limiter"]
        Ctx["context.js<br/>Token-Budget Window · Tool Degradation"]
        GW["gateway.js (GatewayManager)<br/>Retries · Pre-Stream Fallback Guard"]
        Usage["usage.js · logger.js<br/>Token Normalizer · Secret Redactor"]
        DB[("database.js<br/>node:sqlite · data/ainone.sqlite")]
    end

    subgraph Gateways["⚡ Upstream AI Gateways"]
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

### Real-Time Streaming Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant IDE as Web IDE (app.js)
    participant API as HTTP Server (server.js)
    participant Guard as RateLimit & Auth
    participant DB as SQLite (database.js)
    participant Router as GatewayManager
    participant LLM as OmniRoute / FreeLLMAPI

    User->>IDE: Send prompt (manual model or auto profile)
    IDE->>API: POST /api/conversations/:id/stream + clientRequestId
    API->>Guard: Enforce RateLimiter & Verify Clerk JWT / Local Token
    Guard-->>API: Verified userId + role (admin | member)
    API->>DB: Idempotency check & persist user message
    API->>Ctx: buildConversationContext() within token budget
    Router->>LLM: OpenAI-compatible stream request (bounded retries)
    loop Chunk-Safe SSE (LF & CRLF)
        LLM-->>Router: Token delta chunks
        Router-->>IDE: Streamed SSE events (AbortController cancellable)
    end
    LLM-->>Router: Final chunk + provider usage (optional)
    API->>API: normalizeUsage() -> provider or estimated tokens
    API->>DB: Persist assistant message + usage_events telemetry
```

---

## ⚡ Core Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🔀 Unified Gateway & Routing</h3>
      <ul>
        <li><b>Adapter Pattern</b> (<code>gateway.js</code>): Shared <code>BaseGatewayAdapter</code> contract for <code>OmniRouteAdapter</code> and <code>FreeLLMAPIAdapter</code>.</li>
        <li><b>Smart Availability</b>: Automatically flags <code>needsKey</code> and exhausted models as unavailable during <code>/api/gateways/sync</code>.</li>
        <li><b>Pre-Stream Fallback Guard</b>: Never silently falls back to experimental <code>freellmapi</code>.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🧠 Token-Budget Context Engine</h3>
      <ul>
        <li><b>Reverse Windowing</b> (<code>context.js</code>): Selects newest-to-oldest messages within strict message-count and token limits.</li>
        <li><b>Turn Hygiene</b>: Preserves system instructions, deduplicates consecutive user turns, and drops orphan tool turns.</li>
        <li><b>Tool Degradation</b>: Gracefully converts tool messages when routing to models without tool support.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🔐 Defense-in-Depth Security</h3>
      <ul>
        <li><b>Clerk RS256 JWKS</b> (<code>clerk.js</code>): Native <code>node:crypto</code> JWT signature &amp; issuer verification.</li>
        <li><b>RBAC &amp; Audit Logs</b>: Protects <code>/api/admin/*</code> routes from non-admin members and logs security events.</li>
        <li><b>Hardened Headers</b>: Clerk-compatible CSP, strict CORS origin checks, and <code>Retry-After</code> on 429s.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>💻 Zero-Build Web IDE</h3>
      <ul>
        <li><b>Multi-View Workspace</b> (<code>views.js</code>): Chat, Models Library, Agent Presets, Usage Analytics, Command Palette &amp; Settings.</li>
        <li><b>Chunk-Safe SSE Parser</b> (<code>ui-logic.js</code>): Handles split TCP chunks and CRLF/LF event boundaries.</li>
        <li><b>Safe Rendering</b> (<code>markdown.js</code>): HTML-escaped Markdown with fenced code block highlighting.</li>
      </ul>
    </td>
  </tr>
</table>

---

## 🧭 Routing & Fallback Matrix

| Strategy | OmniRoute Target | FreeLLMAPI Target | Optimization Goal |
| :--- | :--- | :--- | :--- |
| **`manual`** | `<provider>/<model_id>` | `<model_id>` | Pin execution to an exact model |
| **`balanced`** *(auto)* | `auto/balanced` | `auto:balanced` | Optimal quality-to-latency ratio |
| **`fast`** *(auto)* | `auto/fast` | `auto:fast` | Minimum time-to-first-token |
| **`intelligence`** *(auto)* | `auto/intelligence` | `auto:intelligence` | Deepest reasoning & complex synthesis |
| **`reliability`** *(auto)* | `auto/reliability` | `auto:reliability` | Maximum uptime & fallback resilience |
| **`coding`** *(auto)* | `auto/coding` | `auto:coding` | Code generation, refactoring & debugging |

---

## 🛡️ Security & Reliability Guarantees

| Vector / Failure Mode | Defense Mechanism | Implementation |
| :--- | :--- | :--- |
| **Token Forgery / Timing Attacks** | RS256 JWKS signature check + `crypto.timingSafeEqual` | [`clerk.js`](apps/api/src/clerk.js), [`auth.js`](apps/api/src/auth.js) |
| **Privilege Escalation** | Role-Based Access Control (`admin` vs `member`) + `audit_logs` | [`server.js`](apps/api/src/server.js), [`database.js`](apps/api/src/database.js) |
| **Brute Force / Abuse** | Sliding-window per-key rate limiter (`429` + `Retry-After`) | [`rateLimit.js`](apps/api/src/rateLimit.js) |
| **Secret Leakage in Logs** | Automatic pattern redaction of tokens/keys in JSON logs | [`logger.js`](apps/api/src/logger.js) |
| **Public Exposure of Experimental GW** | Loopback-only URL validation (`localhost`, `127.0.0.1`, `::1`) | [`config.js`](apps/api/src/config.js) |
| **Duplicate Prompt Submission** | `clientRequestId` idempotency guard per conversation | [`database.js`](apps/api/src/database.js), [`server.js`](apps/api/src/server.js) |
| **SQL Injection** | Parameterized prepared statements (`DatabaseSync`) | [`database.js`](apps/api/src/database.js) |

---

## 📁 Repository Topology

<details>
<summary><b>Click to expand full project directory tree</b></summary>

```text
AInOne/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── auth.js          # Timing-safe local token auth, hashing & cookie helpers
│   │   │   ├── clerk.js         # Clerk Frontend API decoder & RS256 JWKS verifier
│   │   │   ├── config.js        # .env loader, strict validation & loopback guard
│   │   │   ├── context.js       # Token-budget conversation context builder
│   │   │   ├── database.js      # node:sqlite engine, migrations & query layer
│   │   │   ├── errors.js        # AppError / GatewayError normalized error classes
│   │   │   ├── gateway.js       # GatewayManager, OmniRouteAdapter, FreeLLMAPIAdapter
│   │   │   ├── logger.js        # Structured JSON logger with secret redaction
│   │   │   ├── rateLimit.js     # Sliding-window rate limiter
│   │   │   ├── server.js        # HTTP server, SPA host & REST/SSE route handlers
│   │   │   └── usage.js         # Token estimator & provider usage normalizer
│   │   └── test/
│   │       ├── config.test.js   # Config & .env parser unit tests
│   │       ├── context.test.js  # Context truncation & tool-degradation tests
│   │       ├── dom.test.js      # SPA shell, Clerk auth gate & CSP header tests
│   │       ├── gateway.test.js  # Model sync & SSE completion persistence tests
│   │       ├── routing.test.js  # Auto-routing profiles & fallback guard tests
│   │       ├── security.test.js # RBAC, rate limit, SQLi & Clerk JWT tests
│   │       ├── smoke-test.mjs   # Zero-dependency live HTTP/SSE smoke test
│   │       ├── ui.test.js       # Frontend logic, SSE parser & markdown tests
│   │       └── usage.test.js    # Usage normalization & fallback estimation tests
│   └── web/
│       └── src/
│           ├── app.js           # Client bootstrap, SSE stream consumer & API client
│           ├── index.html       # Single-page IDE shell & Clerk auth gate
│           ├── markdown.js      # HTML-escaped Markdown & code block renderer
│           ├── store.js         # Client state, theme & recent/favorite model store
│           ├── styles.css       # Dark/light IDE styling & responsive layout
│           ├── ui-logic.js      # Model filtering, SSE parser & date grouping
│           └── views.js         # View renderers (Chat, Models, Agents, Usage, Modals)
├── migrations/
│   ├── 001_gateway_foundation.sql  # Core tables (users, conversations, messages, models, prefs, usage)
│   ├── 002_milestone_50.sql        # Gateway health history & routing profile columns
│   └── 003_security_hardening.sql  # Audit logs & security hardening schema updates
├── infrastructure/
│   ├── ai-gateways/
│   │   ├── freellmapi/          # Local-only FreeLLMAPI gateway & Docker config
│   │   └── omniroute/           # Primary OmniRoute gateway & Docker config
│   ├── docker/                  # Containerization guides
│   ├── documentation/           # Infrastructure guides
│   └── scripts/                 # PowerShell scripts (install, start, stop, health-check)
├── docs/                        # Architecture, security, roadmap & milestone reports
├── team-modules/                # Role-based flat code modules for 5-member collaboration
├── data/                        # Runtime SQLite database (ainone.sqlite)
├── .env.example                 # Environment variable template
├── Dockerfile                   # Non-root Node 22 Alpine production container
└── package.json                 # Scripts (start, dev, test, check)
```

</details>

---

## 📡 API Reference

<details>
<summary><b>Click to expand all 16 REST & SSE endpoints</b></summary>

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Liveness probe, default gateway & gateway list |
| `GET` | `/api/auth/clerk-config` | Public | Browser-safe Clerk publishable configuration |
| `GET` | `/api/auth/me` | Authenticated | Active user profile & `authMode` |
| `POST` | `/api/auth/logout` | Authenticated | Clear auth state / logout |
| `GET` | `/api/gateways` | Authenticated | List configured gateways & latest health |
| `POST` | `/api/gateways/sync` | Authenticated | Health-check gateways & sync model catalog |
| `GET` | `/api/models` | Authenticated | Query synced models with filters |
| `GET` / `PUT` | `/api/preferences` | Authenticated | Read or update gateway & routing preferences |
| `GET` | `/api/usage` | Authenticated | Aggregated token & request usage analytics |
| `GET` / `POST` | `/api/conversations` | Authenticated | List or create conversations |
| `GET` / `PATCH` / `DELETE` | `/api/conversations/:id` | Authenticated | Read, update, or delete a conversation |
| `GET` / `POST` | `/api/conversations/:id/messages` | Authenticated | Fetch history or run non-streaming completion |
| `POST` | `/api/conversations/:id/stream` | Authenticated | Stream real-time SSE chat completion |
| `GET` | `/api/admin/users` | **Admin** | List users *(RBAC protected)* |
| `GET` | `/api/admin/audit-logs` | **Admin** | Inspect security audit logs *(RBAC protected)* |

</details>

---

## ⚙ Environment Configuration

<details>
<summary><b>Click to expand all environment variables (from <code>.env.example</code>)</b></summary>

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8787` | HTTP server port |
| `AINONE_DATA_DIR` | `./data` | Directory storing `ainone.sqlite` |
| `AINONE_LOCAL_AUTH_TOKEN` | *(required, ≥16 chars)* | Bearer token for local developer auth |
| `AINONE_DEV_USER_ID` | `local-developer` | User ID mapped to local developer token |
| `AINONE_ALLOW_REGISTRATION` | `true` | Enable/disable registration flag |
| `AI_REQUEST_TIMEOUT_MS` | `120000` | Upstream gateway timeout (ms) |
| `AI_MAX_REQUEST_BYTES` | `1048576` | Max JSON request payload size (1 MB) |
| `AI_MAX_RETRIES` | `2` | Bounded retry count for gateway calls |
| `AI_RATE_LIMIT_RPM` | `120` | Sliding-window requests-per-minute limit |
| `AI_DEFAULT_GATEWAY` | `omniroute` | Default gateway (`omniroute` or `freellmapi`) |
| `OMNIROUTE_BASE_URL` | `http://localhost:20128/v1` | Primary OmniRoute OpenAI-compatible URL |
| `OMNIROUTE_API_KEY` | *(blank)* | Optional API key for OmniRoute |
| `OMNIROUTE_ENABLED` | `true` | Enable OmniRoute adapter |
| `FREELLMAPI_BASE_URL` | `http://localhost:3001/v1` | Loopback-only experimental gateway URL |
| `FREELLMAPI_API_KEY` | *(blank)* | Optional API key for FreeLLMAPI |
| `FREELLMAPI_ENABLED` | `false` | Enable FreeLLMAPI adapter |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | *(blank)* | Optional Clerk publishable key for browser UI |
| `CLERK_SECRET_KEY` | *(blank)* | Optional Clerk secret key |

</details>

---

## ⚡ Quick Start

### 1️⃣ Local Development (PowerShell)

```powershell
# Copy template and set AINONE_LOCAL_AUTH_TOKEN (16+ characters)
Copy-Item .env.example .env

# Run syntax check (16 files) & full test suite (31 tests)
npm run check
npm test

# Launch AInOne server -> http://localhost:8787
npm start
```

> [!TIP]
> Use `npm run dev` to run `node --watch apps/api/src/server.js` for automatic reloads during backend development.

### 2️⃣ AI Gateways & Live Smoke Verification

```powershell
# Start local OmniRoute / FreeLLMAPI containers & check health
.\infrastructure\scripts\start-ai-infrastructure.ps1
.\infrastructure\scripts\check-ai-health.ps1

# Run live end-to-end smoke test against running server
node apps/api/test/smoke-test.mjs http://localhost:8787
```

### 3️⃣ Production Docker Container

Built on `node:22-alpine`, running as non-root user `node` with a built-in `/health` probe:

```powershell
docker build -t ainone .
docker run --rm -p 8787:8787 --env-file .env ainone
```

---

## 📚 Documentation Index

| Guide | Scope |
| :--- | :--- |
| [GETTING_STARTED.md](docs/GETTING_STARTED.md) | Environment setup, Docker gateway startup & testing |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, adapter pattern & data flow |
| [Database.md](docs/Database.md) | SQLite schema, tables & ordered migrations |
| [Security.md](docs/Security.md) & [SecurityAudit.md](docs/SecurityAudit.md) | Clerk JWKS, RBAC, rate limiting & security audit |
| [ErrorHandling.md](docs/ErrorHandling.md) | Normalized `AppError` / `GatewayError` contract |
| [PROJECT_AUDIT.md](docs/PROJECT_AUDIT.md) | Codebase audit & technical inventory |
| [IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) | Development phases & upcoming milestones |
| [MILESTONE_30_REPORT.md](docs/MILESTONE_30_REPORT.md) & [MILESTONE_50_REPORT.md](docs/MILESTONE_50_REPORT.md) | 30% and 50% milestone engineering reports |

