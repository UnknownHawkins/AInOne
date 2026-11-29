import { normalizeUsage } from './usage.js';

export const ROUTING_PROFILES = ['balanced', 'fast', 'intelligence', 'reliability', 'coding'];

export class GatewayError extends Error {
  constructor(code, message, { status = 502, retryable = false, retryAfterSec = null, detail } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfterSec = retryAfterSec;
    this.detail = detail;
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function buildModelKey(gateway, provider, id) {
  return `${gateway}:${provider}:${id}`;
}

function originFromBaseUrl(baseUrl) {
  const parsed = new URL(baseUrl);
  return `${parsed.protocol}//${parsed.host}`;
}

function parseRetryAfter(headers) {
  const raw = headers?.get?.('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const dateMs = Date.parse(raw);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return null;
}

function errorFromResponse(response, body) {
  const rawCode = body?.error?.code || body?.code;
  const message = body?.error?.message || body?.message || `Gateway returned HTTP ${response.status}`;
  const retryAfterSec = parseRetryAfter(response.headers);

  let code = 'GATEWAY_REQUEST_REJECTED';
  let status = 502;
  let retryable = false;

  if (response.status === 401 || response.status === 403) {
    code = 'GATEWAY_AUTH_FAILED';
    status = 502;
  } else if (response.status === 429) {
    code = 'GATEWAY_RATE_LIMITED';
    status = 429;
    retryable = true;
  } else if (response.status === 408 || response.status === 504) {
    code = 'GATEWAY_TIMEOUT';
    status = 504;
    retryable = true;
  } else if (response.status >= 500) {
    code = 'GATEWAY_UNAVAILABLE';
    status = 502;
    retryable = true;
  } else if (response.status === 400 || response.status === 404 || response.status === 422) {
    code = 'GATEWAY_REQUEST_REJECTED';
    status = response.status;
  }

  return new GatewayError(code, message, {
    status,
    retryable,
    retryAfterSec,
    detail: { upstreamStatus: response.status, upstreamCode: rawCode }
  });
}

function extractRoutingHeaders(headers) {
  if (!headers?.get) return null;
  const routedVia = headers.get('x-routed-via');
  const fallbackAttempts = headers.get('x-fallback-attempts');
  const fallbackTrail = headers.get('x-fallback-trail');
  const provider = headers.get('x-provider') || headers.get('x-omniroute-provider');
  const model = headers.get('x-model') || headers.get('x-omniroute-model');
  if (!routedVia && !fallbackAttempts && !fallbackTrail && !provider && !model) return null;
  return {
    ...(routedVia ? { routedVia } : {}),
    ...(fallbackAttempts ? { fallbackAttempts: Number(fallbackAttempts) } : {}),
    ...(fallbackTrail ? { fallbackTrail } : {}),
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {})
  };
}

function mergeToolCallDeltas(accumulator, deltas) {
  for (const delta of deltas) {
    const idx = delta.index ?? 0;
    if (!accumulator[idx]) {
      accumulator[idx] = {
        id: delta.id || '',
        type: delta.type || 'function',
        function: { name: delta.function?.name || '', arguments: delta.function?.arguments || '' }
      };
    } else {
      if (delta.id) accumulator[idx].id = delta.id;
      if (delta.type) accumulator[idx].type = delta.type;
      if (delta.function?.name) accumulator[idx].function.name += delta.function.name;
      if (delta.function?.arguments) accumulator[idx].function.arguments += delta.function.arguments;
    }
  }
}

/**
 * Base gateway adapter defining the normalized contract implemented by all adapters.
 */
export class BaseGatewayAdapter {
  constructor(config, { fetchImpl = fetch } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  headers() {
    return {
      'content-type': 'application/json',
      ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {})
    };
  }

  async request(path, options = {}, signal) {
    const targetUrl = path.startsWith('http://') || path.startsWith('https://')
      ? path
      : `${this.config.baseUrl}${path}`;
    const mergedHeaders = { ...this.headers(), ...(options.headers ?? {}) };
    for (const [k, v] of Object.entries(mergedHeaders)) {
      if (v === undefined) delete mergedHeaders[k];
    }

    let response;
    try {
      response = await this.fetchImpl(targetUrl, { ...options, headers: mergedHeaders, signal });
    } catch (cause) {
      if (cause?.name === 'AbortError') {
        throw new GatewayError('GATEWAY_TIMEOUT', 'The gateway request timed out or was cancelled.', {
          status: 504,
          retryable: false
        });
      }
      throw new GatewayError('GATEWAY_CONNECTION_FAILED', `Unable to reach AI gateway '${this.config.id}'.`, {
        status: 503,
        retryable: true
      });
    }

    if (!response.ok) {
      let body = {};
      try {
        body = await response.json();
      } catch {
        body = {};
      }
      throw errorFromResponse(response, body);
    }
    return response;
  }

  async health(signal) {
    const started = performance.now();
    await this.request('/models', { method: 'GET', headers: { 'content-type': undefined } }, signal);
    return {
      status: 'healthy',
      latencyMs: Math.round(performance.now() - started),
      detail: 'Gateway /models endpoint responded'
    };
  }

  async validateAuth(signal) {
    return this.health(signal);
  }

  normalizeModel(raw, healthEntry = null) {
    const id = raw.id;
    if (typeof id !== 'string' || !id) {
      throw new GatewayError('GATEWAY_INVALID_RESPONSE', 'Gateway returned a model without an id.');
    }
    const provider = raw.owned_by || raw.provider || this.config.id;
    const inputCapabilities = raw.input_modalities ?? raw.inputModalities ?? ['text'];
    const outputCapabilities = raw.output_modalities ?? raw.outputModalities ?? ['text'];

    const supportsVision =
      raw.supports_vision ??
      raw.capabilities?.vision ??
      (Array.isArray(inputCapabilities) && inputCapabilities.includes('image') ? true : null);

    const supportsTools =
      raw.supports_tools ??
      raw.capabilities?.tool_calling ??
      raw.capabilities?.tools ??
      (Array.isArray(raw.supported_parameters) ? raw.supported_parameters.includes('tools') : null);

    const executionStatus = healthEntry?.state ?? raw.execution_status ?? null;
    const available =
      raw.available !== false &&
      executionStatus !== 'cooling' &&
      executionStatus !== 'exhausted' &&
      executionStatus !== 'needsKey';

    return {
      modelKey: buildModelKey(this.config.id, provider, id),
      modelId: id,
      provider,
      displayName: raw.name || id,
      description: raw.description ?? null,
      contextWindow: raw.context_length ?? raw.context_window ?? raw.max_input_tokens ?? null,
      inputCapabilities,
      outputCapabilities,
      supportsTools: supportsTools == null ? null : Boolean(supportsTools),
      supportsVision: supportsVision == null ? null : Boolean(supportsVision),
      available,
      routingProfile: this.inferRoutingProfile(id, raw),
      executionStatus,
      raw
    };
  }

  inferRoutingProfile(_id, raw) {
    return raw?.routing_profile ?? null;
  }

  async listModels(signal) {
    const response = await this.request('/models', { method: 'GET', headers: { 'content-type': undefined } }, signal);
    const payload = await response.json();
    if (!Array.isArray(payload.data)) {
      throw new GatewayError('GATEWAY_INVALID_RESPONSE', 'Gateway returned an invalid model catalog.');
    }
    return payload.data.map(raw => this.normalizeModel(raw));
  }

  async getModelAvailability(modelId, signal) {
    const models = await this.listModels(signal);
    const match = models.find(m => m.modelId === modelId || m.modelKey === modelId);
    if (!match) return { modelId, available: false, reason: 'not_found' };
    return {
      modelId: match.modelId,
      available: match.available,
      executionStatus: match.executionStatus
    };
  }

  resolveRoutingTarget({ routingMode = 'manual', routingProfile = 'balanced', model, availableModels = [] }) {
    if (routingMode === 'manual') {
      if (!model || typeof model !== 'string') {
        throw new GatewayError('MODEL_REQUIRED', 'A model is required for manual routing.', { status: 400 });
      }
      return { model, headers: {}, routingProfile: null };
    }
    if (!ROUTING_PROFILES.includes(routingProfile)) {
      throw new GatewayError('INVALID_ROUTING_PROFILE', `Unsupported routing profile '${routingProfile}'.`, {
        status: 400
      });
    }
    return this.resolveAutomaticTarget(routingProfile, availableModels);
  }

  resolveAutomaticTarget(_routingProfile, _availableModels = []) {
    return { model: 'auto', headers: {}, routingProfile: 'balanced' };
  }

  extractUsage(payload, context) {
    return normalizeUsage(payload?.usage, context);
  }

  async chat(body, { signal, retries = 1, headers = {}, promptMessages = [] } = {}) {
    const cleanBody = Object.fromEntries(Object.entries({ ...body, stream: false }).filter(([, v]) => v !== undefined));
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.request('/chat/completions', {
          method: 'POST',
          headers,
          body: JSON.stringify(cleanBody)
        }, signal);
        const payload = await response.json();
        const choice = payload.choices?.[0];
        const message = choice?.message ?? {};
        const completionText = typeof message.content === 'string' ? message.content : '';
        const toolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0 ? message.tool_calls : null;
        if (typeof message.content !== 'string' && !toolCalls) {
          throw new GatewayError('GATEWAY_INVALID_RESPONSE', 'Gateway returned a chat completion without content or tool calls.');
        }

        const usage = this.extractUsage(payload, { promptMessages, completionText });
        const headerRouting = extractRoutingHeaders(response.headers);
        const routing = {
          ...(headerRouting ?? {}),
          ...(payload.routing ?? payload.metadata ?? {}),
          ...(payload.model ? { resolvedModel: payload.model } : {}),
          ...(payload.provider ? { provider: payload.provider } : {})
        };

        return {
          payload,
          content: completionText,
          toolCalls,
          finishReason: choice?.finish_reason ?? 'stop',
          usage,
          routing: Object.keys(routing).length > 0 ? routing : null
        };
      } catch (error) {
        if (!(error instanceof GatewayError) || !error.retryable || attempt >= retries) {
          throw error;
        }
        const backoffMs = error.retryAfterSec != null
          ? Math.min(error.retryAfterSec * 1000, 3000)
          : 250 * (attempt + 1);
        await sleep(backoffMs);
      }
    }
  }

