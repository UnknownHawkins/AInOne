# Architecture

```text
Browser UI
  │ authenticated requests to AInOne only
  ▼
AInOne HTTP server ── local bearer authentication ── SQLite source of truth
  │                                                 ├ conversations/messages
  ▼                                                 ├ model catalog/health
GatewayManager                                       └ usage events
  ├── OmniRouteAdapter  ──> http://localhost:20128/v1 (primary)
  └── FreeLLMAPIAdapter ─> http://localhost:3001/v1 (disabled, local experiment)
```

Adapters share an OpenAI-compatible transport but remain distinct extension points. Each owns `/models`, health, completion, streaming, normalized errors, and usage extraction. A gateway/model identity is `gateway:provider:model_id`; names alone are never treated as unique.

The context builder reads the owned conversation from SQLite, keeps the stored system instruction, uses complete user/assistant/tool messages only, and limits the current foundation to the 40 most recent messages. Gateway local session state is never permanent memory.

`routingMode=automatic` deliberately sends the documented OmniRoute selector `auto`; manual routing sends the exact selected model. No “fast”, “coding”, “intelligence”, or “reliability” IDs are invented: those profiles require verified live catalog/routing metadata and remain a next-milestone capability.
