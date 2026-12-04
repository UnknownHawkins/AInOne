import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { createGatewayManager } from '../src/gateway.js';

function testConfig(dataDir, overrides = {}) {
  return {
    port: 0,
    dataDir,
    localAuthToken: 'sec-test-token-is-long-enough',
    jwtSecret: 'sec-test-jwt-secret-is-long-enough',
    corsAllowedOrigins: ['https://app.ainone.local'],
    cookieSecure: false,
    devUserId: 'local-developer',
    allowRegistration: true,
    timeoutMs: 5000,
    maxRequestBytes: 1048576,
    maxRetries: 0,
    rateLimitRpm: 100,
    defaultGateway: 'omniroute',
    gateways: {
      omniroute: { id: 'omniroute', baseUrl: 'http://127.0.0.1:20128/v1', apiKey: 'priv-key', enabled: true, experimental: false },
      freellmapi: { id: 'freellmapi', baseUrl: 'http://127.0.0.1:3001/v1', apiKey: '', enabled: false, experimental: true }
    },
    ...overrides
  };
}

async function startTestApp(overrides = {}) {
  const dir = mkdtempSync(join(process.cwd(), '.ainone-sec-'));
  const cfg = testConfig(dir, overrides);
  const manager = createGatewayManager(cfg, { fetchImpl: async () => new Response('{"data":[]}', { status: 200 }) });
  const app = createApp({ config: cfg, manager });
  const server = createServer(app.handler);
  await new Promise(resolve => server.listen(0, resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    cfg,
    close: async () => {
      await new Promise(resolve => server.close(resolve));
      app.db.db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test('RBAC blocks Clerk member from admin endpoints with 403 and records audit log', async t => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  jwk.kid = 'rbac-key-1';
  const dir = mkdtempSync(join(process.cwd(), '.ainone-rbac-'));
  const cfg = testConfig(dir, {
    clerk: { enabled: true, publishableKey: 'pk_test_Y2xlcmsuYWlub25lLmNvbSQ', secretKey: '', frontendApi: 'clerk.ainone.com' }
  });
  const manager = createGatewayManager(cfg, { fetchImpl: async () => new Response('{"data":[]}', { status: 200 }) });
  const verifier = createClerkVerifier({
    frontendApi: 'clerk.ainone.com',
    fetchImpl: async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
  });
  const app = createApp({ config: cfg, manager, clerkVerifier: verifier });
  const server = createServer(app.handler);
  await new Promise(resolve => server.listen(0, resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    app.db.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'rbac-key-1' })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify({
    sub: 'user_member_1',
    email: 'member@test.local',
    iss: 'https://clerk.ainone.com',
    exp: Math.floor(Date.now() / 1000) + 300
  })).toString('base64url');
  const sigB64 = sign('sha256', Buffer.from(`${headerB64}.${payloadB64}`), privateKey).toString('base64url');
  const memberJwt = `${headerB64}.${payloadB64}.${sigB64}`;

  // Member accessing admin route -> 403
  const forbidden = await fetch(`${base}/api/admin/audit-logs`, {
    headers: { authorization: `Bearer ${memberJwt}` }
  });
  assert.equal(forbidden.status, 403);
  const errBody = await forbidden.json();
  assert.equal(errBody.success, false);
  assert.equal(errBody.code, 'FORBIDDEN');

  // Admin accessing admin route -> 200
  const adminOk = await fetch(`${base}/api/admin/audit-logs`, {
    headers: { authorization: `Bearer ${cfg.localAuthToken}` }
  });
  assert.equal(adminOk.status, 200);
  const logs = (await adminOk.json()).data;
  assert.ok(logs.some(l => l.action === 'permission.denied' && l.outcome === 'denied'));
});

test('Legacy password, MFA, and session routes are removed', async t => {
  const run = await startTestApp();
  t.after(() => run.close());

  const reg = await fetch(`${run.base}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(reg.status, 401);

  const login = await fetch(`${run.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(login.status, 401);

  const mfa = await fetch(`${run.base}/api/auth/mfa/setup`, {
    method: 'POST',
    headers: { authorization: `Bearer ${run.cfg.localAuthToken}` }
  });
  assert.equal(mfa.status, 404);
});

test('Rate limiter returns 429 and security/CORS headers block untrusted origins', async t => {
  const run = await startTestApp({ rateLimitRpm: 3 });
  t.after(() => run.close());

  const h = { authorization: `Bearer ${run.cfg.localAuthToken}` };
  // Untrusted origin should NOT receive Access-Control-Allow-Origin
  const untrusted = await fetch(`${run.base}/api/gateways`, { headers: { ...h, origin: 'https://evil.example' } });
  assert.equal(untrusted.headers.get('access-control-allow-origin'), null);
  assert.ok(untrusted.headers.get('content-security-policy')?.includes("default-src 'self'"));
  assert.equal(untrusted.headers.get('x-frame-options'), 'DENY');

  // Trusted origin receives exact CORS header
  const trusted = await fetch(`${run.base}/api/gateways`, { headers: { ...h, origin: 'https://app.ainone.local' } });
  assert.equal(trusted.headers.get('access-control-allow-origin'), 'https://app.ainone.local');

  // 4th request exceeds rateLimitRpm: 3 -> 429
  await fetch(`${run.base}/api/gateways`, { headers: h });
  const throttled = await fetch(`${run.base}/api/gateways`, { headers: h });
  assert.equal(throttled.status, 429);
});

test('SQL injection payload in model search does not error or leak data', async t => {
  const run = await startTestApp();
  t.after(() => run.close());

  const res = await fetch(`${run.base}/api/models?search=${encodeURIComponent("' OR 1=1; DROP TABLE users;--")}`, {
    headers: { authorization: `Bearer ${run.cfg.localAuthToken}` }
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.data));
});


import { generateKeyPairSync, sign } from 'node:crypto';
import { createClerkVerifier, decodeClerkFrontendApi } from '../src/clerk.js';

test('decodeClerkFrontendApi extracts frontendApi and RS256 Clerk JWT verifies via JWKS', async t => {
  assert.equal(decodeClerkFrontendApi('pk_live_Y2xlcmsuYWlub25lLmNvbSQ'), 'clerk.ainone.com');

  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  jwk.kid = 'clerk-test-kid';

  const verifier = createClerkVerifier({
    secretKey: 'sk_test_dummy',
    fetchImpl: async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
  });

  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'clerk-test-kid' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ sub: 'user_123', email: 'clerk@ainone.local', exp: now + 300 })).toString('base64url');
  const sig = sign('sha256', Buffer.from(`${header}.${body}`), privateKey).toString('base64url');
  const clerkJwt = `${header}.${body}.${sig}`;

  const dir = mkdtempSync(join(process.cwd(), '.ainone-clerk-'));
  const cfg = testConfig(dir, {
    clerk: { enabled: true, publishableKey: 'pk_live_Y2xlcmsuYWlub25lLmNvbSQ', secretKey: 'sk_test_dummy', frontendApi: 'clerk.ainone.com' }
  });
  const manager = createGatewayManager(cfg, { fetchImpl: async () => new Response('{"data":[]}', { status: 200 }) });
  const app = createApp({ config: cfg, manager, clerkVerifier: verifier });
  const server = createServer(app.handler);
  await new Promise(resolve => server.listen(0, resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    app.db.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const cfgRes = await fetch(`${base}/api/auth/clerk-config`);
  const cfgJson = await cfgRes.json();
  assert.equal(cfgJson.data.enabled, true);
  assert.equal(cfgJson.data.frontendApi, 'clerk.ainone.com');
  assert.equal(cfgJson.data.secretKey, undefined);

  const meRes = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${clerkJwt}` } });
  assert.equal(meRes.status, 200);
  const meJson = await meRes.json();
  assert.equal(meJson.data.id, 'clerk:user_123');
  assert.equal(meJson.data.authMode, 'clerk');

  const badRes = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${clerkJwt.slice(0, -3)}XXX` } });
  assert.equal(badRes.status, 401);
});

test('Clerk verifier rejects expired tokens and mismatched issuers, and extracts imageUrl', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  jwk.kid = 'k1';

  const verifier = createClerkVerifier({
    secretKey: 'sk_test_dummy',
    frontendApi: 'clerk.ainone.com',
    fetchImpl: async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
  });

  const makeToken = claims => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
    const b = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const s = sign('sha256', Buffer.from(`${h}.${b}`), privateKey).toString('base64url');
    return `${h}.${b}.${s}`;
  };

  const now = Math.floor(Date.now() / 1000);
  // Expired
  assert.equal(await verifier(makeToken({ sub: 'u1', iss: 'https://clerk.ainone.com', exp: now - 10 })), null);
  // Mismatched issuer
  assert.equal(await verifier(makeToken({ sub: 'u1', iss: 'https://evil.example', exp: now + 300 })), null);
  // Valid issuer + image_url
  const ok = await verifier(makeToken({ sub: 'u1', iss: 'https://clerk.ainone.com', image_url: 'https://img.clerk.com/a.png', exp: now + 300 }));
  assert.equal(ok?.sub, 'u1');
  assert.equal(ok?.image_url, 'https://img.clerk.com/a.png');
});
