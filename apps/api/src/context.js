import { estimateMessagesTokens } from './usage.js';

const DEFAULT_CONTEXT_WINDOW = 8192;

function toModelMessage(row, { allowTools = true } = {}) {
  const msg = { role: row.role, content: row.content ?? '' };
  if (allowTools) {
    if (row.tool_calls) {
      try {
        const parsed = typeof row.tool_calls === 'string' ? JSON.parse(row.tool_calls) : row.tool_calls;
        if (Array.isArray(parsed) && parsed.length > 0) msg.tool_calls = parsed;
      } catch {
        // Ignore malformed legacy tool_calls payload.
      }
    }
    if (row.role === 'tool' && row.tool_call_id) {
      msg.tool_call_id = row.tool_call_id;
    }
    if (row.name) {
      msg.name = row.name;
    }
  } else if (row.role === 'tool') {
    return {
      role: 'user',
      content: `[Tool output${row.name ? ` (${row.name})` : ''}]: ${row.content ?? ''}`
    };
  }
  return msg;
}

/**
 * Builds bounded, model-aware conversation context from persisted DB rows.
 * The conversation DB remains the single source of truth across model switches.
 */
export function buildConversationContext(conversation, storedMessages = [], options = {}) {
  const {
    contextWindow = null,
    targetModelKey = null,
    supportsTools = true,
    maxMessages = 60,
    reservedOutputTokens = null
  } = options;

  const effectiveWindow = Number.isInteger(contextWindow) && contextWindow > 512
    ? contextWindow
    : DEFAULT_CONTEXT_WINDOW;
  const outputReserve = reservedOutputTokens ?? Math.min(4096, Math.floor(effectiveWindow * 0.25));
  const systemMessage = conversation?.system_instruction
    ? [{ role: 'system', content: conversation.system_instruction }]
    : [];
  const systemTokens = estimateMessagesTokens(systemMessage);
  const maxInputTokens = Math.max(512, effectiveWindow - outputReserve - systemTokens);

  const completeRows = storedMessages
    .filter(m => m.status === 'complete' && ['user', 'assistant', 'tool'].includes(m.role));

  // Deduplicate accidental consecutive identical user messages.
  const deduped = [];
  for (const row of completeRows) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.role === 'user' && row.role === 'user' && prev.content === row.content) {
      continue;
    }
    deduped.push(row);
  }

  const lastAssistant = [...deduped].reverse().find(m => m.role === 'assistant');
  const previousModelKey = lastAssistant?.model_key ?? null;
  const modelSwitched = Boolean(
    targetModelKey && previousModelKey && previousModelKey !== targetModelKey
  );

  // Select from the newest message backwards within message-count and token budgets.
  const recentSlice = deduped.slice(-maxMessages);
  const selected = [];
  let runningTokens = 0;

  for (let i = recentSlice.length - 1; i >= 0; i--) {
    const candidate = toModelMessage(recentSlice[i], { allowTools: supportsTools !== false });
    const cost = estimateMessagesTokens([candidate]);
    if (selected.length > 0 && runningTokens + cost > maxInputTokens) {
      break;
    }
    selected.unshift(candidate);
    runningTokens += cost;
  }

  // Never start the sliced history with an orphaned `tool` turn whose `assistant` tool_calls was dropped.
  while (selected.length > 0 && selected[0].role === 'tool') {
    selected.shift();
  }

  const messages = [...systemMessage, ...selected];
  const estimatedPromptTokens = estimateMessagesTokens(messages);
  const droppedCount = Math.max(0, deduped.length - selected.length);

  return {
    messages,
    metadata: {
      contextWindow: effectiveWindow,
      knownContextWindow: Boolean(contextWindow),
      maxInputTokens,
      estimatedPromptTokens,
      includedCount: selected.length,
      droppedCount,
      truncated: droppedCount > 0,
      modelSwitched,
      previousModelKey
    }
  };
}
