/**
 * Estimates token count conservatively (~4 chars per token + framing overhead).
 * Estimated values are always tagged with `usageSource: 'estimated'` and never
 * presented as provider-reported usage.
 */
export function estimateTextTokens(text) {
  if (typeof text !== 'string' || !text.length) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateMessagesTokens(messages = []) {
  let total = 0;
  for (const msg of messages) {
    total += 4;
    if (typeof msg.content === 'string') {
      total += estimateTextTokens(msg.content);
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
          total += estimateTextTokens(part.text);
        } else if (part?.type === 'image_url') {
          total += 256;
        }
      }
    }
    if (Array.isArray(msg.tool_calls)) {
      total += estimateTextTokens(JSON.stringify(msg.tool_calls));
    }
  }
  return total + 3;
}

export function normalizeUsage(providerUsage, { promptMessages = [], completionText = '' } = {}) {
  if (providerUsage && (
    providerUsage.prompt_tokens != null ||
    providerUsage.input_tokens != null ||
    providerUsage.completion_tokens != null ||
    providerUsage.output_tokens != null ||
    providerUsage.total_tokens != null
  )) {
    const inputTokens = providerUsage.prompt_tokens ?? providerUsage.input_tokens ?? null;
    const outputTokens = providerUsage.completion_tokens ?? providerUsage.output_tokens ?? null;
    const totalTokens = providerUsage.total_tokens ?? (
      inputTokens != null && outputTokens != null ? inputTokens + outputTokens : null
    );
    return {
      inputTokens,
      outputTokens,
      totalTokens,
      usageSource: 'provider'
    };
  }

  const estIn = estimateMessagesTokens(promptMessages);
  const estOut = estimateTextTokens(completionText);
  if (estIn > 0 || estOut > 0) {
    return {
      inputTokens: estIn,
      outputTokens: estOut,
      totalTokens: estIn + estOut,
      usageSource: 'estimated'
    };
  }

  return {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    usageSource: 'unavailable'
  };
}
