# AInOne

Local-first unified AI gateway workspace integrating **OmniRoute** (primary gateway) and **FreeLLMAPI** (local-only experimental gateway) behind a single normalized API, SQLite persistence layer, and web UI.

## Key Capabilities

- **Unified Gateway Abstraction** (`apps/api/src/gateway.js`): Normalized adapter layer for `omniroute` (`http://localhost:20128/v1`) and `freellmapi` (`http://localhost:3001/v1`), with bounded retries, pre-stream fallback guarding, and normalized error handling.
- **Model Routing Profiles**: Supports `manual` selection as well as `automatic` routing profiles (`balanced`, `fast`, `intelligence`, `reliability`, `coding`) mapped to each gateway's native strategy (`auto/*` for OmniRoute, `auto:*` for FreeLLMAPI).
- **SQLite Persistence & Migrations** (`apps/api/src/database.js`, `migrations/`): Uses Node.js built-in `node:sqlite` for users, sessions, conversations, messages, model catalog, preferences, gateway health, and token usage events.
- **SSE Chat Streaming & Context Builder** (`apps/api/src/server.js`, `apps/api/src/context.js`): Chunk-safe SSE streaming, client disconnect cancellation, idempotency via `clientRequestId`, and token-budget-aware context construction.
- **Authentication & Security** (`apps/api/src/auth.js`, `apps/api/src/rateLimit.js`, `apps/api/src/logger.js`): Scrypt password hashing, SHA-256 session tokens, timing-safe local token comparison, sliding-window rate limiting, and log secret redaction.
- **Web Dashboard** (`apps/web/src/`): Vanilla HTML/CSS/JS UI for chat, gateway/model filtering, availability indicators, and usage analytics.

## Quick Start

See [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) for setup instructions, or run:

```powershell
npm run check
npm test
npm start
```

## Documentation

- [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) — Setup, Docker gateway startup, and testing
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture and adapter design
- [docs/PROJECT_AUDIT.md](docs/PROJECT_AUDIT.md) — Codebase discovery and audit
- [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) — Milestone roadmap
- [docs/MILESTONE_50_REPORT.md](docs/MILESTONE_50_REPORT.md) — 50% milestone report
