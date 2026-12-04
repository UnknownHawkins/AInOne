-- Enterprise security hardening (idempotent via schema_migrations)

ALTER TABLE users ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN totp_secret_enc TEXT;
ALTER TABLE users ADD COLUMN recovery_codes_hash TEXT;
ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TEXT;

ALTER TABLE user_sessions ADD COLUMN session_id TEXT;
ALTER TABLE user_sessions ADD COLUMN user_agent TEXT;
ALTER TABLE user_sessions ADD COLUMN ip_address TEXT;
ALTER TABLE user_sessions ADD COLUMN last_seen_at TEXT;
ALTER TABLE user_sessions ADD COLUMN refresh_token_hash TEXT;
ALTER TABLE user_sessions ADD COLUMN refresh_expires_at TEXT;

CREATE INDEX IF NOT EXISTS user_sessions_id_idx ON user_sessions(session_id);
CREATE INDEX IF NOT EXISTS user_sessions_refresh_idx ON user_sessions(refresh_token_hash);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  outcome TEXT NOT NULL CHECK(outcome IN ('success','denied','failure')),
  ip_address TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON audit_logs(actor_user_id, created_at DESC);
