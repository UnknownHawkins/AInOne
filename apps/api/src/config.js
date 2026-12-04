import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { decodeClerkFrontendApi } from './clerk.js';

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

function url(value, name) {
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('unsupported protocol');
    return parsed.toString().replace(/\/$/, '');
  } catch {
    throw new Error(`${name} must be a valid http(s) URL`);
  }
}

export function isLoopbackUrl(rawUrl) {
  try {
    const { hostname } = new URL(rawUrl);
    const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
  } catch {
    return false;
  }
}

export function parseDotEnv(content) {
  const parsed = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

export function loadDotEnv(envPath = resolve(process.cwd(), '.env'), targetEnv = process.env) {
  if (!existsSync(envPath)) return false;
  const parsed = parseDotEnv(readFileSync(envPath, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    if (targetEnv[k] === undefined) targetEnv[k] = v;
  }
  return true;
}

export function loadConfig(env = process.env, { loadEnvFile = false } = {}) {
  if (loadEnvFile) loadDotEnv(undefined, env);

  const port = Number(env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be an integer between 0 and 65535');
  }

  const timeoutMs = Number(env.AI_REQUEST_TIMEOUT_MS ?? 120000);
  const maxRequestBytes = Number(env.AI_MAX_REQUEST_BYTES ?? 1048576);
  const maxRetries = Number(env.AI_MAX_RETRIES ?? 2);
  const rateLimitRpm = Number(env.AI_RATE_LIMIT_RPM ?? 120);

  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000) {
    throw new Error('AI_REQUEST_TIMEOUT_MS must be between 1000 and 300000');
  }
  if (!Number.isInteger(maxRequestBytes) || maxRequestBytes < 1024 || maxRequestBytes > 10485760) {
    throw new Error('AI_MAX_REQUEST_BYTES must be between 1024 and 10485760');
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) {
    throw new Error('AI_MAX_RETRIES must be an integer between 0 and 3');
  }
  if (!Number.isInteger(rateLimitRpm) || rateLimitRpm < 0 || rateLimitRpm > 10000) {
    throw new Error('AI_RATE_LIMIT_RPM must be an integer between 0 and 10000');
  }

  const localToken = env.AINONE_LOCAL_AUTH_TOKEN;
  if (!localToken || localToken.length < 16) {
    throw new Error('AINONE_LOCAL_AUTH_TOKEN must be set to at least 16 characters; this local foundation will not start unauthenticated');
  }

  const defaultGateway = (env.AI_DEFAULT_GATEWAY ?? 'omniroute').trim().toLowerCase();
  if (!['omniroute', 'freellmapi'].includes(defaultGateway)) {
    throw new Error("AI_DEFAULT_GATEWAY must be 'omniroute' or 'freellmapi'");
  }

  const omnirouteUrl = url(env.OMNIROUTE_BASE_URL ?? 'http://localhost:20128/v1', 'OMNIROUTE_BASE_URL');
  const freellmapiUrl = url(env.FREELLMAPI_BASE_URL ?? 'http://localhost:3001/v1', 'FREELLMAPI_BASE_URL');
  const freellmapiEnabled = bool(env.FREELLMAPI_ENABLED, false);
  const freellmapiAllowNonLoopback = bool(env.FREELLMAPI_ALLOW_NON_LOOPBACK, false);

  if (freellmapiEnabled && !freellmapiAllowNonLoopback && !isLoopbackUrl(freellmapiUrl)) {
    throw new Error('FREELLMAPI_BASE_URL must target localhost/loopback because FreeLLMAPI is single-user local experimental infrastructure');
  }

  const corsAllowedOrigins = String(env.AINONE_CORS_ORIGINS ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const jwtSecret = env.AINONE_JWT_SECRET && env.AINONE_JWT_SECRET.length >= 16
    ? env.AINONE_JWT_SECRET
    : createHash('sha256').update(`ainone-jwt:${localToken}`).digest('hex');

  const clerkPublishableKey = (env.CLERK_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '').trim();
  const clerkSecretKey = (env.CLERK_SECRET_KEY ?? '').trim();
  const clerkFrontendApi = decodeClerkFrontendApi(clerkPublishableKey);

  return {
    port,
    dataDir: resolve(env.AINONE_DATA_DIR ?? './data'),
    localAuthToken: localToken,
    jwtSecret,
    corsAllowedOrigins,
    cookieSecure: bool(env.AINONE_COOKIE_SECURE, false),
    devUserId: env.AINONE_DEV_USER_ID ?? 'local-developer',
    allowRegistration: bool(env.AINONE_ALLOW_REGISTRATION, true),
    clerk: {
      enabled: Boolean(clerkPublishableKey && clerkFrontendApi),
      publishableKey: clerkPublishableKey,
      secretKey: clerkSecretKey,
      frontendApi: clerkFrontendApi
    },
    timeoutMs,
    maxRequestBytes,
    maxRetries,
    rateLimitRpm,
    defaultGateway,
    gateways: {
      omniroute: {
        id: 'omniroute',
        baseUrl: omnirouteUrl,
        apiKey: env.OMNIROUTE_API_KEY ?? '',
        enabled: bool(env.OMNIROUTE_ENABLED, true),
        experimental: false
      },
      freellmapi: {
        id: 'freellmapi',
        baseUrl: freellmapiUrl,
        apiKey: env.FREELLMAPI_API_KEY ?? '',
        enabled: freellmapiEnabled,
        experimental: true,
        localOnly: true
      }
    }
  };
}

export function secretValues(config) {
  return [
    config.localAuthToken,
    config.jwtSecret,
    config.clerk?.secretKey,
    config.gateways?.omniroute?.apiKey,
    config.gateways?.freellmapi?.apiKey
  ].filter(Boolean);
}
