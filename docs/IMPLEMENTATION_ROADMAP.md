# Implementation roadmap

## Completed foundation

1. Add isolated upstream install/start/stop/health scripts.
2. Add SQLite migration and server-side model/conversation/usage persistence.
3. Add a unified adapter contract and OpenAI-compatible OmniRoute/FreeLLMAPI adapters.
4. Add a browser model selector and SSE chat UI.
5. Add integration tests with a protocol-faithful local gateway mock.

## Next gated work

1. Restore GitHub access, run both installers, inspect their checked-out Compose configurations, then start each independently.
2. Configure an OmniRoute API key and provider route; synchronize live models and execute live model/chat/stream checks.
3. Configure FreeLLMAPI locally with a personal unified key only; confirm it is loopback-only, then run experimental checks.
4. Replace local-token development authentication with the selected production identity provider before any multi-user deployment.
5. Add production migration tooling, external secrets manager, rate limiter, and frontend E2E tests once a deployment platform exists.
