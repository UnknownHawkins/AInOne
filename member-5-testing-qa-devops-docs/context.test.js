import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConversationContext } from '../src/context.js';

test('buildConversationContext preserves system instruction and deduplicates consecutive user messages', () => {
  const conv = { system_instruction: 'Be concise.' };
  const rows = [
    { role: 'user', content: 'Hello', status: 'complete', model_key: null },
    { role: 'user', content: 'Hello', status: 'complete', model_key: null },
    { role: 'assistant', content: 'Hi!', status: 'complete', model_key: 'omniroute:openai:gpt-4o' },
    { role: 'user', content: 'Failed', status: 'failed', model_key: null }
  ];

  const ctx = buildConversationContext(conv, rows, {
    targetModelKey: 'omniroute:anthropic:claude-3-5-sonnet'
  });

  assert.equal(ctx.messages.length, 3);
  assert.deepEqual(ctx.messages.map(m => m.role), ['system', 'user', 'assistant']);
  assert.equal(ctx.metadata.modelSwitched, true);
  assert.equal(ctx.metadata.previousModelKey, 'omniroute:openai:gpt-4o');
});

test('buildConversationContext truncates oldest messages on token budget and drops orphan tool turns', () => {
  const longText = 'x'.repeat(3200); // ~800 tokens, exceeds 768 budget
  const rows = [
    { role: 'user', content: longText, status: 'complete' },
    { role: 'assistant', content: '', tool_calls: JSON.stringify([{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }]), status: 'complete' },
    { role: 'tool', content: 'tool result', tool_call_id: 'c1', name: 'f', status: 'complete' },
    { role: 'user', content: 'Recent question', status: 'complete' }
  ];

  const ctx = buildConversationContext(null, rows, {
    contextWindow: 1024,
    reservedOutputTokens: 256
  });

  assert.equal(ctx.metadata.truncated, true);
  assert.ok(ctx.messages.length >= 1);
  assert.notEqual(ctx.messages[0].role, 'tool');
  assert.equal(ctx.messages[ctx.messages.length - 1].content, 'Recent question');
});

test('buildConversationContext degrades tool messages when target model lacks tool support', () => {
  const rows = [
    { role: 'tool', content: '42', name: 'calc', status: 'complete' }
  ];
  const ctx = buildConversationContext(null, rows, { supportsTools: false });
  assert.equal(ctx.messages[0].role, 'user');
  assert.match(ctx.messages[0].content, /Tool output \(calc\)\]:.*42/);
});
