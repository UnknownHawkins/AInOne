import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, secretValues } from './config.js';
import { createClerkVerifier } from './clerk.js';
import { AInOneDatabase } from './database.js';
import { AppError } from './errors.js';
import { createGatewayManager, GatewayError, ROUTING_PROFILES } from './gateway.js';
import { createLogger } from './logger.js';
import { buildConversationContext } from './context.js';
import { normalizeUsage } from './usage.js';
import { RateLimiter } from './rateLimit.js';
import {
  hashToken,
  parseCookies,
  safeTokenEquals
} from './auth.js';

// Absolute path to the web UI source directory, resolved from this file's location.
// Works regardless of the working directory when the server is started.
const WEB_ROOT = fileURLToPath(new URL('../../../apps/web/src', import.meta.url));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

const DEFAULT_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-dns-prefetch-control': 'off',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()'
};

function corsHeaders(req, config) {
  const origin = req.headers.origin;
  if (!origin || !Array.isArray(config?.corsAllowedOrigins) || !config.corsAllowedOrigins.includes(origin)) {
    return {};
  }
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type',
    vary: 'Origin'
  };
}

function json(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(body));
}

function safeError(error) {
  const isAppErr = error instanceof AppError || error instanceof GatewayError;
  const code = error?.code || 'INTERNAL_ERROR';
  const message = isAppErr ? error.message : 'The server could not process this request.';
  return {
    success: false,
    code,
    message,
    timestamp: new Date().toISOString(),
    error: { code, message }
  };
}

function ownConversation(db, userId, id) {
  const conversation = db.conversation(userId, id);
  if (!conversation) throw new GatewayError('NOT_FOUND', 'Conversation not found.', { status: 404 });
  return conversation;
}

async function readJsonBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new GatewayError('REQUEST_TOO_LARGE', 'Request exceeds the configured size limit.', { status: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('must be object');
    }
    return parsed;
  } catch {
    throw new GatewayError('INVALID_JSON', 'Request body must be a valid JSON object.', { status: 400 });
  }
}

function extractBearer(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (match) return match[1].trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies.ainone_session || null;
}

function clientIp(req) {
  return req.socket?.remoteAddress || 'local';
}

async function authenticate(req, config, db, clerkVerifier) {
  const token = extractBearer(req);
  if (!token) {
    throw new GatewayError('UNAUTHORIZED', 'Authentication bearer token is required.', { status: 401 });
  }
  if (safeTokenEquals(token, config.localAuthToken)) {
    db.ensureUser(config.devUserId, { displayName: 'Local Developer', role: 'admin' });
    return {
      id: config.devUserId,
      email: null,
      displayName: 'Local Developer',
      role: 'admin',
      authMode: 'local-token'
    };
  }
  if (clerkVerifier && token.includes('.')) {
    const clerkPayload = await clerkVerifier(token);
    if (!clerkPayload?.sub) {
      throw new GatewayError('UNAUTHORIZED', 'Invalid or expired Clerk session token.', { status: 401 });
    }
    const clerkUserId = `clerk:${clerkPayload.sub}`;
    const email = clerkPayload.email || null;
    const displayName = clerkPayload.name || clerkPayload.username || email || 'Clerk User';
    const imageUrl = clerkPayload.image_url || clerkPayload.picture || null;
    db.ensureUser(clerkUserId, { email, displayName, role: 'member' });
    const dbUser = db.findUserById(clerkUserId);
    return {
      id: clerkUserId,
      email: dbUser?.email ?? email,
      displayName: dbUser?.display_name ?? displayName,
      imageUrl,
      role: dbUser?.role || 'member',
      authMode: 'clerk'
    };
  }
  throw new GatewayError('UNAUTHORIZED', 'Invalid or expired authentication token.', { status: 401 });
}

function requireRole(user, requiredRole, db, req) {
  if (user.role !== requiredRole) {
    db.appendAuditLog({
      actorUserId: user.id,
      action: 'permission.denied',
      resourceType: 'route',
      resourceId: req.url,
      outcome: 'denied',
      ipAddress: clientIp(req),
      detail: `Required role '${requiredRole}', got '${user.role}'`
    });
    throw new GatewayError('FORBIDDEN', 'Insufficient permissions for this resource.', { status: 403 });
  }
}

