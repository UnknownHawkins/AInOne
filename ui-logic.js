export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[c]));
}

export function filterModels(models = [], { gateway = '', provider = '', search = '', onlyAvailable = false } = {}) {
  const q = String(search || '').trim().toLowerCase();
  return models.filter(m => {
    if (gateway && m.gateway !== gateway) return false;
    if (provider && m.provider !== provider) return false;
    if (onlyAvailable && !m.available) return false;
    if (q) {
      const haystack = `${m.model_id} ${m.display_name || ''} ${m.provider || ''} ${m.description || ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function extractProviders(models = [], gateway = '') {
  const set = new Set();
  for (const m of models) {
    if (!gateway || m.gateway === gateway) {
      if (m.provider) set.add(m.provider);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

/**
 * Chunk-safe SSE parser supporting LF and CRLF boundaries and arbitrary field order.
 */
export function createSseParser() {
  let buffer = '';

  function push(chunkText) {
    buffer += chunkText;
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';
    const events = [];

    for (const block of blocks) {
      if (!block.trim()) continue;
      let eventName = 'message';
      const dataLines = [];
      for (const rawLine of block.split(/\r?\n/)) {
        if (rawLine.startsWith(':')) continue;
        if (rawLine.startsWith('event:')) {
          eventName = rawLine.slice(6).trim();
        } else if (rawLine.startsWith('data:')) {
          dataLines.push(rawLine.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) continue;
      const rawData = dataLines.join('\n');
      let data = rawData;
      try {
        data = JSON.parse(rawData);
      } catch {
        // Keep raw string when payload is non-JSON.
      }
      events.push({ event: eventName, data });
    }
    return events;
  }

  function flush() {
    if (!buffer.trim()) return [];
    return push('\n\n');
  }

  return { push, flush };
}

export function formatSelectedIndicator({ gateway, routingMode, routingProfile, modelItem }) {
  if (!gateway) return 'No gateway active';
  if (routingMode === 'automatic') {
    return `${gateway} · auto (${routingProfile || 'balanced'})`;
  }
  if (!modelItem) return `${gateway} · no model selected`;
  const avail = modelItem.available ? 'available' : 'unavailable';
  return `${gateway} · ${modelItem.provider}/${modelItem.model_id} (${avail})`;
}

export function groupConversationsByDate(conversations = [], now = new Date()) {
  const groups = {
    Today: [],
    Yesterday: [],
    'Last 7 Days': [],
    Older: []
  };
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oneDay = 86400000;

  for (const conv of conversations) {
    const raw = conv.updated_at || conv.created_at;
    const ts = raw ? new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`).getTime() : 0;
    if (!ts || Number.isNaN(ts)) {
      groups.Older.push(conv);
    } else if (ts >= startOfToday) {
      groups.Today.push(conv);
    } else if (ts >= startOfToday - oneDay) {
      groups.Yesterday.push(conv);
    } else if (ts >= startOfToday - 7 * oneDay) {
      groups['Last 7 Days'].push(conv);
    } else {
      groups.Older.push(conv);
    }
  }
  return Object.entries(groups).filter(([, items]) => items.length > 0);
}

export function groupModelsByProvider(models = []) {
  const map = new Map();
  for (const model of models) {
    const key = model.provider || 'other';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(model);
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function formatContextWindow(tokens) {
  if (!tokens || !Number.isFinite(Number(tokens))) return 'Unknown';
  const n = Number(tokens);
  if (n >= 1000000) return `${(n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}