  async *stream(body, { signal, headers = {} } = {}) {
    const cleanBody = Object.fromEntries(
      Object.entries({ ...body, stream: true, stream_options: { include_usage: true } })
        .filter(([, v]) => v !== undefined)
    );
    const response = await this.request('/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(cleanBody)
    }, signal);

    if (!response.body) {
      throw new GatewayError('GATEWAY_INVALID_RESPONSE', 'Gateway did not return a streaming body.');
    }

    const headerRouting = extractRoutingHeaders(response.headers);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let providerUsage = null;
    let resolvedModel = headerRouting?.model ?? null;
    let resolvedProvider = headerRouting?.provider ?? null;
    const toolCallsAcc = [];

    const parseDataPayload = text => {
      if (!text) return null;
      if (text === '[DONE]') return { done: true };
      let event;
      try {
        event = JSON.parse(text);
      } catch {
        return null;
      }
      if (event.error) {
        throw new GatewayError('GATEWAY_STREAM_ERROR', event.error.message || 'Gateway stream failed.', {
          detail: event.error
        });
      }
      if (event.model) resolvedModel = event.model;
      if (event.provider) resolvedProvider = event.provider;
      if (event.usage) providerUsage = event.usage;
      return { event };
    };

    try {
      while (true) {
        const read = await reader.read();
        if (read.done) break;
        pending += decoder.decode(read.value, { stream: true });
        const lines = pending.split(/\r?\n/);
        pending = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const text = line.slice(5).trim();
          const parsed = parseDataPayload(text);
          if (!parsed) continue;
          if (parsed.done) {
            yield {
              type: 'done',
              providerUsage,
              toolCalls: toolCallsAcc.length > 0 ? toolCallsAcc : null,
              routing: {
                ...(headerRouting ?? {}),
                ...(resolvedModel ? { resolvedModel } : {}),
                ...(resolvedProvider ? { provider: resolvedProvider } : {})
              }
            };
            return;
          }
          const { event } = parsed;
          const delta = event.choices?.[0]?.delta;
          if (typeof delta?.content === 'string' && delta.content) {
            yield { type: 'delta', content: delta.content, raw: event };
          }
          if (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) {
            mergeToolCallDeltas(toolCallsAcc, delta.tool_calls);
            yield { type: 'tool_calls_delta', toolCalls: toolCallsAcc };
          }
          const finishReason = event.choices?.[0]?.finish_reason;
          if (finishReason) {
            yield {
              type: 'finish',
              reason: finishReason,
              providerUsage,
              toolCalls: toolCallsAcc.length > 0 ? toolCallsAcc : null
            };
          }
        }
      }

