# Docker Infrastructure Isolation Guide

Both upstream gateways ship their own official `docker-compose.yml` definitions inside `infrastructure/ai-gateways/*/source/`. They are kept **separate** on purpose:

| Gateway | Compose Project | Default Port | Health Probe | Persistent Storage | Binding |
| --- | --- | --- | --- | --- | --- |
| **OmniRoute** | `infrastructure/ai-gateways/omniroute/source/docker-compose.yml` (`--profile base`) | `20128` (dashboard/API), `20129` (split API), `20132` (WS), `6379` (Redis) | `GET /api/health` | `./data:/app/data` + `omniroute-redis-data` | `127.0.0.1` |
| **FreeLLMAPI** | `infrastructure/ai-gateways/freellmapi/source/docker-compose.yml` | `3001` | `GET /api/ping` | `freellmapi-data:/app/server/data` | `127.0.0.1` |

## Why they are not merged

- Both define independent SQLite stores, encryption keys (`API_KEY_SECRET` / `STORAGE_ENCRYPTION_KEY` vs `ENCRYPTION_KEY`), healthcheck scripts, and network assumptions.
- OmniRoute uses Compose profiles (`base`, `web`, `cli`, `host`) plus an optional Redis sidecar.
- FreeLLMAPI is strictly single-user local experimental infrastructure and must remain loopback-bound (`HOST_BIND=127.0.0.1`).
- Starting and stopping them as separate Compose projects via `infrastructure/scripts/start-ai-infrastructure.ps1` and `stop-ai-infrastructure.ps1` preserves independent restarts, upgrades, and data persistence.
