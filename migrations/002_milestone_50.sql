-- Milestone 50% schema extensions (idempotent via schema_migrations tracking)

ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member';

CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users(email) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions(user_id);

ALTER TABLE conversations ADD COLUMN active_gateway TEXT;
ALTER TABLE conversations ADD COLUMN active_model TEXT;

ALTER TABLE messages ADD COLUMN tool_calls TEXT;
ALTER TABLE messages ADD COLUMN tool_call_id TEXT;
ALTER TABLE messages ADD COLUMN name TEXT;
ALTER TABLE messages ADD COLUMN input_tokens INTEGER;
ALTER TABLE messages ADD COLUMN output_tokens INTEGER;
ALTER TABLE messages ADD COLUMN total_tokens INTEGER;
ALTER TABLE messages ADD COLUMN usage_source TEXT DEFAULT 'unavailable';
ALTER TABLE messages ADD COLUMN latency_ms INTEGER;
ALTER TABLE messages ADD COLUMN ttft_ms INTEGER;
ALTER TABLE messages ADD COLUMN error_code TEXT;
ALTER TABLE messages ADD COLUMN client_request_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS messages_client_req_idx
  ON messages(conversation_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

ALTER TABLE ai_models ADD COLUMN routing_profile TEXT;
ALTER TABLE ai_models ADD COLUMN execution_status TEXT;

ALTER TABLE user_model_preferences ADD COLUMN routing_profile TEXT DEFAULT 'balanced';

ALTER TABLE usage_events ADD COLUMN requested_model TEXT;
ALTER TABLE usage_events ADD COLUMN resolved_model TEXT;
ALTER TABLE usage_events ADD COLUMN routing_mode TEXT;
ALTER TABLE usage_events ADD COLUMN routing_profile TEXT;