      if (pending.startsWith('data:')) {
        const parsed = parseDataPayload(pending.slice(5).trim());
        if (parsed?.event) {
          const delta = parsed.event.choices?.[0]?.delta;
          if (typeof delta?.content === 'string' && delta.content) {
            yield { type: 'delta', content: delta.content, raw: parsed.event };
          }
          if (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) {
            mergeToolCallDeltas(toolCallsAcc, delta.tool_calls);
          }
        }
      }

      yield {
        type: 'done',
        providerUsage,
        toolCalls: toolCallsAcc.length > 0 ? toolCallsAcc : null,
        routing: {
          ...(headerRouting ?? {}),
          ...(resolvedModel ? { resolvedModel } : {}),
          ...(resolvedProvider ? { provider: resolvedProvider } : {})
        }
      };
    } finally {
      reader.releaseLock();
    }
  }
}

/**
 * Primary gateway adapter for OmniRoute (default http://localhost:20128/v1).
 * Uses OmniRoute's verified /api/health, HEAD /v1/models, GET /v1/models/health,
 * and built-in auto/* routing selectors from open-sse/services/autoCombo.
 */
export class OmniRouteAdapter extends BaseGatewayAdapter {
  async health(signal) {
    const started = performance.now();
    try {
      // OmniRoute documents HEAD /v1/models as a zero-enumeration fast availability probe.
      await this.request('/models', { method: 'HEAD', headers: { 'content-type': undefined } }, signal);
      return {
        status: 'healthy',
        latencyMs: Math.round(performance.now() - started),
        detail: 'OmniRoute /v1/models availability probe responded'
      };
    } catch (err) {
      if (err instanceof GatewayError && err.code === 'GATEWAY_AUTH_FAILED') throw err;
      if (err instanceof GatewayError && err.code === 'GATEWAY_REQUEST_REJECTED') {
        await this.request('/models', { method: 'GET', headers: { 'content-type': undefined } }, signal);
        return {
          status: 'healthy',
          latencyMs: Math.round(performance.now() - started),
          detail: 'OmniRoute /v1/models responded'
        };
      }
      throw err;
    }
  }

