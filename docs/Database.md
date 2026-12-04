# AInOne — Database Design (`node:sqlite`)

> Verified against `migrations/001_gateway_foundation.sql`, `migrations/002_milestone_50.sql`, and `apps/api/src/database.js`.

## 1. Engine & Migration Strategy
- **Engine**: Built-in Node.js `node:sqlite` (`DatabaseSync`), stored at `AINONE_DATA_DIR/ainone.sqlite` with `PRAGMA foreign_keys = ON`.
- **Migrations**: `AInOneDatabase.runMigrations()` tracks applied `.sql` files in `schema_migrations(name PK, applied_at)` and executes `001_gateway_foundation.sql` followed by transactional `002_milestone_50.sql` (ignoring duplicate column errors for idempotency).
- **Seed Data**: `database.js` automatically seeds `ai_gateways` (`omniroute`, `freellmapi`) on startup from `config.gateways`, and lazily ensures `AINONE_DEV_USER_ID` on local-token authentication.

## 2. Entity-Relationship Diagram

```text
users (1) ──────< (N) user_sessions
  │
  ├──< (N) conversations (1) ──────< (N) messages
  │
  ├──< (N) user_model_preferences
  │
  └──< (N) usage_events

ai_gateways (1) ──< (N) ai_models
                └──< (N) gateway_health
```

## 3. Table Specifications

### `users`
- **PK**: `id TEXT PRIMARY KEY` (UUID or `local-developer`)
- **Columns**: `email TEXT`, `display_name TEXT`, `password_hash TEXT` (`scrypt:<salt>:<hash>`), `role TEXT NOT NULL DEFAULT 'member'`, `created_at TEXT`, `updated_at TEXT`
- **Indexes**: `UNIQUE INDEX users_email_idx ON users(email) WHERE email IS NOT NULL`

### `user_sessions`
- **PK**: `token_hash TEXT PRIMARY KEY` (SHA-256 hex of bearer session token)
- **FK**: `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- **Columns**: `label TEXT`, `expires_at TEXT NOT NULL`, `created_at TEXT`
- **Indexes**: `user_sessions_user_idx ON user_sessions(user_id)`

### `conversations`
- **PK**: `id TEXT PRIMARY KEY` (UUID)
- **FK**: `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- **Columns**: `title TEXT NOT NULL DEFAULT 'New conversation'`, `system_instruction TEXT`, `active_gateway TEXT`, `active_model TEXT`, `created_at TEXT`, `updated_at TEXT`
- **Indexes**: `conversations_user_updated_idx ON conversations(user_id, updated_at DESC)`

### `messages`
- **PK**: `id TEXT PRIMARY KEY` (UUID)
- **FK**: `conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE`
- **Columns**: `role TEXT CHECK(role IN ('system','user','assistant','tool'))`, `content TEXT NOT NULL`, `model_key TEXT`, `gateway TEXT`, `provider TEXT`, `status TEXT CHECK(status IN ('streaming','complete','cancelled','failed'))`, `tool_calls TEXT` (JSON), `tool_call_id TEXT`, `name TEXT`, `input_tokens INTEGER`, `output_tokens INTEGER`, `total_tokens INTEGER`, `usage_source TEXT DEFAULT 'unavailable'`, `latency_ms INTEGER`, `ttft_ms INTEGER`, `error_code TEXT`, `client_request_id TEXT`, `created_at TEXT`, `updated_at TEXT`
- **Indexes**:
  - `messages_conversation_created_idx ON messages(conversation_id, created_at ASC)`
  - `UNIQUE INDEX messages_client_req_idx ON messages(conversation_id, client_request_id) WHERE client_request_id IS NOT NULL`

### `ai_gateways`
- **PK**: `id TEXT PRIMARY KEY` (`omniroute` | `freellmapi`)
- **Columns**: `base_url TEXT NOT NULL`, `enabled INTEGER NOT NULL DEFAULT 1`, `experimental INTEGER NOT NULL DEFAULT 0`, `last_health_status TEXT`, `last_health_at TEXT`, `last_error_code TEXT`, `updated_at TEXT`

### `ai_models`
- **PK**: `model_key TEXT PRIMARY KEY` (`gateway:provider:model_id`)
- **FK**: `gateway TEXT NOT NULL REFERENCES ai_gateways(id) ON DELETE CASCADE`
- **Columns**: `provider TEXT NOT NULL`, `model_id TEXT NOT NULL`, `display_name TEXT`, `description TEXT`, `context_window INTEGER`, `input_capabilities TEXT DEFAULT '[]'`, `output_capabilities TEXT DEFAULT '["text"]'`, `supports_tools INTEGER`, `supports_vision INTEGER`, `available INTEGER NOT NULL DEFAULT 1`, `routing_profile TEXT`, `execution_status TEXT`, `raw_metadata TEXT DEFAULT '{}'`, `last_synced_at TEXT NOT NULL`
- **Constraints / Indexes**: `UNIQUE(gateway, provider, model_id)`, `ai_models_gateway_available_idx ON ai_models(gateway, available)`

### `user_model_preferences`
- **PK**: `PRIMARY KEY(user_id, gateway)`
- **FK**: `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- **Columns**: `gateway TEXT NOT NULL`, `model_key TEXT`, `routing_mode TEXT CHECK(routing_mode IN ('automatic','manual'))`, `routing_profile TEXT DEFAULT 'balanced'`, `updated_at TEXT`

### `usage_events`
- **PK**: `id TEXT PRIMARY KEY`
- **FK**: `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL`
- **Columns**: `gateway TEXT NOT NULL`, `provider TEXT`, `model_key TEXT`, `requested_model TEXT`, `resolved_model TEXT`, `routing_mode TEXT`, `routing_profile TEXT`, `input_tokens INTEGER`, `output_tokens INTEGER`, `total_tokens INTEGER`, `usage_source TEXT CHECK(usage_source IN ('provider','estimated','unavailable'))`, `latency_ms INTEGER`, `ttft_ms INTEGER`, `outcome TEXT CHECK(outcome IN ('success','failure','rate_limited','cancelled'))`, `fallback_used INTEGER NOT NULL DEFAULT 0`, `error_code TEXT`, `created_at TEXT`
- **Indexes**: `usage_events_user_created_idx ON usage_events(user_id, created_at DESC)`, `usage_events_gateway_model_idx ON usage_events(gateway, model_key)`

### `gateway_health`
- **PK**: `id TEXT PRIMARY KEY`
- **FK**: `gateway TEXT NOT NULL REFERENCES ai_gateways(id) ON DELETE CASCADE`
- **Columns**: `status TEXT NOT NULL`, `latency_ms INTEGER`, `detail TEXT`, `checked_at TEXT NOT NULL`

## 4. Future PostgreSQL / Prisma Upgrade Path
- AInOne currently uses zero-dependency `node:sqlite` for local-first simplicity. If scaling to multi-instance cloud hosting, map the 9 tables above to a Prisma/PostgreSQL schema (`UUID` PKs, `JSONB` for `tool_calls`/`raw_metadata`, `TIMESTAMPTZ` for timestamps).
