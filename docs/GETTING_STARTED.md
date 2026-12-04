# Getting Started with AInOne

This guide walks through setting up **AInOne** locally on Windows with **OmniRoute** (primary gateway) and **FreeLLMAPI** (optional local experimental gateway).

## Prerequisites

- **Node.js `>= 22.22.2`** (required for built-in `node:sqlite`, `node:test`, and OmniRoute compatibility)
- **Docker Desktop** (with WSL2 backend recommended on Windows) for running AI gateway containers
- **Git**

## 1. Environment Configuration

Copy `.env.example` to `.env` (or use the generated `.env` in the workspace root) and set a strong `AINONE_LOCAL_AUTH_TOKEN` (>= 16 characters):

```env
PORT=8787
AINONE_DATA_DIR=./data
AINONE_LOCAL_AUTH_TOKEN=<your-random-secret-token>
AI_DEFAULT_GATEWAY=omniroute
OMNIROUTE_BASE_URL=http://localhost:20128/v1
OMNIROUTE_API_KEY=
OMNIROUTE_ENABLED=true
FREELLMAPI_BASE_URL=http://localhost:3001/v1
FREELLMAPI_API_KEY=
FREELLMAPI_ENABLED=false
```

> **Note:** Never commit `.env` or expose gateway API keys in frontend code. `FREELLMAPI_BASE_URL` is enforced to loopback (`localhost` / `127.0.0.1` / `::1`) by `apps/api/src/config.js`.

## 2. Start AI Gateway Infrastructure (Optional / Live Gateways)

Make sure **Docker Desktop** is running, then start OmniRoute:

```powershell
.\infrastructure\scripts\start-ai-infrastructure.ps1 -OmniRouteOnly
```

To also start the local-only experimental FreeLLMAPI gateway:

```powershell
.\infrastructure\scripts\start-ai-infrastructure.ps1
```

Check gateway health:

```powershell
.\infrastructure\scripts\check-ai-health.ps1
```

Once OmniRoute is up, open `http://localhost:20128`, complete onboarding, configure at least one upstream provider, and copy an API key into `.env` (`OMNIROUTE_API_KEY`) if authentication is enabled.

## 3. Start the AInOne Server

```powershell
npm start
```

Open `http://localhost:8787` in your browser.

## 4. Run Verification & Tests

```powershell
# Syntax check all backend and frontend JavaScript files
npm run check

# Run unit and integration test suites (uses mock fetch, no Docker required)
npm test

# Run the live HTTP smoke test against a running AInOne server
node apps/api/test/smoke-test.mjs
```