  async liveness(signal) {
    const origin = originFromBaseUrl(this.config.baseUrl);
    const response = await this.request(`${origin}/api/health`, {
      method: 'GET',
      headers: { authorization: undefined, 'content-type': undefined }
    }, signal);
    return response.json();
  }

  async listModelHealth(signal) {
    try {
      const response = await this.request('/models/health', {
        method: 'GET',
        headers: { 'content-type': undefined }
      }, signal);
      const payload = await response.json();
      if (!Array.isArray(payload?.data)) return new Map();
      return new Map(payload.data.map(row => [row.id, row]));
    } catch {
      return new Map();
    }
  }

  async listModels(signal) {
    const [modelsResp, healthMap] = await Promise.all([
      this.request('/models', { method: 'GET', headers: { 'content-type': undefined } }, signal),
      this.listModelHealth(signal)
    ]);
    const payload = await modelsResp.json();
    if (!Array.isArray(payload.data)) {
      throw new GatewayError('GATEWAY_INVALID_RESPONSE', 'OmniRoute returned an invalid model catalog.');
    }
    return payload.data.map(raw => this.normalizeModel(raw, healthMap.get(raw.id) ?? null));
  }

  inferRoutingProfile(id, raw) {
    if (raw?.routing_profile) return raw.routing_profile;
    if (id === 'auto/fast' || id === 'auto/best-fast' || id === 'auto/pro-fast') return 'fast';
    if (id === 'auto/smart' || id === 'auto/best-reasoning' || id === 'auto/reasoning') return 'intelligence';
    if (id === 'auto/lkgp' || id === 'auto/coding:reliable') return 'reliability';
    if (id === 'auto/coding' || id === 'auto/best-coding' || id === 'auto/pro-coding') return 'coding';
    if (id === 'auto') return 'balanced';
    return null;
  }

  resolveAutomaticTarget(routingProfile = 'balanced') {
    const map = {
      balanced: 'auto',
      fast: 'auto/fast',
      intelligence: 'auto/smart',
      reliability: 'auto/lkgp',
      coding: 'auto/coding'
    };
    return {
      model: map[routingProfile] || 'auto',
      headers: {},
      routingProfile
    };
  }
}