function gatewayAbort(timeoutMs, res) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  res.once('close', () => controller.abort());
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

function validateChatInput(input) {
  if (!input || typeof input.message !== 'string' || !input.message.trim()) {
    throw new GatewayError('MESSAGE_REQUIRED', 'A non-empty message is required.', { status: 400 });
  }
  if (input.message.length > 100000) {
    throw new GatewayError('MESSAGE_TOO_LONG', 'Message exceeds the 100,000 character limit.', { status: 413 });
  }
  if (input.routingMode !== undefined && !['manual', 'automatic'].includes(input.routingMode)) {
    throw new GatewayError('INVALID_ROUTING_MODE', "routingMode must be 'manual' or 'automatic'.", { status: 400 });
  }
  if (input.routingProfile !== undefined && !ROUTING_PROFILES.includes(input.routingProfile)) {
    throw new GatewayError('INVALID_ROUTING_PROFILE', `routingProfile must be one of: ${ROUTING_PROFILES.join(', ')}.`, {
      status: 400
    });
  }
  if (input.tools !== undefined && !Array.isArray(input.tools)) {
    throw new GatewayError('INVALID_TOOLS', 'tools must be an array.', { status: 400 });
  }
  if (input.clientRequestId !== undefined && (typeof input.clientRequestId !== 'string' || input.clientRequestId.length > 128)) {
    throw new GatewayError('INVALID_CLIENT_REQUEST_ID', 'clientRequestId must be a short string.', { status: 400 });
  }
}

