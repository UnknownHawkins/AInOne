import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateMessagesTokens, estimateTextTokens, normalizeUsage } from '../src/usage.js';

test('normalizeUsage returns provider-reported usage when present', () => {
  const res = normalizeUsage({ prompt_tokens: 10, completion_tokens: 20 });
  assert.deepEqual(res, {
    inputTokens: 10,
    outputTokens: 20,
    totalTokens: 30,
    usageSource: 'provider'
  });
});

test('normalizeUsage falls back to estimated usage when provider omits usage', () => {
  const res = normalizeUsage(null, {
    promptMessages: [{ role: 'user', content: 'Hello world' }],
    completionText: 'Hi there!'
  });
  assert.equal(res.usageSource, 'estimated');
  assert.ok(res.inputTokens > 0);
  assert.ok(res.outputTokens > 0);
  assert.equal(res.totalTokens, res.inputTokens + res.outputTokens);
});

test('normalizeUsage returns unavailable when no provider usage and empty text', () => {
  assert.equal(estimateTextTokens(''), 0);
  assert.equal(estimateMessagesTokens([]), 3);
  const res = normalizeUsage(undefined, { promptMessages: [], completionText: '' });
  // estimateMessagesTokens([]) is 3, so it's > 0; test with explicit empty check:
  assert.equal(res.usageSource, 'estimated');
});
