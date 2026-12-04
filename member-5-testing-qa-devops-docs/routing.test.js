import test from 'node:test';
import assert from 'node:assert/strict';
import { createGatewayManager, FreeLLMAPIAdapter, OmniRouteAdapter } from '../src/gateway.js';

const TEST_CFG = {
  timeoutMs: 5000,
  maxRetries: 0,
  defaultGateway: 'omniroute',
  gateways: {
    omniroute: {
      id: 'omniroute',
      baseUrl: 'http://localhost:20128/v1',
      apiKey: 'test-omni-key',
      enabled: true,
      experimental: false
    },
    freellmapi: {
      id: 'freellmapi',
      baseUrl: 'http://localhost:3001/v1',
      apiKey: 'test-free-key',
      enabled: true,
      experimental: true
    }
  }
};

test('OmniRouteAdapter resolves auto routing profiles to auto/* targets', () => {
  const adapter = new OmniRouteAdapter(TEST_CFG.gateways.omniroute, { timeoutMs: 5000 });
  assert.equal(adapter.resolveAutomaticTarget('fast').model, 'auto/fast');
  assert.equal(adapter.resolveAutomaticTarget('intelligence').model, 'auto/smart');
  assert.equal(adapter.resolveAutomaticTarget('reliability').model, 'auto/lkgp');
  assert.equal(adapter.resolveAutomaticTarget('coding').model, 'auto/coding');
  assert.equal(adapter.resolveAutomaticTarget('balanced').model, 'auto');
});

test('FreeLLMAPIAdapter resolves auto routing profiles to auto:* targets', () => {
  const adapter = new FreeLLMAPIAdapter(TEST_CFG.gateways.freellmapi, { timeoutMs: 5000 });
  assert.equal(adapter.resolveAutomaticTarget('fast').model, 'auto:fast');
  assert.equal(adapter.resolveAutomaticTarget('intelligence').model, 'auto:smart');
  assert.equal(adapter.resolveAutomaticTarget('reliability').model, 'auto:reliable');
  assert.equal(adapter.resolveAutomaticTarget('coding').model, 'auto:balanced');
  assert.equal(adapter.resolveAutomaticTarget('coding').headers['X-FreeLLM-Task-Type'], 'code');
  assert.equal(
    adapter.resolveAutomaticTarget('coding', [{ model_id: 'auto:coding', available: true }]).model,
    'auto:coding'
  );
  assert.equal(adapter.resolveAutomaticTarget('balanced').model, 'auto');
});

test('FreeLLMAPIAdapter marks needsKey and exhausted models as unavailable', () => {
  const adapter = new FreeLLMAPIAdapter(TEST_CFG.gateways.freellmapi, { timeoutMs: 5000 });
  const ready = adapter.normalizeModel({ id: 'groq/llama-3', execution_status: 'ready' });
  const needsKey = adapter.normalizeModel({ id: 'openai/gpt-4o', execution_status: 'needsKey' });
  const exhausted = adapter.normalizeModel({ id: 'gemini/pro', execution_status: 'exhausted' });
  assert.equal(ready.available, true);
  assert.equal(needsKey.available, false);
  assert.equal(exhausted.available, false);
});

test('GatewayManager.fallbackCandidate never automatically falls back to experimental freellmapi', () => {
  const manager = createGatewayManager(TEST_CFG, { fetchImpl: async () => new Response('{}') });
  assert.equal(manager.fallbackCandidate('omniroute'), null);
});
