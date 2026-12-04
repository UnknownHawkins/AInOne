# AInOne — AI Agents, Prompts & Context Strategy

> Verified against `apps/web/src/views.js` (`AGENT_PRESETS`), `apps/api/src/context.js`, `apps/api/src/gateway.js`, and `apps/api/src/usage.js`.

## 1. Defined Agent Personas (`AGENT_PRESETS`)

| Agent ID | Display Name | Default Routing Profile | System Prompt |
| --- | --- | --- | --- |
| `assistant` | Assistant | `balanced` | *(None — uses conversation's custom system instruction if provided)* |
| `coder` | Senior Coder | `coding` | `"You are a senior software engineer. Write clean, well-structured, production-ready code with clear edge-case handling."` |
| `debugger` | Debugger | `intelligence` | `"You are an expert debugger. Identify root causes systematically, explain why failures occur, and propose minimal, verified fixes."` |
| `reviewer` | Code Reviewer | `intelligence` | `"You are a principal code reviewer. Focus on correctness, security vulnerabilities, performance, and architectural clarity."` |
| `architect` | System Architect | `reliability` | `"You are a principal systems architect. Provide clear architectural trade-offs, data flow, and failure-mode analysis."` |

## 2. Routing Profiles -> Gateway Strategy Mapping

| Profile | OmniRoute Target (`auto/*`) | FreeLLMAPI Target (`auto:*`) |
| --- | --- | --- |
| `balanced` | `auto` | `auto` |
| `fast` | `auto/fast` | `auto:fast` |
| `intelligence` | `auto/smart` | `auto:smart` |
| `reliability` | `auto/lkgp` | `auto:reliable` |
| `coding` | `auto/coding` | `auto:coding` (if available) else `auto:balanced` + `X-FreeLLM-Task-Type: code` |

## 3. Context Handling & Memory Strategy (`apps/api/src/context.js`)
- **Single Source of Truth**: SQLite `conversations` and `messages` tables (never relies on gateway-side session memory).
- **Filtering & Deduplication**:
  - Includes only `status === 'complete'` messages with roles `user`, `assistant`, or `tool`.
  - Deduplicates consecutive identical `user` messages.
- **Token-Budget Windowing (`buildConversationContext`)**:
  - Uses the target model's `context_window` (defaults to `8192` if unknown).
  - Reserves `min(4096, floor(effectiveWindow * 0.25))` tokens for model output, plus `system_instruction` tokens.
  - Selects newest messages backward up to `maxMessages = 60` and `maxInputTokens`.
  - Strips any leading orphaned `tool` turn whose preceding `assistant` `tool_calls` message was truncated.
  - Degrades `tool` role messages into `[Tool output (name)]: ...` user messages when the target model lacks `supports_tools`.

## 4. Tool Usage & Rate Limits
- **Tool Calling**: `server.js` accepts an optional `tools` array on `/messages` and `/stream` and forwards OpenAI-compatible `tool_calls` SSE events. No arbitrary server-side shell/code execution is performed on model tool calls.
- **Rate Limiting**: Enforced per auth-hash / IP via `RateLimiter` (`AI_RATE_LIMIT_RPM=120` req/min default).
- **Token Optimization**: `usage.js` records provider-reported token counts (`usage_source: 'provider'`) when returned, and conservatively estimates tokens (`~4 chars/token + 4 framing tokens/msg`, `usage_source: 'estimated'`) otherwise.
