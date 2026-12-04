import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../migrations', import.meta.url));

function parseJsonSafe(raw, fallback) {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export class AInOneDatabase {
  constructor(dataDir) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'ainone.sqlite'));
    this.runMigrations();
  }

  runMigrations() {
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const applied = new Set(
      this.db.prepare('SELECT name FROM schema_migrations').all().map(r => r.name)
    );
    const files = readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
      this.applyMigrationSql(file, sql);
      this.db.prepare('INSERT INTO schema_migrations(name) VALUES(?)').run(file);
    }
  }

  applyMigrationSql(name, sql) {
    // 001 uses CREATE IF NOT EXISTS statements; execute as one block.
    if (name.startsWith('001_')) {
      this.db.exec(sql);
      return;
    }
    // 002+ may include ALTER TABLE ADD COLUMN which SQLite cannot ignore with IF NOT EXISTS.
    const statements = sql
      .split(/;\s*\r?\n/)
      .map(s => s.replace(/--.*$/gm, '').trim())
      .filter(Boolean);

    this.db.exec('BEGIN');
    try {
      for (const stmt of statements) {
        try {
          this.db.exec(stmt);
        } catch (err) {
          if (/duplicate column name/i.test(err.message)) continue;
          throw err;
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  ensureUser(id, { email = null, displayName = null, role = 'member' } = {}) {
    this.db.prepare('INSERT OR IGNORE INTO users(id, email, display_name, role) VALUES(?,?,?,?)').run(id, email, displayName, role);
    if (role === 'admin') {
      this.db.prepare('UPDATE users SET role=? WHERE id=? AND role!=?').run('admin', id, 'admin');
    }
  }

  createUser({ id = randomUUID(), email, displayName = null, passwordHash, role = 'member' }) {
    this.db.prepare(
      'INSERT INTO users(id, email, display_name, password_hash, role) VALUES(?,?,?,?,?)'
    ).run(id, email.toLowerCase(), displayName, passwordHash, role);
    return this.findUserById(id);
  }

  findUserById(id) {
    return this.db.prepare(
      'SELECT id, email, display_name, role, created_at FROM users WHERE id=?'
    ).get(id) ?? null;
  }

  appendAuditLog({ actorUserId = null, action, resourceType = null, resourceId = null, outcome = 'success', ipAddress = null, detail = null }) {
    this.db.prepare(
      `INSERT INTO audit_logs(id, actor_user_id, action, resource_type, resource_id, outcome, ip_address, detail)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(randomUUID(), actorUserId, action, resourceType, resourceId, outcome, ipAddress, detail?.slice(0, 1000) ?? null);
  }

  listAuditLogs(limit = 100) {
    return this.db.prepare(
      `SELECT id, actor_user_id, action, resource_type, resource_id, outcome, ip_address, detail, created_at
       FROM audit_logs ORDER BY created_at DESC, rowid DESC LIMIT ?`
    ).all(limit);
  }

  listUsersSafe() {
    return this.db.prepare(
      'SELECT id, email, display_name, role, mfa_enabled, created_at, updated_at FROM users ORDER BY created_at DESC'
    ).all();
  }

  upsertGateway(gateway) {
    this.db.prepare(`INSERT INTO ai_gateways(id,base_url,enabled,experimental,updated_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET base_url=excluded.base_url, enabled=excluded.enabled, experimental=excluded.experimental, updated_at=CURRENT_TIMESTAMP`)
      .run(gateway.id, gateway.baseUrl, gateway.enabled ? 1 : 0, gateway.experimental ? 1 : 0);
  }

  health(gateway, status, latencyMs, detail, errorCode = null) {
    this.db.prepare('UPDATE ai_gateways SET last_health_status=?,last_health_at=CURRENT_TIMESTAMP,last_error_code=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(status, errorCode, gateway);
    this.db.prepare('INSERT INTO gateway_health(id,gateway,status,latency_ms,detail) VALUES(?,?,?,?,?)')
      .run(randomUUID(), gateway, status, latencyMs, detail?.slice(0, 1000) ?? null);
  }

  gateways() {
    return this.db.prepare(
      'SELECT id,base_url,enabled,experimental,last_health_status,last_health_at,last_error_code FROM ai_gateways ORDER BY id'
    ).all();
  }

  gatewayHealthHistory(gateway, limit = 20) {
    return this.db.prepare(
      'SELECT id,gateway,status,latency_ms,detail,checked_at FROM gateway_health WHERE gateway=? ORDER BY checked_at DESC LIMIT ?'
    ).all(gateway, limit);
  }

  replaceModels(gateway, models) {
    const upsert = this.db.prepare(`INSERT INTO ai_models(
        model_key,gateway,provider,model_id,display_name,description,context_window,
        input_capabilities,output_capabilities,supports_tools,supports_vision,available,
        routing_profile,execution_status,raw_metadata,last_synced_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(model_key) DO UPDATE SET
        display_name=excluded.display_name,
        description=excluded.description,
        context_window=excluded.context_window,
        input_capabilities=excluded.input_capabilities,
        output_capabilities=excluded.output_capabilities,
        supports_tools=excluded.supports_tools,
        supports_vision=excluded.supports_vision,
        available=excluded.available,
        routing_profile=excluded.routing_profile,
        execution_status=excluded.execution_status,
        raw_metadata=excluded.raw_metadata,
        last_synced_at=CURRENT_TIMESTAMP`);

    const syncedKeys = new Set(models.map(m => m.modelKey));

    this.db.exec('BEGIN');
    try {
      const existing = this.db.prepare('SELECT model_key FROM ai_models WHERE gateway=?').all(gateway);
      for (const row of existing) {
        if (!syncedKeys.has(row.model_key)) {
          this.db.prepare('UPDATE ai_models SET available=0, execution_status=? WHERE model_key=?')
            .run('removed', row.model_key);
        }
      }
      for (const m of models) {
        upsert.run(
          m.modelKey,
          gateway,
          m.provider,
          m.modelId,
          m.displayName,
          m.description,
          m.contextWindow,
          JSON.stringify(m.inputCapabilities ?? ['text']),
          JSON.stringify(m.outputCapabilities ?? ['text']),
          m.supportsTools == null ? null : Number(Boolean(m.supportsTools)),
          m.supportsVision == null ? null : Number(Boolean(m.supportsVision)),
          Number(Boolean(m.available)),
          m.routingProfile ?? null,
          m.executionStatus ?? null,
          JSON.stringify(m.raw ?? {})
        );
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  models(filters = {}) {
    const params = [];
    let where = 'WHERE 1=1';
    if (filters.gateway) { where += ' AND gateway=?'; params.push(filters.gateway); }
    if (filters.provider) { where += ' AND provider=?'; params.push(filters.provider); }
    if (filters.routingProfile) { where += ' AND routing_profile=?'; params.push(filters.routingProfile); }
    if (filters.available !== undefined) { where += ' AND available=?'; params.push(filters.available ? 1 : 0); }
    if (filters.search) {
      where += ' AND (model_id LIKE ? OR display_name LIKE ? OR provider LIKE ? OR COALESCE(description, \'\') LIKE ?)';
      const q = `%${filters.search}%`;
      params.push(q, q, q, q);
    }
    return this.db.prepare(`SELECT * FROM ai_models ${where} ORDER BY available DESC, gateway, provider, model_id`)
      .all(...params)
      .map(row => ({
        ...row,
        available: Boolean(row.available),
        supports_tools: row.supports_tools == null ? null : Boolean(row.supports_tools),
        supports_vision: row.supports_vision == null ? null : Boolean(row.supports_vision),
        input_capabilities: parseJsonSafe(row.input_capabilities, ['text']),
        output_capabilities: parseJsonSafe(row.output_capabilities, ['text']),
        raw_metadata: parseJsonSafe(row.raw_metadata, {})
      }));
  }

  providers(gateway) {
    const rows = gateway
      ? this.db.prepare('SELECT DISTINCT provider FROM ai_models WHERE gateway=? ORDER BY provider').all(gateway)
      : this.db.prepare('SELECT DISTINCT provider FROM ai_models ORDER BY provider').all();
    return rows.map(r => r.provider);
  }

  findModel(gateway, modelId) {
    return this.db.prepare(
      'SELECT * FROM ai_models WHERE gateway=? AND model_id=? ORDER BY available DESC LIMIT 1'
    ).get(gateway, modelId) ?? null;
  }

  getPreference(userId, gateway) {
    return this.db.prepare(
      'SELECT user_id, gateway, model_key, routing_mode, routing_profile, updated_at FROM user_model_preferences WHERE user_id=? AND gateway=?'
    ).get(userId, gateway) ?? null;
  }

  setPreference(userId, gateway, { modelKey = null, routingMode = 'automatic', routingProfile = 'balanced' }) {
    this.db.prepare(`INSERT INTO user_model_preferences(user_id, gateway, model_key, routing_mode, routing_profile, updated_at)
      VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, gateway) DO UPDATE SET
        model_key=excluded.model_key,
        routing_mode=excluded.routing_mode,
        routing_profile=excluded.routing_profile,
        updated_at=CURRENT_TIMESTAMP`)
      .run(userId, gateway, modelKey, routingMode, routingProfile);
    return this.getPreference(userId, gateway);
  }

  createConversation(userId, title, systemInstruction) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO conversations(id,user_id,title,system_instruction) VALUES(?,?,?,?)')
      .run(id, userId, title?.slice(0, 200) || 'New conversation', systemInstruction?.slice(0, 8000) || null);
    return this.conversation(userId, id);
  }

  conversations(userId) {
    return this.db.prepare('SELECT * FROM conversations WHERE user_id=? ORDER BY updated_at DESC, rowid DESC').all(userId);
  }

  conversation(userId, id) {
    return this.db.prepare('SELECT * FROM conversations WHERE id=? AND user_id=?').get(id, userId) ?? null;
  }

  updateConversation(userId, id, { title, systemInstruction, activeGateway, activeModel }) {
    const existing = this.conversation(userId, id);
    if (!existing) return null;
    this.db.prepare(
      `UPDATE conversations
       SET title=?, system_instruction=?, active_gateway=?, active_model=?, updated_at=CURRENT_TIMESTAMP
       WHERE id=? AND user_id=?`
    ).run(
      title !== undefined ? (title?.slice(0, 200) || 'New conversation') : existing.title,
      systemInstruction !== undefined ? (systemInstruction?.slice(0, 8000) || null) : existing.system_instruction,
      activeGateway !== undefined ? activeGateway : existing.active_gateway,
      activeModel !== undefined ? activeModel : existing.active_model,
      id,
      userId
    );
    return this.conversation(userId, id);
  }

  deleteConversation(userId, id) {
    const result = this.db.prepare('DELETE FROM conversations WHERE id=? AND user_id=?').run(id, userId);
    return result.changes > 0;
  }

  messages(userId, conversationId) {
    if (!this.conversation(userId, conversationId)) return null;
    return this.db.prepare('SELECT * FROM messages WHERE conversation_id=? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId)
      .map(row => ({
        ...row,
        tool_calls: parseJsonSafe(row.tool_calls, null)
      }));
  }

  findMessageByClientRequestId(conversationId, clientRequestId) {
    if (!clientRequestId) return null;
    return this.db.prepare(
      'SELECT * FROM messages WHERE conversation_id=? AND client_request_id=? LIMIT 1'
    ).get(conversationId, clientRequestId) ?? null;
  }

  addMessage(conversationId, message) {
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO messages(
        id,conversation_id,role,content,model_key,gateway,provider,status,
        tool_calls,tool_call_id,name,input_tokens,output_tokens,total_tokens,
        usage_source,latency_ms,ttft_ms,error_code,client_request_id
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      conversationId,
      message.role,
      message.content ?? '',
      message.modelKey ?? null,
      message.gateway ?? null,
      message.provider ?? null,
      message.status ?? 'complete',
      message.toolCalls ? JSON.stringify(message.toolCalls) : null,
      message.toolCallId ?? null,
      message.name ?? null,
      message.inputTokens ?? null,
      message.outputTokens ?? null,
      message.totalTokens ?? null,
      message.usageSource ?? 'unavailable',
      message.latencyMs ?? null,
      message.ttftMs ?? null,
      message.errorCode ?? null,
      message.clientRequestId ?? null
    );
    this.db.prepare('UPDATE conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?').run(conversationId);
    return id;
  }

  updateMessage(id, content, status, extra = {}) {
    this.db.prepare(
      `UPDATE messages
       SET content=?, status=?, tool_calls=COALESCE(?, tool_calls),
           input_tokens=COALESCE(?, input_tokens), output_tokens=COALESCE(?, output_tokens),
           total_tokens=COALESCE(?, total_tokens), usage_source=COALESCE(?, usage_source),
           latency_ms=COALESCE(?, latency_ms), ttft_ms=COALESCE(?, ttft_ms),
           error_code=COALESCE(?, error_code), provider=COALESCE(?, provider),
           model_key=COALESCE(?, model_key), updated_at=CURRENT_TIMESTAMP
       WHERE id=?`
    ).run(
      content ?? '',
      status,
      extra.toolCalls ? JSON.stringify(extra.toolCalls) : null,
      extra.inputTokens ?? null,
      extra.outputTokens ?? null,
      extra.totalTokens ?? null,
      extra.usageSource ?? null,
      extra.latencyMs ?? null,
      extra.ttftMs ?? null,
      extra.errorCode ?? null,
      extra.provider ?? null,
      extra.modelKey ?? null,
      id
    );
  }

  addUsage(event) {
    this.db.prepare(
      `INSERT INTO usage_events(
        id,user_id,conversation_id,gateway,provider,model_key,
        input_tokens,output_tokens,total_tokens,usage_source,
        latency_ms,ttft_ms,outcome,fallback_used,error_code,
        requested_model,resolved_model,routing_mode,routing_profile
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      randomUUID(),
      event.userId,
      event.conversationId ?? null,
      event.gateway,
      event.provider ?? null,
      event.modelKey ?? null,
      event.inputTokens ?? null,
      event.outputTokens ?? null,
      event.totalTokens ?? null,
      event.usageSource ?? 'unavailable',
      event.latencyMs ?? null,
      event.ttftMs ?? null,
      event.outcome,
      Number(Boolean(event.fallbackUsed)),
      event.errorCode ?? null,
      event.requestedModel ?? null,
      event.resolvedModel ?? null,
      event.routingMode ?? null,
      event.routingProfile ?? null
    );
  }

  dashboard(userId) {
    const summary = this.db.prepare(
      `SELECT
        COUNT(*) AS requests,
        SUM(outcome='success') AS successful,
        SUM(outcome='failure') AS failed,
        SUM(outcome='rate_limited') AS rate_limited,
        SUM(outcome='cancelled') AS cancelled,
        SUM(fallback_used) AS fallback_events,
        SUM(COALESCE(input_tokens,0)) AS input_tokens,
        SUM(COALESCE(output_tokens,0)) AS output_tokens,
        SUM(COALESCE(total_tokens,0)) AS total_tokens,
        SUM(usage_source='provider') AS provider_reported_count,
        SUM(usage_source='estimated') AS estimated_count,
        SUM(usage_source='unavailable') AS unavailable_count,
        ROUND(AVG(latency_ms)) AS avg_latency_ms,
        ROUND(AVG(ttft_ms)) AS avg_ttft_ms
      FROM usage_events WHERE user_id=?`
    ).get(userId);

    const byGateway = this.db.prepare(
      `SELECT
        gateway,
        COUNT(*) AS requests,
        SUM(outcome='success') AS successful,
        SUM(outcome='failure') AS failed,
        SUM(outcome='rate_limited') AS rate_limited,
        SUM(fallback_used) AS fallback_events,
        SUM(COALESCE(input_tokens,0)) AS input_tokens,
        SUM(COALESCE(output_tokens,0)) AS output_tokens,
        SUM(COALESCE(total_tokens,0)) AS total_tokens,
        ROUND(AVG(latency_ms)) AS avg_latency_ms,
        ROUND(AVG(ttft_ms)) AS avg_ttft_ms
      FROM usage_events WHERE user_id=? GROUP BY gateway ORDER BY requests DESC`
    ).all(userId);

    const byModel = this.db.prepare(
      `SELECT
        gateway,
        model_key,
        COUNT(*) AS requests,
        SUM(outcome='success') AS successful,
        SUM(outcome='failure') AS failed,
        SUM(outcome='rate_limited') AS rate_limited,
        SUM(fallback_used) AS fallback_events,
        SUM(COALESCE(input_tokens,0)) AS input_tokens,
        SUM(COALESCE(output_tokens,0)) AS output_tokens,
        SUM(COALESCE(total_tokens,0)) AS total_tokens,
        SUM(usage_source='provider') AS provider_reported_count,
        SUM(usage_source='estimated') AS estimated_count,
        ROUND(AVG(latency_ms)) AS avg_latency_ms,
        ROUND(AVG(ttft_ms)) AS avg_ttft_ms
      FROM usage_events WHERE user_id=? GROUP BY gateway, model_key ORDER BY requests DESC`
    ).all(userId);

    const recentEvents = this.db.prepare(
      `SELECT id, gateway, provider, model_key, requested_model, resolved_model,
              routing_mode, routing_profile, input_tokens, output_tokens, total_tokens,
              usage_source, latency_ms, ttft_ms, outcome, fallback_used, error_code, created_at
       FROM usage_events WHERE user_id=? ORDER BY created_at DESC, rowid DESC LIMIT 25`
    ).all(userId);

    return { summary, byGateway, byModel, recentEvents };
  }
}
