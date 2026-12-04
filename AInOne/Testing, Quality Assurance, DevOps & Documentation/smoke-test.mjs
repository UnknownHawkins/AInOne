/**
 * AInOne API smoke test — pure Node.js, no external deps.
 * Usage: node apps/api/test/smoke-test.mjs [baseUrl]
 *
 * All JSON API responses are wrapped in { data: ... }.
 */
const BASE = process.argv[2] || 'http://localhost:8787';
const LOCAL_TOKEN = '65851b09394f5abf435e960368d8787bc4c157128140cc9a';

let passed = 0, failed = 0;
function ok(label, cond) {
  if (cond) { console.log(`  [PASS] ${label}`); passed++; }
  else       { console.error(`  [FAIL] ${label}`); failed++; }
}

async function req(method, path, payload, token) {
  const opts = {
    method,
    headers: {
      ...(payload ? { 'content-type': 'application/json' } : {}),
      ...(token !== false ? { authorization: `Bearer ${token ?? LOCAL_TOKEN}` } : {})
    },
    ...(payload ? { body: JSON.stringify(payload) } : {})
  };
  const r = await fetch(`${BASE}${path}`, opts);
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, raw: data, data: data?.data ?? data, headers: r.headers };
}

const get   = (path, token)          => req('GET',    path, null,    token);
const post  = (path, body, token)    => req('POST',   path, body,    token);
const put   = (path, body, token)    => req('PUT',    path, body,    token);
const patch = (path, body, token)    => req('PATCH',  path, body,    token);
const del   = (path, token)          => req('DELETE', path, null,    token);

async function main() {
  console.log('\n=== AInOne API Smoke Test ===');

  // --- Static files ---
  console.log('\n[Static files]');
  const idx = await get('/', false);
  ok('GET / returns 200', idx.status === 200);
  ok('GET / content-type html', (idx.headers.get('content-type') || '').includes('text/html'));

  // --- Health (unauthenticated) ---
  console.log('\n[Health]');
  const health = await get('/health', false);
  ok('GET /health status=ok',       health.raw?.status === 'ok');
  ok('GET /health service=ainone',  health.raw?.service === 'ainone');
  ok('GET /health defaultGateway',  typeof health.raw?.defaultGateway === 'string');
  ok('GET /health gateways array',  Array.isArray(health.raw?.gateways));
  ok('GET /health gateway count=2', health.raw?.gateways?.length === 2);

  // --- Auth: local token ---
  console.log('\n[Auth — local token]');
  const me = await get('/api/auth/me');
  ok('GET /api/auth/me id=local-developer',   me.data?.id === 'local-developer');
  ok('GET /api/auth/me authMode=local-token', me.data?.authMode === 'local-token');

  // --- Auth: Clerk config ---
  console.log('\n[Auth — Clerk config]');
  const clerkCfg = await get('/api/auth/clerk-config', false);
  ok('GET /api/auth/clerk-config status 200', clerkCfg.status === 200);
  ok('GET /api/auth/clerk-config enabled=true', clerkCfg.data?.enabled === true);
  ok('GET /api/auth/clerk-config has publishableKey', typeof clerkCfg.data?.publishableKey === 'string');
  ok('GET /api/auth/clerk-config hides secretKey', clerkCfg.data?.secretKey === undefined);

  // --- Gateways ---
  console.log('\n[Gateways]');
  const gws = await get('/api/gateways');
  ok('GET /api/gateways 200',      gws.status === 200);
  ok('GET /api/gateways is array', Array.isArray(gws.data));
  ok('GET /api/gateways 2 items',  gws.data?.length === 2);
  const gwIds = gws.data?.map(g => g.id) ?? [];
  ok('GET /api/gateways has omniroute',  gwIds.includes('omniroute'));
  ok('GET /api/gateways has freellmapi', gwIds.includes('freellmapi'));

  // --- Models ---
  console.log('\n[Models]');
  const models = await get('/api/models');
  ok('GET /api/models 200',      models.status === 200);
  ok('GET /api/models has data', Array.isArray(models.data));

  // --- Preferences (new user has no prefs yet, returns null data) ---
  console.log('\n[Preferences]');
  const prefs = await get('/api/preferences');
  ok('GET /api/preferences 200', prefs.status === 200);

  const putPrefs = await put('/api/preferences',
    { gateway: 'omniroute', routingMode: 'automatic', routingProfile: 'balanced' });
  ok('PUT /api/preferences 200', putPrefs.status === 200);

  const prefsAfter = await get('/api/preferences');
  ok('GET /api/preferences gateway after PUT', prefsAfter.data?.gateway === 'omniroute');

  // --- Conversations ---
  console.log('\n[Conversations]');
  const convs = await get('/api/conversations');
  ok('GET /api/conversations 200',      convs.status === 200);
  ok('GET /api/conversations is array', Array.isArray(convs.data));

  const newConv = await post('/api/conversations', { title: 'Smoke test conv' });
  ok('POST /api/conversations 201', newConv.status === 201 || newConv.status === 200);
  ok('POST /api/conversations has id',    typeof newConv.data?.id === 'string');
  ok('POST /api/conversations has title', newConv.data?.title === 'Smoke test conv');
  const convId = newConv.data?.id;

  if (convId) {
    const conv = await get(`/api/conversations/${convId}`);
    ok('GET /api/conversations/:id 200',     conv.status === 200);
    ok('GET /api/conversations/:id matches', conv.data?.id === convId);

    const patchConv = await patch(`/api/conversations/${convId}`, { title: 'Updated title' });
    ok('PATCH /api/conversations/:id 200', patchConv.status === 200);

    const msgs = await get(`/api/conversations/${convId}/messages`);
    ok('GET /api/conversations/:id/messages 200',      msgs.status === 200);
    ok('GET /api/conversations/:id/messages is array', Array.isArray(msgs.data));

    // POST message without live gateway — expect a gateway error (502/503), NOT a 500
    const msgReq = await post(`/api/conversations/${convId}/messages`, {
      message: 'hello',
      clientRequestId: 'smoke-idem-1'
    });
    ok('POST /api/conversations/:id/messages not 500', msgReq.status !== 500);
    ok('POST /api/conversations/:id/messages gateway error shape',
       typeof msgReq.raw?.error === 'object');

    // Idempotency: same clientRequestId replays the existing (failed) message
    const msgReq2 = await post(`/api/conversations/${convId}/messages`, {
      message: 'hello',
      clientRequestId: 'smoke-idem-1'
    });
    ok('POST idempotency replay not 500', msgReq2.status !== 500);

    const delConv = await del(`/api/conversations/${convId}`);
    ok('DELETE /api/conversations/:id 204|200', delConv.status === 204 || delConv.status === 200);
  }

  // --- Usage ---
  console.log('\n[Usage]');
  const usage = await get('/api/usage');
  ok('GET /api/usage 200',               usage.status === 200);
  ok('GET /api/usage has summary',       typeof usage.data?.summary === 'object');
  ok('GET /api/usage has recentEvents',  Array.isArray(usage.data?.recentEvents));

  // --- Security ---
  console.log('\n[Security]');
  const badAuth = await get('/api/auth/me', 'totally-wrong-token');
  ok('Bad token returns 401', badAuth.status === 401);

  const noAuth = await get('/api/conversations', false);
  ok('No token returns 401', noAuth.status === 401);

  // --- Summary ---
  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error('Smoke test crashed:', err); process.exit(1); });
