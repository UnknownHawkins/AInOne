# AInOne — 50% milestone report

Date: 2026-11-29

## Delivery status

| Deliverable | Status | Evidence |
| --- | --- | --- |
| Existing architecture audited | COMPLETE | [`PROJECT_AUDIT.md`](PROJECT_AUDIT.md) records the empty workspace and absent Git/app stack. |
| Infrastructure repositories installed | BLOCKED | Git clones failed because the configured `127.0.0.1` proxy was unreachable. Reviewable clone installers are present. |
| OmniRoute adapter | PARTIALLY COMPLETE | Server adapter, `/models`, completion, SSE, errors, retries, usage and documented `auto` routing are implemented; live service not installable here. |
| FreeLLMAPI isolated experimental adapter | PARTIALLY COMPLETE | Separate disabled-by-default adapter and local-only operational restrictions are implemented; live service unavailable. |
| Unified gateway interface | COMPLETE | `GatewayManager`, concrete adapters, normalized errors/usage, and model identity are implemented. |
| Model catalog and selection | COMPLETE | Catalog synchronization/persistence APIs and browser gateway/model/search/availability controls are implemented and tested against a protocol-faithful mock. |
| Chat completion and SSE | COMPLETE | Persisted streaming chat, chunk-safe SSE parser, cancel signal, error events, and usage tracking are implemented and tested. |
| Conversation persistence/context | COMPLETE | SQLite conversations/messages with ownership query, system instruction and 40-message bounded context builder. |
| Usage foundation | COMPLETE | Request outcome, tokens, source, latency, TTFT, gateway/model and fallback field schema plus aggregate API. |
| Security baseline | PARTIALLY COMPLETE | Server-only credentials, required local bearer auth, request limits, bounded retries, timeouts, safe errors, ownership filtering. A production IdP/rate limiter/secrets manager cannot be selected from an empty project. |
| Essential automated tests | COMPLETE | `npm test`: 2 passed; protocol mock verifies model sync, authenticated SSE, persistence, usage and unauthenticated rejection. |

## New files

- `apps/api/src/{config,database,gateway,server}.js`
- `apps/api/test/gateway.test.js`
- `apps/web/src/{index,app,styles}.{html,js,css}`
- `migrations/001_gateway_foundation.sql`
- `infrastructure/scripts/*.ps1`
- `infrastructure/documentation/README.md`
- `docs/{PROJECT_AUDIT,IMPLEMENTATION_ROADMAP,ARCHITECTURE}.md`
- `package.json`, `.env.example`, `.gitignore`

## Installation and operation

1. Restore normal GitHub network access, then run `powershell -ExecutionPolicy Bypass -File infrastructure/scripts/install-omniroute.ps1` and `.../install-freellmapi.ps1`.
2. Review each official `source/.env.example`, create each private `source/.env`, and configure providers/keys in their own product dashboards. Do not commit either file.
3. Start the independent upstream projects with `infrastructure/scripts/start-ai-infrastructure.ps1`; verify them with `check-ai-health.ps1 -OmniRouteApiKey <key> -FreeLLMAPIKey <key>`.
4. Set the AInOne server environment listed below and run `npm start`. Open `http://localhost:8787`; enter the local bearer token for this development-only foundation.

Required configuration: `AINONE_LOCAL_AUTH_TOKEN` (16+ chars), `OMNIROUTE_BASE_URL`, `OMNIROUTE_API_KEY` when OmniRoute authentication is enabled. Optional: `FREELLMAPI_BASE_URL`, `FREELLMAPI_API_KEY`, `FREELLMAPI_ENABLED=true`, `AI_DEFAULT_GATEWAY`, `AI_REQUEST_TIMEOUT_MS`, `AI_MAX_REQUEST_BYTES`, `AINONE_DATA_DIR`, `PORT`.

FreeLLMAPI remains `FREELLMAPI_ENABLED=false` by default. It is single-user/local experimental infrastructure; never publish it or use a shared account/quotas for AInOne customers.

## API surface

- `GET /health`
- `GET /api/gateways`, `POST /api/gateways/sync`
- `GET /api/models`, `GET /api/usage`
- `GET|POST /api/conversations`
- `GET /api/conversations/:id/messages`
- `POST /api/conversations/:id/messages` (non-streaming)
- `POST /api/conversations/:id/stream` (SSE)

All `/api/*` endpoints require `Authorization: Bearer <AINONE_LOCAL_AUTH_TOKEN>`; this token and all gateway keys remain server-side.

## Verification results

| Check | Result |
| --- | --- |
| `npm run check` | PASS — server and browser JavaScript syntax checked. |
| `npm test` | PASS — 2/2 tests passed in `--test-isolation=none` mode, required by this sandbox because worker spawning is denied. |
| Local application startup | PASS — launched on port 8791 with an ephemeral data directory; `GET /health` returned `status: ok` and registered the two configured gateways. |
| Docker CLI/Compose availability | PASS — Docker 29.6.2 / Compose 5.3.1 present. |
| Official source clone | BLOCKED — proxy connection failure; no fabricated source or gateway success claimed. |
| Live gateway/startup/integration test | BLOCKED — depends on the unavailable official source clone and user-provisioned gateway keys/providers. |

## Known limitations and next milestone

- No real project source existed to integrate with; this is a clean Node/SQLite foundation, not a replacement of an existing product architecture.
- Production authentication, authorization, external secrets, and rate limiting require a chosen existing platform/IdP before a multi-user deployment.
- Routing profiles such as fast/coding/reliable are intentionally not fabricated. Only manual model selection and documented OmniRoute `auto` routing are activated until live catalog metadata and gateway profile APIs are verified.
- Tool calling is forwarded to compatible gateways but no application-side tool executor is provided; untrusted tool requests never execute commands.
- FreeLLMAPI must remain loopback/local personal experimentation.
- After connectivity is restored, complete the official clone/start procedure, record actual Compose ports/volumes/health endpoints, and run live model, completion, stream, failure, and restart persistence verification.
