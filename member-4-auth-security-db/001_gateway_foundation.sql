PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New conversation',
  system_instruction TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS conversations_user_updated_idx ON conversations(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('system','user','assistant','tool')),
  content TEXT NOT NULL,
  model_key TEXT,
  gateway TEXT,
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'complete' CHECK(status IN ('streaming','complete','cancelled','failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS messages_conversation_created_idx ON messages(conversation_id, created_at ASC);
CREATE TABLE IF NOT EXISTS ai_gateways (
  id TEXT PRIMARY KEY,
  base_url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  experimental INTEGER NOT NULL DEFAULT 0,
  last_health_status TEXT,
  last_health_at TEXT,
  last_error_code TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ai_models (
  model_key TEXT PRIMARY KEY,
  gateway TEXT NOT NULL REFERENCES ai_gateways(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  display_name TEXT,
  description TEXT,
  context_window INTEGER,
  input_capabilities TEXT NOT NULL DEFAULT '[]',
  output_capabilities TEXT NOT NULL DEFAULT '["text"]',
  supports_tools INTEGER,
  supports_vision INTEGER,
  available INTEGER NOT NULL DEFAULT 1,
  raw_metadata TEXT NOT NULL DEFAULT '{}',
  last_synced_at TEXT NOT NULL,
  UNIQUE(gateway, provider, model_id)
);
CREATE INDEX IF NOT EXISTS ai_models_gateway_available_idx ON ai_models(gateway, available);
CREATE TABLE IF NOT EXISTS user_model_preferences (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gateway TEXT NOT NULL,
  model_key TEXT,
  routing_mode TEXT NOT NULL DEFAULT 'automatic' CHECK(routing_mode IN ('automatic','manual')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(user_id, gateway)
);
CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  gateway TEXT NOT NULL,
  provider TEXT,
  model_key TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  total_tokens INTEGER,
  usage_source TEXT NOT NULL DEFAULT 'provider' CHECK(usage_source IN ('provider','estimated','unavailable')),
  latency_ms INTEGER,
  ttft_ms INTEGER,
  outcome TEXT NOT NULL CHECK(outcome IN ('success','failure','rate_limited','cancelled')),
  fallback_used INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS usage_events_user_created_idx ON usage_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS usage_events_gateway_model_idx ON usage_events(gateway, model_key);
CREATE TABLE IF NOT EXISTS gateway_health (
  id TEXT PRIMARY KEY,
  gateway TEXT NOT NULL REFERENCES ai_gateways(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  latency_ms INTEGER,
  detail TEXT,
  checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