/**
 * Experimental single-user local gateway adapter for FreeLLMAPI (http://localhost:3001/v1).
 * Uses FreeLLMAPI's verified /api/ping, /v1/models execution_status, auto:* strategies,
 * and X-FreeLLM-Task-Type / X-Routed-Via headers.
 */
export class FreeLLMAPIAdapter extends BaseGatewayAdapter {
  async health(signal) {
    const started = performance.now();
    // Verify both loopback server reachability and authenticated /v1/models access when a key is set.
    await this.request('/models', { method: 'GET', headers: { 'content-type': undefined } }, signal);
    return {
      status: 'healthy',
      latencyMs: Math.round(performance.now() - started),
      detail: 'FreeLLMAPI local /v1/models responded'
    };
  }

  async liveness(signal) {
    const origin = originFromBaseUrl(this.config.baseUrl);
    const response = await this.request(`${origin}/api/ping`, {
      method: 'GET',
      headers: { authorization: undefined, 'content-type': undefined }
    }, signal);
    return response.json();
  }

  inferRoutingProfile(id, raw) {
    if (raw?.routing_profile) return raw.routing_profile;
    if (id === 'auto:fast') return 'fast';
    if (id === 'auto:smart') return 'intelligence';
    if (id === 'auto:reliable') return 'reliability';
    if (id === 'auto:coding') return 'coding';
    if (id === 'auto' || id === 'auto:balanced') return 'balanced';
    return null;
  }

  resolveAutomaticTarget(routingProfile = 'balanced', availableModels = []) {
    if (routingProfile === 'coding') {
      const hasCodingProfile = availableModels.some(m => m.model_id === 'auto:coding' && m.available);
      return {
        model: hasCodingProfile ? 'auto:coding' : 'auto:balanced',
        headers: { 'X-FreeLLM-Task-Type': 'code' },
        routingProfile
      };
    }
    const map = {
      balanced: 'auto',
      fast: 'auto:fast',
      intelligence: 'auto:smart',
      reliability: 'auto:reliable'
    };
    return {
      model: map[routingProfile] || 'auto',
      headers: {},
      routingProfile
    };
  }
}

export class GatewayManager {
  constructor(config, adapters) {
    this.config = config;
    this.adapters = adapters;
  }

  adapter(id) {
    const adapter = this.adapters[id];
    if (!adapter || !adapter.config.enabled) {
      throw new GatewayError('GATEWAY_DISABLED', `Gateway '${id}' is not enabled.`, { status: 503 });
    }
    return adapter;
  }

  configured() {
    return Object.values(this.adapters).filter(a => a.config.enabled);
  }

  async syncModels(id, signal) {
    return this.adapter(id).listModels(signal);
  }

  async health(id, signal) {
    return this.adapter(id).health(signal);
  }

  resolve({ gateway, model, routingMode = 'manual', routingProfile = 'balanced', availableModels = [] }) {
    const selectedGateway = gateway || this.config.defaultGateway;
    const adapter = this.adapter(selectedGateway);
    const target = adapter.resolveRoutingTarget({
      routingMode,
      routingProfile,
      model,
      availableModels
    });
    return {
      adapter,
      model: target.model,
      headers: target.headers,
      routingMode,
      routingProfile: target.routingProfile
    };
  }

  fallbackCandidate({ primaryGateway, allowFallback = false, routingProfile = 'balanced', availableModels = [] }) {
    if (!allowFallback) return null;
    // Never automatically spill multi-user traffic into experimental FreeLLMAPI unless explicitly configured & enabled.
    const candidates = this.configured().filter(a => a.config.id !== primaryGateway && !a.config.experimental);
    const fallbackAdapter = candidates[0] ?? null;
    if (!fallbackAdapter) return null;
    const target = fallbackAdapter.resolveAutomaticTarget(routingProfile, availableModels);
    return {
      adapter: fallbackAdapter,
      model: target.model,
      headers: target.headers,
      routingProfile: target.routingProfile
    };
  }
}

export function createGatewayManager(config, options = {}) {
  return new GatewayManager(config, {
    omniroute: new OmniRouteAdapter(config.gateways.omniroute, options),
    freellmapi: new FreeLLMAPIAdapter(config.gateways.freellmapi, options)
  });
}