export function createApp({
  config = loadConfig(process.env, { loadEnvFile: true }),
  db = new AInOneDatabase(config.dataDir),
  manager = createGatewayManager(config),
  logger = createLogger({ secrets: secretValues(config) }),
  clerkVerifier = config.clerk?.enabled
    ? createClerkVerifier({ secretKey: config.clerk.secretKey, frontendApi: config.clerk.frontendApi })
    : null
} = {}) {
  for (const gateway of Object.values(config.gateways)) {
    db.upsertGateway(gateway);
  }
  const limiter = new RateLimiter({ maxRequests: config.rateLimitRpm, windowMs: 60_000 });
  const clerkOrigin = config.clerk?.enabled && config.clerk?.frontendApi
    ? `https://${config.clerk.frontendApi} https://*.clerk.accounts.dev https://*.clerk.com`
    : '';
  const cspHeader = clerkOrigin
    ? `default-src 'self'; script-src 'self' ${clerkOrigin} https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' ${clerkOrigin}; font-src 'self' data: ${clerkOrigin}; img-src 'self' blob: data: https://img.clerk.com ${clerkOrigin}; connect-src 'self' ${clerkOrigin} https://clerk-telemetry.com; frame-src 'self' ${clerkOrigin} https://challenges.cloudflare.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
    : DEFAULT_CSP;

  async function handler(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const path = url.pathname;
    const cors = corsHeaders(req, config);
    res.setHeader('content-security-policy', cspHeader);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...SECURITY_HEADERS, ...cors });
      return res.end();
    }
    for (const [k, v] of Object.entries(cors)) {
      res.setHeader(k, v);
    }

    try {
      if (req.method === 'GET' && path === '/health') {
        if (url.searchParams.get('probe') === 'true') {
          await probeEnabledGateways(db, manager, config, res);
        }
        return json(res, 200, {
          status: 'ok',
          service: 'ainone',
          defaultGateway: config.defaultGateway,
          gateways: db.gateways()
        }, cors);
      }

      if (!path.startsWith('/api/')) {
        return serveStatic(res, path);
      }

      const clientKey = req.headers.authorization
        ? `auth:${hashToken(req.headers.authorization).slice(0, 12)}`
        : `ip:${clientIp(req)}`;
      const rate = limiter.check(clientKey);
      if (!rate.allowed) {
        return json(
          res,
          429,
          safeError(new GatewayError('RATE_LIMITED', 'Too many requests. Please slow down.', { status: 429 })),
          { ...cors, 'retry-after': String(rate.retryAfterSec) }
        );
      }

      // Public Clerk publishable configuration (never exposes secretKey)
      if (req.method === 'GET' && path === '/api/auth/clerk-config') {
        return json(res, 200, {
          data: {
            enabled: Boolean(config.clerk?.enabled),
            publishableKey: config.clerk?.enabled ? config.clerk.publishableKey : null,
            frontendApi: config.clerk?.enabled ? config.clerk.frontendApi : null
          }
        }, cors);
      }

      const user = await authenticate(req, config, db, clerkVerifier);
      const userId = user.id;

      if (req.method === 'GET' && path === '/api/auth/me') {
        return json(res, 200, {
          data: {
            id: user.id,
            email: user.email,
            displayName: user.displayName,
            imageUrl: user.imageUrl || null,
            role: user.role,
            authMode: user.authMode
          }
        }, cors);
      }
      if (req.method === 'POST' && path === '/api/auth/logout') {
        db.appendAuditLog({ actorUserId: userId, action: 'auth.logout', outcome: 'success', ipAddress: clientIp(req) });
        return json(res, 200, { data: { loggedOut: true } }, cors);
      }

      // Admin-only RBAC endpoints
      if (req.method === 'GET' && path === '/api/admin/audit-logs') {
        requireRole(user, 'admin', db, req);
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
        return json(res, 200, { data: db.listAuditLogs(limit) }, cors);
      }
      if (req.method === 'GET' && path === '/api/admin/users') {
        requireRole(user, 'admin', db, req);
        return json(res, 200, { data: db.listUsersSafe() }, cors);
      }

      if (req.method === 'GET' && path === '/api/gateways') {
        return json(res, 200, { data: db.gateways() });
      }

      const healthMatch = path.match(/^\/api\/gateways\/([a-z0-9_-]+)\/health$/i);
      if (req.method === 'GET' && healthMatch) {
        const gatewayId = healthMatch[1];
        if (!config.gateways[gatewayId]) {
          throw new GatewayError('NOT_FOUND', `Unknown gateway '${gatewayId}'.`, { status: 404 });
        }
        const check = await checkSingleGateway(db, manager, gatewayId, config.timeoutMs, res);
        return json(res, 200, { data: { ...check, history: db.gatewayHealthHistory(gatewayId, 10) } });
      }

      if (req.method === 'POST' && path === '/api/gateways/sync') {
        const input = await readJsonBody(req, config.maxRequestBytes);
        if (input.gateway !== undefined && !config.gateways[input.gateway]) {
          throw new GatewayError('INVALID_GATEWAY', `Unknown gateway '${input.gateway}'.`, { status: 400 });
        }
        const ids = input.gateway ? [input.gateway] : manager.configured().map(a => a.config.id);
        const result = [];
        for (const id of ids) {
          const request = gatewayAbort(config.timeoutMs, res);
          const started = performance.now();
          try {
            const models = await manager.syncModels(id, request.signal);
            db.replaceModels(id, models);
            const latencyMs = Math.round(performance.now() - started);
            db.health(id, 'healthy', latencyMs, `Synchronized ${models.length} models`);
            result.push({ gateway: id, models: models.length, status: 'healthy', latencyMs });
          } catch (error) {
            const latencyMs = Math.round(performance.now() - started);
            db.health(id, 'unhealthy', latencyMs, error.code || 'sync failed', error.code);
            result.push({ gateway: id, status: 'unhealthy', latencyMs, error: safeError(error).error });
          } finally {
            request.clear();
          }
        }
        return json(res, 200, { data: result });
      }

      if (req.method === 'GET' && path === '/api/models') {
        const gateway = url.searchParams.get('gateway') || undefined;
        const provider = url.searchParams.get('provider') || undefined;
        const routingProfile = url.searchParams.get('routingProfile') || undefined;
        const search = url.searchParams.get('search') || undefined;
        const available = url.searchParams.has('available')
          ? url.searchParams.get('available') === 'true'
          : undefined;
        return json(res, 200, {
          data: db.models({ gateway, provider, routingProfile, search, available }),
          meta: { providers: db.providers(gateway) }
        });
      }

      if (req.method === 'GET' && path === '/api/preferences') {
        const gateway = url.searchParams.get('gateway') || config.defaultGateway;
        return json(res, 200, { data: db.getPreference(userId, gateway) });
      }
      if (req.method === 'PUT' && path === '/api/preferences') {
        const input = await readJsonBody(req, config.maxRequestBytes);
        const gateway = input.gateway || config.defaultGateway;
        if (!config.gateways[gateway]) {
          throw new GatewayError('INVALID_GATEWAY', `Unknown gateway '${gateway}'.`, { status: 400 });
        }
        const routingMode = input.routingMode || 'automatic';
        const routingProfile = input.routingProfile || 'balanced';
        if (!['manual', 'automatic'].includes(routingMode)) {
          throw new GatewayError('INVALID_ROUTING_MODE', "routingMode must be 'manual' or 'automatic'.", { status: 400 });
        }
        if (!ROUTING_PROFILES.includes(routingProfile)) {
          throw new GatewayError('INVALID_ROUTING_PROFILE', 'Unsupported routingProfile.', { status: 400 });
        }
        const pref = db.setPreference(userId, gateway, {
          modelKey: input.modelKey ?? null,
          routingMode,
          routingProfile
        });
        return json(res, 200, { data: pref });
      }

      if (req.method === 'GET' && path === '/api/usage') {
        return json(res, 200, { data: db.dashboard(userId) });
      }

      if (req.method === 'GET' && path === '/api/conversations') {
        return json(res, 200, { data: db.conversations(userId) });
      }

      if (req.method === 'POST' && path === '/api/conversations') {
        const input = await readJsonBody(req, config.maxRequestBytes);
        if (input.title !== undefined && typeof input.title !== 'string') {
          throw new GatewayError('INVALID_TITLE', 'title must be a string.', { status: 400 });
        }
        if (input.systemInstruction !== undefined && input.systemInstruction !== null && typeof input.systemInstruction !== 'string') {
          throw new GatewayError('INVALID_SYSTEM_INSTRUCTION', 'systemInstruction must be a string.', { status: 400 });
        }
        return json(res, 201, { data: db.createConversation(userId, input.title, input.systemInstruction) });
      }

      const match = path.match(/^\/api\/conversations\/([0-9a-f-]{36})(?:\/(messages|stream))?$/i);
      if (!match) {
        throw new GatewayError('NOT_FOUND', 'API endpoint not found.', { status: 404 });
      }

      const [, conversationId, action] = match;
      const conversation = ownConversation(db, userId, conversationId);

      if (req.method === 'GET' && !action) {
        return json(res, 200, { data: conversation });
      }
      if (req.method === 'PATCH' && !action) {
        const input = await readJsonBody(req, config.maxRequestBytes);
        const updated = db.updateConversation(userId, conversationId, {
          title: typeof input.title === 'string' ? input.title : undefined,
          systemInstruction: typeof input.systemInstruction === 'string' ? input.systemInstruction : undefined
        });
        return json(res, 200, { data: updated });
      }
      if (req.method === 'DELETE' && !action) {
        db.deleteConversation(userId, conversationId);
        return json(res, 200, { data: { deleted: true } });
      }
      if (req.method === 'GET' && action === 'messages') {
        return json(res, 200, { data: db.messages(userId, conversationId) });
      }
      if (req.method === 'POST' && action === 'messages') {
        return await chatOnce(req, res, { config, db, manager, logger, userId, conversation });
      }
      if (req.method === 'POST' && action === 'stream') {
        return await chatStream(req, res, { config, db, manager, logger, userId, conversation });
      }

      throw new GatewayError('METHOD_NOT_ALLOWED', 'Method not allowed.', { status: 405 });
    } catch (error) {
      if (!(error instanceof GatewayError) || error.status >= 500) {
        logger.error('Request failed', { path, method: req.method, code: error.code, message: error.message });
      }
      const extraHeaders = error.retryAfterSec != null ? { 'retry-after': String(error.retryAfterSec) } : {};
      return json(res, error.status || 500, safeError(error), extraHeaders);
    }
  }

  return { handler, db, manager, config, logger };
}

async function checkSingleGateway(db, manager, id, timeoutMs, res) {
  const started = performance.now();
  const abort = gatewayAbort(timeoutMs, res);
  try {
    const adapter = manager.adapter(id);
    const result = await adapter.health(abort.signal);
    db.health(id, result.status, result.latencyMs, result.detail);
    return { gateway: id, ...result };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - started);
    db.health(id, 'unhealthy', latencyMs, error.message, error.code);
    return { gateway: id, status: 'unhealthy', latencyMs, error: safeError(error).error };
  } finally {
    abort.clear();
  }
}

async function probeEnabledGateways(db, manager, config, res) {
  for (const adapter of manager.configured()) {
    await checkSingleGateway(db, manager, adapter.config.id, Math.min(config.timeoutMs, 5000), res);
  }
}

function resolveModelContextInfo(db, gatewayId, routeModel, availableModels) {
  const match = availableModels.find(m => m.model_id === routeModel) ?? db.findModel(gatewayId, routeModel);
  return {
    modelRecord: match,
    contextWindow: match?.context_window ?? null,
    supportsTools: match?.supports_tools !== false && match?.supports_tools !== 0
  };
}

async function prepareChatTurn(req, ctx) {
  const input = await readJsonBody(req, ctx.config.maxRequestBytes);
  validateChatInput(input);

  if (input.clientRequestId) {
    const existing = ctx.db.findMessageByClientRequestId(ctx.conversation.id, input.clientRequestId);
    if (existing) {
      throw new GatewayError('DUPLICATE_REQUEST', 'This message request was already submitted.', { status: 409 });
    }
  }

  const targetGateway = input.gateway || ctx.config.defaultGateway;
  const availableModels = ctx.db.models({ gateway: targetGateway, available: true });
  const route = ctx.manager.resolve({
    gateway: targetGateway,
    model: input.model,
    routingMode: input.routingMode ?? 'manual',
    routingProfile: input.routingProfile ?? 'balanced',
    availableModels
  });

  const modelInfo = resolveModelContextInfo(ctx.db, route.adapter.config.id, route.model, availableModels);
  const targetModelKey = modelInfo.modelRecord?.model_key ?? `${route.adapter.config.id}:${route.model}`;

  ctx.db.addMessage(ctx.conversation.id, {
    role: 'user',
    content: input.message,
    clientRequestId: input.clientRequestId ?? null
  });

  const stored = ctx.db.messages(ctx.userId, ctx.conversation.id);
  const built = buildConversationContext(ctx.conversation, stored, {
    contextWindow: modelInfo.contextWindow,
    targetModelKey,
    supportsTools: modelInfo.supportsTools
  });

  return { input, availableModels, route, modelInfo, built };
}

async function chatOnce(req, res, ctx) {
  const { input, availableModels, route, modelInfo, built } = await prepareChatTurn(req, ctx);

  const started = performance.now();
  const cancel = gatewayAbort(ctx.config.timeoutMs, res);
  let activeRoute = route;
  let fallbackUsed = false;

  try {
    let result;
    try {
      result = await activeRoute.adapter.chat(
        { model: activeRoute.model, messages: built.messages, tools: input.tools },
        { signal: cancel.signal, retries: ctx.config.maxRetries, headers: activeRoute.headers, promptMessages: built.messages }
      );
    } catch (primaryErr) {
      const fb = primaryErr instanceof GatewayError && primaryErr.retryable
        ? ctx.manager.fallbackCandidate({
            primaryGateway: activeRoute.adapter.config.id,
            allowFallback: Boolean(input.allowFallback),
            routingProfile: input.routingProfile ?? 'balanced',
            availableModels
          })
        : null;
      if (!fb) throw primaryErr;
      fallbackUsed = true;
      activeRoute = { ...activeRoute, ...fb };
      result = await activeRoute.adapter.chat(
        { model: activeRoute.model, messages: built.messages, tools: input.tools },
        { signal: cancel.signal, retries: 0, headers: activeRoute.headers, promptMessages: built.messages }
      );
    }

    const latencyMs = Math.round(performance.now() - started);
    const resolvedModel = result.routing?.resolvedModel || result.payload?.model || activeRoute.model;
    const resolvedProvider = result.routing?.provider || modelInfo.modelRecord?.provider || null;

    const assistantId = ctx.db.addMessage(ctx.conversation.id, {
      role: 'assistant',
      content: result.content,
      toolCalls: result.toolCalls,
      gateway: activeRoute.adapter.config.id,
      provider: resolvedProvider,
      modelKey: resolvedModel,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
      usageSource: result.usage.usageSource,
      latencyMs
    });

    ctx.db.updateConversation(ctx.userId, ctx.conversation.id, {
      activeGateway: activeRoute.adapter.config.id,
      activeModel: activeRoute.model
    });

    ctx.db.addUsage({
      userId: ctx.userId,
      conversationId: ctx.conversation.id,
      gateway: activeRoute.adapter.config.id,
      provider: resolvedProvider,
      modelKey: resolvedModel,
      requestedModel: route.model,
      resolvedModel,
      routingMode: route.routingMode,
      routingProfile: activeRoute.routingProfile,
      ...result.usage,
      latencyMs,
      fallbackUsed,
      outcome: 'success'
    });

    return json(res, 200, {
      data: {
        id: assistantId,
        content: result.content,
        toolCalls: result.toolCalls,
        finishReason: result.finishReason,
        usage: result.usage,
        routing: {
          gateway: activeRoute.adapter.config.id,
          requestedModel: route.model,
          resolvedModel,
          fallbackUsed,
          ...(result.routing ?? {})
        },
        context: built.metadata
      }
    });
  } catch (error) {
    const latencyMs = Math.round(performance.now() - started);
    ctx.db.addUsage({
      userId: ctx.userId,
      conversationId: ctx.conversation.id,
      gateway: activeRoute.adapter.config.id,
      modelKey: activeRoute.model,
      requestedModel: route.model,
      routingMode: route.routingMode,
      routingProfile: activeRoute.routingProfile,
      latencyMs,
      fallbackUsed,
      outcome: error.code === 'GATEWAY_RATE_LIMITED' ? 'rate_limited' : 'failure',
      errorCode: error.code
    });
    throw error;
  } finally {
    cancel.clear();
  }
}

async function chatStream(req, res, ctx) {
  const { input, availableModels, route, modelInfo, built } = await prepareChatTurn(req, ctx);

  const assistantId = ctx.db.addMessage(ctx.conversation.id, {
    role: 'assistant',
    content: '',
    gateway: route.adapter.config.id,
    provider: modelInfo.modelRecord?.provider ?? null,
    modelKey: route.model,
    status: 'streaming'
  });

  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no'
  });

  const send = (event, data) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send('meta', {
    messageId: assistantId,
    gateway: route.adapter.config.id,
    requestedModel: route.model,
    routingMode: route.routingMode,
    routingProfile: route.routingProfile,
    context: built.metadata
  });

  const started = performance.now();
  let firstTokenAt;
  let text = '';
  let toolCalls = null;
  let providerUsage = null;
  let streamRouting = null;
  let activeRoute = route;
  let fallbackUsed = false;
  const cancel = gatewayAbort(ctx.config.timeoutMs, res);

  const runStreamAttempt = async attemptRoute => {
    for await (const event of attemptRoute.adapter.stream(
      { model: attemptRoute.model, messages: built.messages, tools: input.tools },
      { signal: cancel.signal, headers: attemptRoute.headers }
    )) {
      if (event.type === 'delta') {
        firstTokenAt ??= performance.now();
        text += event.content;
        send('delta', { content: event.content });
      } else if (event.type === 'tool_calls_delta') {
        firstTokenAt ??= performance.now();
        toolCalls = event.toolCalls;
        send('tool_calls', { toolCalls });
      }
      if (event.providerUsage) providerUsage = event.providerUsage;
      if (event.toolCalls) toolCalls = event.toolCalls;
      if (event.routing) streamRouting = event.routing;
    }
  };

  try {
    try {
      await runStreamAttempt(activeRoute);
    } catch (primaryErr) {
      // Never retry or fail over once partial tokens or tool calls have already streamed to the client.
      const emittedAnyOutput = Boolean(text || toolCalls);
      const fb = !emittedAnyOutput && !cancel.signal.aborted && primaryErr instanceof GatewayError && primaryErr.retryable
        ? ctx.manager.fallbackCandidate({
            primaryGateway: activeRoute.adapter.config.id,
            allowFallback: Boolean(input.allowFallback),
            routingProfile: input.routingProfile ?? 'balanced',
            availableModels
          })
        : null;
      if (!fb) throw primaryErr;
      fallbackUsed = true;
      activeRoute = { ...activeRoute, ...fb };
      await runStreamAttempt(activeRoute);
    }

    const latencyMs = Math.round(performance.now() - started);
    const ttftMs = firstTokenAt ? Math.round(firstTokenAt - started) : null;
    const usage = normalizeUsage(providerUsage, { promptMessages: built.messages, completionText: text });
    const resolvedModel = streamRouting?.resolvedModel || activeRoute.model;
    const resolvedProvider = streamRouting?.provider || modelInfo.modelRecord?.provider || null;

    ctx.db.updateMessage(assistantId, text, 'complete', {
      toolCalls,
      provider: resolvedProvider,
      modelKey: resolvedModel,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      usageSource: usage.usageSource,
      latencyMs,
      ttftMs
    });

    ctx.db.updateConversation(ctx.userId, ctx.conversation.id, {
      activeGateway: activeRoute.adapter.config.id,
      activeModel: activeRoute.model
    });

    ctx.db.addUsage({
      userId: ctx.userId,
      conversationId: ctx.conversation.id,
      gateway: activeRoute.adapter.config.id,
      provider: resolvedProvider,
      modelKey: resolvedModel,
      requestedModel: route.model,
      resolvedModel,
      routingMode: route.routingMode,
      routingProfile: activeRoute.routingProfile,
      ...usage,
      latencyMs,
      ttftMs,
      fallbackUsed,
      outcome: 'success'
    });

    send('done', {
      messageId: assistantId,
      usage,
      toolCalls,
      latencyMs,
      ttftMs,
      fallbackUsed,
      routing: {
        gateway: activeRoute.adapter.config.id,
        requestedModel: route.model,
        resolvedModel,
        ...(streamRouting ?? {})
      },
      context: built.metadata
    });
  } catch (error) {
    const aborted = cancel.signal.aborted;
    const latencyMs = Math.round(performance.now() - started);
    const ttftMs = firstTokenAt ? Math.round(firstTokenAt - started) : null;
    ctx.db.updateMessage(assistantId, text, aborted ? 'cancelled' : 'failed', {
      toolCalls,
      latencyMs,
      ttftMs,
      errorCode: aborted ? 'CANCELLED' : (error.code || 'STREAM_ERROR')
    });
    ctx.db.addUsage({
      userId: ctx.userId,
      conversationId: ctx.conversation.id,
      gateway: activeRoute.adapter.config.id,
      modelKey: activeRoute.model,
      requestedModel: route.model,
      routingMode: route.routingMode,
      routingProfile: activeRoute.routingProfile,
      latencyMs,
      ttftMs,
      fallbackUsed,
      outcome: aborted ? 'cancelled' : error.code === 'GATEWAY_RATE_LIMITED' ? 'rate_limited' : 'failure',
      errorCode: error.code
    });
    send('error', safeError(error));
  } finally {
    cancel.clear();
    res.end();
  }
}

async function serveStatic(res, path) {
  const leaf = basename(path);
  const extension = extname(leaf);
  const requested = !extension ? 'index.html' : leaf;
  const resolvedExt = extname(requested);
  if (!MIME[resolvedExt]) {
    return json(res, 404, safeError(new GatewayError('NOT_FOUND', 'Not found.', { status: 404 })));
  }
  try {
    const file = await readFile(join(WEB_ROOT, requested));
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': MIME[resolvedExt] });
    res.end(file);
  } catch {
    json(res, 404, safeError(new GatewayError('NOT_FOUND', 'Not found.', { status: 404 })));
  }
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) {
  const app = createApp();
  createServer(app.handler).listen(app.config.port, () => {
    app.logger.info(`AInOne listening on http://localhost:${app.config.port}`);
  });
}
