# AInOne — AI Gateway Integration Plan (OmniRoute & FreeLLMAPI)

## 1. Strategic Architecture

```text
AInOne Backend (apps/api/src/server.js)
        │
        ▼
GatewayManager (apps/api/src/gateway.js)
   ├── OmniRouteAdapter  ──> http://localhost:20128/v1  (Primary Multi-Provider Gateway)
   └── FreeLLMAPIAdapter ──> http://localhost:3001/v1   (Local-Only Experimental Gateway)
```

- **Model Identity**: Keyed strictly by `gateway:provider:modelId` so identically named models across gateways never collide.
- **Credential Isolation**: All gateway API keys (`OMNIROUTE_API_KEY`, `FREELLMAPI_API_KEY`) remain strictly server-side in `.env` and are never exposed to browser code.

## 2. OmniRoute (Primary Gateway)
- **Repository**: `infrastructure/ai-gateways/omniroute/source/` (`v3.8.55`, Next.js, MIT, port `20128`).
- **Health & Catalog**: `GET /api/health`, `HEAD /v1/models`, `GET /v1/models`, `GET /v1/models/health`.
- **Auto Routing**: Supports `auto`, `auto/fast`, `auto/smart`, `auto/lkgp`, `auto/coding`.
- **Required Env**: `OMNIROUTE_BASE_URL`, `OMNIROUTE_API_KEY`, `OMNIROUTE_ENABLED=true`.

## 3. FreeLLMAPI (Private Experimental Gateway)
- **Repository**: `infrastructure/ai-gateways/freellmapi/source/` (`v0.2.1`, Express, port `3001`).
- **Architectural Constraint**: Single-user tool without multi-tenant auth. Disabled by default (`FREELLMAPI_ENABLED=false`), enforced to loopback URLs in `config.js`, and excluded from automatic fallback in `GatewayManager.fallbackCandidate()`.
- **Required Env**: `FREELLMAPI_BASE_URL=http://localhost:3001/v1`, `FREELLMAPI_API_KEY`, `FREELLMAPI_ENABLED=false`.

## 4. Remaining Live Verification Work
1. Start Docker Desktop and launch OmniRoute via `.\infrastructure\scripts\start-ai-infrastructure.ps1 -OmniRouteOnly`.
2. Provision a valid `OMNIROUTE_API_KEY` in the OmniRoute dashboard (`http://localhost:20128`) and set it in `.env`.
3. Run `POST /api/gateways/sync` and verify live chat streaming.
