import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSseParser,
  filterModels,
  formatContextWindow,
  groupConversationsByDate,
  groupModelsByProvider
} from '../../web/src/ui-logic.js';
import { renderMarkdown } from '../../web/src/markdown.js';

test('groupConversationsByDate groups conversations into Today, Yesterday, Last 7 Days, Older', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  const groups = groupConversationsByDate([
    { id: '1', updated_at: '2026-11-29 10:00:00' },
    { id: '2', updated_at: '2026-11-28 10:00:00' },
    { id: '3', updated_at: '2026-11-24 10:00:00' },
    { id: '4', updated_at: '2026-10-01 10:00:00' }
  ], now);
  assert.deepEqual(groups.map(([k]) => k), ['Today', 'Yesterday', 'Last 7 Days', 'Older']);
});

test('groupModelsByProvider and filterModels work together', () => {
  const models = [
    { gateway: 'omniroute', provider: 'openai', model_id: 'gpt-4o', available: true },
    { gateway: 'omniroute', provider: 'anthropic', model_id: 'claude-3-5-sonnet', available: false },
    { gateway: 'freellmapi', provider: 'groq', model_id: 'llama-3', available: true }
  ];
  const filtered = filterModels(models, { gateway: 'omniroute', onlyAvailable: true });
  assert.equal(filtered.length, 1);
  const grouped = groupModelsByProvider(models);
  assert.deepEqual(grouped.map(([p]) => p), ['anthropic', 'groq', 'openai']);
  assert.equal(formatContextWindow(128000), '128K');
  assert.equal(formatContextWindow(1000000), '1M');
});

test('createSseParser handles chunked CRLF events', () => {
  const parser = createSseParser();
  const a = parser.push('event: delta\r\ndata: {"content":"hi"}\r\n\r');
  assert.equal(a.length, 0);
  const b = parser.push('\nevent: done\r\ndata: {"ok":true}\r\n\r\n');
  assert.equal(b.length, 2);
  assert.equal(b[0].event, 'delta');
  assert.deepEqual(b[1].data, { ok: true });
});

test('renderMarkdown escapes HTML and highlights fenced code blocks', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n```js\nconst x = 42;\n```');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('code-copy-btn'));
  assert.ok(html.includes('tok-keyword'));
});
