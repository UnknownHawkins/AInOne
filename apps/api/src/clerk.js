import { createPublicKey, verify } from 'node:crypto';

/**
 * Extracts Clerk's Frontend API hostname from a `pk_test_...` or `pk_live_...` publishable key.
 */
export function decodeClerkFrontendApi(publishableKey) {
  if (typeof publishableKey !== 'string') return null;
  const match = publishableKey.match(/^pk_(?:test|live)_([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8').replace(/\$$/, '').trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function b64urlDecodeJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/**
 * Zero-dependency RS256 Clerk session JWT verifier using JWKS.
 */
export function createClerkVerifier({ secretKey = '', frontendApi = '', fetchImpl = fetch, cacheTtlMs = 600_000 } = {}) {
  let cachedKeys = null;
  let cachedAt = 0;

  async function fetchJwks(force = false) {
    if (!force && cachedKeys && Date.now() - cachedAt < cacheTtlMs) {
      return cachedKeys;
    }

    // Prefer Clerk Backend API JWKS when secretKey is present; fall back to Frontend API /.well-known/jwks.json.
    let response;
    if (secretKey) {
      response = await fetchImpl('https://api.clerk.com/v1/jwks', {
        headers: { authorization: `Bearer ${secretKey}` }
      });
    } else if (frontendApi) {
      response = await fetchImpl(`https://${frontendApi}/.well-known/jwks.json`);
    } else {
      throw new Error('Clerk JWKS requires CLERK_SECRET_KEY or a valid publishable key.');
    }

    if (!response.ok) {
      throw new Error(`Clerk JWKS fetch failed with HTTP ${response.status}`);
    }
    const payload = await response.json();
    const keys = Array.isArray(payload?.keys) ? payload.keys : [];
    cachedKeys = keys;
    cachedAt = Date.now();
    return keys;
  }

  return async function verifyClerkJwt(token) {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    let header;
    let payload;
    try {
      header = b64urlDecodeJson(parts[0]);
      payload = b64urlDecodeJson(parts[1]);
    } catch {
      return null;
    }

    if (header?.alg !== 'RS256' || !payload?.sub) return null;

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number' && payload.exp <= now) return null;
    if (typeof payload.nbf === 'number' && payload.nbf > now + 30) return null;
    if (frontendApi && typeof payload.iss === 'string') {
      const expectedIss = `https://${frontendApi}`;
      if (payload.iss !== expectedIss && payload.iss !== `${expectedIss}/`) return null;
    }

    let keys = await fetchJwks(false);
    let jwk = keys.find(k => !header.kid || k.kid === header.kid);
    if (!jwk && header.kid) {
      keys = await fetchJwks(true);
      jwk = keys.find(k => k.kid === header.kid);
    }
    if (!jwk) return null;

    try {
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
      const data = Buffer.from(`${parts[0]}.${parts[1]}`);
      const sig = Buffer.from(parts[2], 'base64url');
      const ok = verify('sha256', data, publicKey, sig);
      return ok ? payload : null;
    } catch {
      return null;
    }
  };
}
