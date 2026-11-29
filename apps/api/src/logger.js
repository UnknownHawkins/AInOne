const SECRET_PATTERNS = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi,
  /(authorization["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{6,}/gi,
  /(x-api-key["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{6,}/gi,
  /\b(sk-[A-Za-z0-9_-]{8,})\b/g,
  /\b(freellmapi-[A-Za-z0-9_-]{8,})\b/g,
  /\b(omni-[A-Za-z0-9_-]{8,})\b/g
];

export function redactSecrets(input, extraSecrets = []) {
  if (input === null || input === undefined) return input;
  let text = typeof input === 'string' ? input : JSON.stringify(input);
  for (const secret of extraSecrets) {
    if (typeof secret === 'string' && secret.length >= 6) {
      text = text.split(secret).join('[REDACTED]');
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (match, prefix) => (prefix ? `${prefix}[REDACTED]` : '[REDACTED]'));
  }
  return text;
}

export function createLogger({ secrets = [] } = {}) {
  const clean = value => redactSecrets(value, secrets);
  return {
    info(message, meta) {
      const suffix = meta ? ` ${clean(meta)}` : '';
      console.log(`[AInOne] ${clean(message)}${suffix}`);
    },
    warn(message, meta) {
      const suffix = meta ? ` ${clean(meta)}` : '';
      console.warn(`[AInOne] WARN ${clean(message)}${suffix}`);
    },
    error(message, meta) {
      const suffix = meta ? ` ${clean(meta)}` : '';
      console.error(`[AInOne] ERROR ${clean(message)}${suffix}`);
    }
  };
}
