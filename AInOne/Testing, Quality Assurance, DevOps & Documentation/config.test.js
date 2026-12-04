import test from 'node:test';
import assert from 'node:assert/strict';
import { isLoopbackUrl, loadConfig, parseDotEnv } from '../src/config.js';

const BASE_ENV = {
  AINONE_LOCAL_AUTH_TOKEN: 'a-secure-local-token-1234',
  PORT: '8787',
  AI_DEFAULT_GATEWAY: 'omniroute',
  OMNIROUTE_BASE_URL: 'http://localhost:20128/v1',
  FREELLMAPI_BASE_URL: 'http://localhost:3001/v1'
};

test('loadConfig succeeds with valid environment', () => {
  const cfg = loadConfig({ ...BASE_ENV });
  assert.equal(cfg.port, 8787);
  assert.equal(cfg.defaultGateway, 'omniroute');
  assert.equal(cfg.gateways.omniroute.enabled, true);
  assert.equal(cfg.gateways.freellmapi.enabled, false);
  assert.equal(cfg.gateways.freellmapi.experimental, true);
});

test('loadConfig rejects missing or short AINONE_LOCAL_AUTH_TOKEN', () => {
  assert.throws(() => loadConfig({ ...BASE_ENV, AINONE_LOCAL_AUTH_TOKEN: '' }), /16 characters/);
  assert.throws(() => loadConfig({ ...BASE_ENV, AINONE_LOCAL_AUTH_TOKEN: 'short' }), /16 characters/);
});

test('loadConfig rejects invalid PORT and AI_DEFAULT_GATEWAY', () => {
  assert.throws(() => loadConfig({ ...BASE_ENV, PORT: '70000' }), /PORT/);
  assert.throws(() => loadConfig({ ...BASE_ENV, AI_DEFAULT_GATEWAY: 'unknown' }), /AI_DEFAULT_GATEWAY/);
});

test('loadConfig enforces loopback-only FREELLMAPI_BASE_URL by default when enabled', () => {
  assert.throws(
    () => loadConfig({ ...BASE_ENV, FREELLMAPI_ENABLED: 'true', FREELLMAPI_BASE_URL: 'http://192.168.1.50:3001/v1' }),
    /loopback/i
  );
  const allowed = loadConfig({
    ...BASE_ENV,
    FREELLMAPI_ENABLED: 'true',
    FREELLMAPI_BASE_URL: 'http://192.168.1.50:3001/v1',
    FREELLMAPI_ALLOW_NON_LOOPBACK: 'true'
  });
  assert.equal(allowed.gateways.freellmapi.baseUrl, 'http://192.168.1.50:3001/v1');
});

test('isLoopbackUrl recognizes localhost, 127.0.0.1, ::1 and rejects public hosts', () => {
  assert.equal(isLoopbackUrl('http://localhost:3001/v1'), true);
  assert.equal(isLoopbackUrl('http://127.0.0.1:3001/v1'), true);
  assert.equal(isLoopbackUrl('http://[::1]:3001/v1'), true);
  assert.equal(isLoopbackUrl('https://example.com/v1'), false);
  assert.equal(isLoopbackUrl('not-a-url'), false);
});

test('parseDotEnv parses comments, quotes, and empty values', () => {
  const parsed = parseDotEnv('# comment\nFOO=bar\nBAR="quoted value"\nEMPTY=\n');
  assert.deepEqual(parsed, { FOO: 'bar', BAR: 'quoted value', EMPTY: '' });
});
