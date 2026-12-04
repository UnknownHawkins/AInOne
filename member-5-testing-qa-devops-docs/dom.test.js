import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { createGatewayManager } from '../src/gateway.js';
import { renderAuthGate, renderAuthModal } from '../../web/src/views.js';

test('index.html contains Clerk auth gate, AInOne IDE branding, and interactive menu bar', () => {
  const html = readFileSync(new URL('../../web/src/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="auth-gate"'));
  assert.ok(html.includes('id="auth-gate-card"'));
  assert.ok(html.includes('id="vscode-root"'));
  assert.ok(html.includes('src="/app.js"'));
  assert.ok(html.includes('<h1>AInOne IDE</h1>'));
  assert.ok(html.includes('id="menubar-dropdown"'));
  for (const menu of ['file', 'edit', 'selection', 'view', 'go', 'run', 'terminal', 'help']) {
    assert.ok(html.includes(`data-menu="${menu}"`), `missing menu ${menu}`);
  }
  assert.ok(!html.includes('editor-tabs'));
  assert.ok(!html.includes('id="status-pill"'));
  assert.ok(!/antigravity/i.test(html));
});

test('renderAuthGate and renderAuthModal render Clerk-only DOM without legacy auth fields', () => {
  const gateContainer = { innerHTML: '' };
  renderAuthGate(gateContainer, { clerk: { enabled: true, loaded: false } });
  assert.ok(gateContainer.innerHTML.includes('id="clerk-signin-mount"'));
  assert.ok(gateContainer.innerHTML.includes('id="gate-clerk-signin"'));
  assert.ok(gateContainer.innerHTML.includes('id="gate-clerk-signup"'));
  assert.ok(!gateContainer.innerHTML.includes('gate-password'));
  assert.ok(!gateContainer.innerHTML.includes('gate-local-token'));
  assert.ok(!gateContainer.innerHTML.includes('class="hidden"'));

  renderAuthGate(gateContainer, { clerk: { enabled: true, loaded: true } });
  assert.ok(gateContainer.innerHTML.includes('id="gate-fallback-card" class="hidden"'));

  const modalContainer = { innerHTML: '' };
  renderAuthModal(modalContainer, {
    user: { id: 'clerk:u1', displayName: 'Test User', email: 'test@example.com' },
    clerk: { enabled: true, loaded: true }
  });
  assert.ok(modalContainer.innerHTML.includes('id="clerk-profile-btn"'));
  assert.ok(modalContainer.innerHTML.includes('id="auth-logout-btn"'));
  assert.ok(!modalContainer.innerHTML.includes('mfa-setup-btn'));
  assert.ok(!modalContainer.innerHTML.includes('auth-local-token-input'));
});

test('server serves SPA callback routes and Clerk-compatible CSP & Referrer-Policy headers', async t => {
  const dir = mkdtempSync(join(process.cwd(), '.ainone-dom-'));
  const cfg = {
    port: 0,
    dataDir: dir,
    localAuthToken: 'dom-test-token-is-long-enough',
    jwtSecret: 'dom-test-jwt-secret-is-long-enough',
    corsAllowedOrigins: [],
    cookieSecure: false,
    devUserId: 'local-developer',
    allowRegistration: true,
    clerk: {
      enabled: true,
      publishableKey: 'pk_test_ZmluZS1jcm93LTYyMTYuY2xlcmsuYWNjb3VudHMuZGV2JA',
      secretKey: '',
      frontendApi: 'fine-crow-6216.clerk.accounts.dev'
    },
    timeoutMs: 5000,
    maxRequestBytes: 1048576,
    maxRetries: 0,
    rateLimitRpm: 100,
    defaultGateway: 'omniroute',
    gateways: {
      omniroute: { id: 'omniroute', baseUrl: 'http://127.0.0.1:20128/v1', apiKey: '', enabled: true, experimental: false }
    }
  };
  const manager = createGatewayManager(cfg);
  const app = createApp({ config: cfg, manager });
  const server = createServer(app.handler);
  await new Promise(resolve => server.listen(0, resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    app.db.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/sso-callback`);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('content-type')?.includes('text/html'));
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  const csp = res.headers.get('content-security-policy') || '';
  assert.ok(csp.includes('https://challenges.cloudflare.com'));
  assert.ok(csp.includes('https://clerk-telemetry.com'));
  assert.ok(csp.includes('https://fine-crow-6216.clerk.accounts.dev'));
  assert.ok(csp.includes('https://img.clerk.com'));
});
