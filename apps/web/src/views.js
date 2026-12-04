import {
  escapeHtml,
  filterModels,
  formatContextWindow,
  groupConversationsByDate,
  groupModelsByProvider
} from './ui-logic.js';
import { renderMarkdown } from './markdown.js';

export const AGENT_PRESETS = [
  {
    id: 'assistant',
    name: 'Assistant',
    profile: 'balanced',
    desc: 'General-purpose reasoning, writing, and analysis.',
    system: ''
  },
  {
    id: 'coder',
    name: 'Senior Coder',
    profile: 'coding',
    desc: 'Production-grade implementation, refactoring, and tests.',
    system: 'You are a senior software engineer. Write clean, well-structured, production-ready code with clear edge-case handling.'
  },
  {
    id: 'debugger',
    name: 'Debugger',
    profile: 'intelligence',
    desc: 'Root-cause analysis, stack trace inspection, and minimal fixes.',
    system: 'You are an expert debugger. Identify root causes systematically, explain why failures occur, and propose minimal, verified fixes.'
  },
  {
    id: 'reviewer',
    name: 'Code Reviewer',
    profile: 'intelligence',
    desc: 'Security, performance, and maintainability audits.',
    system: 'You are a principal code reviewer. Focus on correctness, security vulnerabilities, performance, and architectural clarity.'
  },
  {
    id: 'architect',
    name: 'System Architect',
    profile: 'reliability',
    desc: 'System design, API contracts, and scalability trade-offs.',
    system: 'You are a principal systems architect. Provide clear architectural trade-offs, data flow, and failure-mode analysis.'
  }
];

export const QUICK_ACTIONS = [
  { title: 'Build an application', sub: 'Scaffold architecture, APIs, and UI components.', agent: 'architect', prompt: 'Help me design and build a full-stack application for ' },
  { title: 'Debug code', sub: 'Trace errors and isolate root causes fast.', agent: 'debugger', prompt: 'Help me debug this issue:\n\n' },
  { title: 'Explain code', sub: 'Break down complex logic step by step.', agent: 'assistant', prompt: 'Explain how this code works and highlight any subtle edge cases:\n\n' },
  { title: 'Review a repository', sub: 'Audit structure, security, and maintainability.', agent: 'reviewer', prompt: 'Review this codebase structure and suggest prioritized improvements:\n\n' },
  { title: 'Generate a component', sub: 'Create clean, accessible, reusable UI.', agent: 'coder', prompt: 'Generate a clean, accessible component for ' },
  { title: 'Start an AI agent', sub: 'Launch a focused multi-step agent workflow.', nav: 'agents' }
];

export function renderQuickActions(container) {
  container.innerHTML = QUICK_ACTIONS.map((item, idx) => `
    <button type="button" class="quick-card" data-quick-idx="${idx}">
      <span class="quick-card-title">${escapeHtml(item.title)}</span>
      <span class="quick-card-sub">${escapeHtml(item.sub)}</span>
    </button>
  `).join('');
}

export function renderProjectsPills(container, state) {
  const all = [{ id: 'all', name: 'All' }, ...state.prefs.projects];
  container.innerHTML = all.map(p => `
    <button type="button" class="project-pill ${state.prefs.activeProjectId === p.id ? 'active' : ''}" data-project-id="${escapeHtml(p.id)}">
      ${escapeHtml(p.name)}
    </button>
  `).join('');
}

export function renderConversationsList(container, state) {
  const q = state.sidebarSearch.trim().toLowerCase();
  const projectFilter = state.prefs.activeProjectId;

  const filtered = state.conversations.filter(c => {
    if (projectFilter && projectFilter !== 'all') {
      const assigned = state.prefs.conversationProjects[c.id] || 'general';
      if (assigned !== projectFilter) return false;
    }
    if (q) {
      return (c.title || '').toLowerCase().includes(q);
    }
    return true;
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="muted" style="padding:12px 8px;font-size:12.5px;color:var(--text-muted)">No conversations${q ? ' matching search' : ''}.</div>`;
    return;
  }

  const groups = groupConversationsByDate(filtered);
  container.innerHTML = groups.map(([label, items]) => `
    <div class="conv-group-label">${escapeHtml(label)}</div>
    ${items.map(c => `
      <div class="conv-row ${c.id === state.conversationId ? 'active' : ''}" data-conv-id="${escapeHtml(c.id)}">
        <button type="button" class="conv-select" data-conv-select="${escapeHtml(c.id)}" title="${escapeHtml(c.title)}">${escapeHtml(c.title || 'New conversation')}</button>
        <button type="button" class="conv-more" data-conv-menu="${escapeHtml(c.id)}" aria-label="Conversation options">⋯</button>
      </div>
    `).join('')}
  `).join('');
}

export function createMessageNode(msg, { isLastAssistant = false } = {}) {
  const row = document.createElement('div');
  row.className = `msg-row ${msg.role === 'user' ? 'user' : 'assistant'}`;
  if (msg.id) row.dataset.msgId = msg.id;

  if (msg.role === 'user') {
    const bubble = document.createElement('div');
    bubble.className = 'msg-user-bubble';
    bubble.textContent = msg.content || '';
    row.append(bubble);
    return { row, proseEl: bubble, metaEl: null };
  }

  const wrap = document.createElement('div');
  wrap.className = 'msg-assistant';

  const avatar = document.createElement('div');
  avatar.className = 'msg-avatar';
  avatar.textContent = 'A';

  const contentWrap = document.createElement('div');
  contentWrap.className = 'msg-assistant-content';

  if (msg.status === 'streaming' || msg.gateway) {
    const thought = document.createElement('details');
    thought.className = 'thought-pill';
    const summaryText = msg.status === 'streaming'
      ? 'AInOne · Thinking & Streaming…'
      : `AInOne · Routed via ${msg.gateway || 'gateway'}${msg.latency_ms != null ? ` (${msg.latency_ms}ms)` : ''}`;
    thought.innerHTML = `<summary>${escapeHtml(summaryText)}</summary><div style="padding-top:4px;color:var(--text-muted)">Model: <code>${escapeHtml(msg.model_key || 'auto')}</code>${msg.ttft_ms != null ? ` · TTFT: ${msg.ttft_ms}ms` : ''}</div>`;
    contentWrap.append(thought);
  }

  const prose = document.createElement('div');
  prose.className = 'msg-prose';
  if (msg.status === 'streaming' && !msg.content) {
    prose.innerHTML = '<div class="streaming-dots"><span></span><span></span><span></span></div>';
  } else {
    const rawText = msg.content || (msg.tool_calls ? '```json\n' + JSON.stringify(msg.tool_calls, null, 2) + '\n```' : '');
    prose.innerHTML = renderMarkdown(rawText);
  }

  const footer = document.createElement('div');
  footer.className = 'msg-footer';

  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  meta.textContent = formatMessageMeta(msg);

  const actions = document.createElement('div');
  actions.className = 'msg-actions';
  actions.innerHTML = `
    <button type="button" class="msg-action-btn" data-action="copy-msg">Copy</button>
    ${isLastAssistant ? '<button type="button" class="msg-action-btn" data-action="regenerate-msg">Regenerate</button>' : ''}
  `;

  footer.append(meta, actions);
  contentWrap.append(prose, footer);
  wrap.append(avatar, contentWrap);
  row.append(wrap);

  return { row, proseEl: prose, metaEl: meta };
}

export function formatMessageMeta(msg) {
  const parts = [];
  if (msg.gateway) parts.push(msg.gateway);
  if (msg.model_key) parts.push(msg.model_key.split(':').slice(1).join('/'));
  if (msg.total_tokens != null) parts.push(`${msg.total_tokens.toLocaleString()} tok (${msg.usage_source || 'unavailable'})`);
  if (msg.latency_ms != null) parts.push(`${msg.latency_ms}ms`);
  if (msg.ttft_ms != null) parts.push(`TTFT ${msg.ttft_ms}ms`);
  if (msg.status && msg.status !== 'complete') parts.push(msg.status);
  return parts.join(' · ');
}

export function renderRightPanel(container, state) {
  const selectedModel = state.models.find(m => m.model_key === state.selectedModelKey);
  const gw = state.gateways.find(g => g.id === state.gateway);
  const agent = AGENT_PRESETS.find(a => a.id === state.activeAgentId) || AGENT_PRESETS[0];
  const conv = state.conversations.find(c => c.id === state.conversationId);
  const projectId = state.conversationId ? (state.prefs.conversationProjects[state.conversationId] || 'general') : 'general';
  const project = state.prefs.projects.find(p => p.id === projectId) || state.prefs.projects[0];

  const totalConvTokens = state.messages.reduce((sum, m) => sum + (Number(m.total_tokens) || 0), 0);
  const ctxWindow = selectedModel?.context_window || 8192;
  const ctxPct = Math.min(100, Math.round((totalConvTokens / ctxWindow) * 100));
  const rawName = state.user?.displayName || state.user?.email?.split('@')[0] || 'Developer';
  const firstName = rawName.split(/\s+/)[0];

  container.innerHTML = `
    <div class="agent-greeting-card">
      <svg width="32" height="32" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M24 7C20.2 7 16.7 13.5 11.5 29.8C10.2 33.8 8.7 37.8 7.5 40C10.8 40 13.6 38.4 15.8 34.4C18.2 30.1 20.8 27.6 24 27.6C27.2 27.6 29.8 30.1 32.2 34.4C34.4 38.4 37.2 40 40.5 40C39.3 37.8 37.8 33.8 36.5 29.8C31.3 13.5 27.8 7 24 7Z" fill="var(--text-muted)" fill-opacity="0.45"/>
      </svg>
      <div class="agent-greeting-text">Good to see you,<br>${escapeHtml(firstName)}. What's next?</div>
    </div>

    <div class="ctx-card">
      <div class="ctx-card-title">
        <span>Active Inference</span>
        <span class="pill-badge ${gw?.last_health_status === 'healthy' ? 'ok' : ''}">${escapeHtml(gw?.last_health_status || 'unknown')}</span>
      </div>
      <div class="ctx-kv"><span>Gateway</span><strong>${escapeHtml(state.gateway)}${gw?.experimental ? ' (local)' : ''}</strong></div>
      <div class="ctx-kv"><span>Routing</span><strong>${escapeHtml(state.routingMode === 'automatic' ? `Auto · ${state.routingProfile}` : 'Manual')}</strong></div>
      <div class="ctx-kv"><span>Model</span><strong>${escapeHtml(state.routingMode === 'automatic' ? `auto (${state.routingProfile})` : (selectedModel?.display_name || selectedModel?.model_id || 'None'))}</strong></div>
      <div class="ctx-kv"><span>Provider</span><strong>${escapeHtml(selectedModel?.provider || (state.routingMode === 'automatic' ? 'Dynamic' : '—'))}</strong></div>
    </div>

    <div class="ctx-card">
      <div class="ctx-card-title"><span>Workspace Context</span></div>
      <div class="ctx-kv"><span>Agent</span><strong>${escapeHtml(agent.name)}</strong></div>
      <div class="ctx-kv"><span>Project</span><strong>${escapeHtml(project?.name || 'General')}</strong></div>
      <div class="ctx-kv"><span>Execution</span><strong>${escapeHtml(state.isStreaming ? 'Streaming…' : 'Idle')}</strong></div>
    </div>

    <div class="ctx-card">
      <div class="ctx-card-title">
        <span>Context &amp; Tokens</span>
        <span>${ctxPct}%</span>
      </div>
      <div class="progress-track"><div class="progress-fill" style="width:${ctxPct}%"></div></div>
      <div class="ctx-kv"><span>Conversation Tokens</span><strong>${totalConvTokens.toLocaleString()}</strong></div>
      <div class="ctx-kv"><span>Context Window</span><strong>${selectedModel?.context_window ? Number(selectedModel.context_window).toLocaleString() : 'Default (8,192)'}</strong></div>
    </div>

    <div class="ctx-card">
      <div class="ctx-card-title">
        <span>System Instruction</span>
      </div>
      <textarea id="ctx-system-input" class="input-control" rows="3" placeholder="Optional system prompt…">${escapeHtml(conv?.system_instruction || '')}</textarea>
      <button id="ctx-save-system-btn" type="button" class="btn-secondary" ${!state.conversationId ? 'disabled' : ''}>Apply to Chat</button>
    </div>

    <div class="ctx-card">
      <div class="ctx-card-title">
        <span>Attachments</span>
        <span>${state.attachments.length}</span>
      </div>
      ${state.attachments.length
        ? state.attachments.map(a => `<div class="ctx-kv"><span>${escapeHtml(a.name)}</span><strong>${Math.ceil(a.size / 1024)} KB</strong></div>`).join('')
        : '<div style="font-size:12px;color:var(--text-muted)">Drop files or click the paperclip icon in the composer.</div>'}
    </div>
  `;
}

export function renderModelPickerModal(container, state) {
  const filtered = filterModels(state.models, {
    gateway: state.gateway,
    provider: state.provider,
    search: state.modelSearch,
    onlyAvailable: state.onlyAvailable
  });
  const providers = groupModelsByProvider(filtered);
  const recentItems = state.prefs.recentModels
    .map(key => state.models.find(m => m.model_key === key))
    .filter(Boolean);
  const favItems = state.prefs.favorites
    .map(key => state.models.find(m => m.model_key === key))
    .filter(Boolean);

  const renderRow = m => {
    const isFav = state.prefs.favorites.includes(m.model_key);
    const isSel = state.selectedModelKey === m.model_key && state.routingMode === 'manual';
    return `
      <div class="conv-row ${isSel ? 'active' : ''}" style="padding:6px 8px;border:1px solid ${isSel ? 'var(--accent)' : 'transparent'};border-radius:10px;margin-bottom:4px">
        <button type="button" class="conv-select" data-pick-model="${escapeHtml(m.model_key)}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;white-space:normal">
          <span style="display:flex;align-items:center;gap:8px;min-width:0">
            <span class="status-dot ${m.available ? 'ok' : 'err'}"></span>
            <span>
              <strong style="font-weight:500">${escapeHtml(m.display_name || m.model_id)}</strong>
              <span style="display:block;font-size:11.5px;color:var(--text-muted)">${escapeHtml(m.provider)} · ${escapeHtml(m.model_id)}</span>
            </span>
          </span>
          <span style="display:flex;align-items:center;gap:5px;flex-shrink:0">
            ${m.context_window ? `<span class="pill-badge">${formatContextWindow(m.context_window)}</span>` : ''}
            ${m.supports_tools ? '<span class="pill-badge">Tools</span>' : ''}
            ${m.supports_vision ? '<span class="pill-badge">Vision</span>' : ''}
          </span>
        </button>
        <button type="button" class="icon-btn" data-fav-model="${escapeHtml(m.model_key)}" title="Toggle Favorite">${isFav ? '★' : '☆'}</button>
      </div>
    `;
  };

  container.innerHTML = `
    <div class="modal-card" style="max-width:680px">
      <div class="workspace-topbar" style="border-bottom:1px solid var(--border)">
        <div class="topbar-left" style="gap:8px">
          <strong>Select Model &amp; Gateway</strong>
          <select id="picker-gateway-select" class="chip-select">
            ${state.gateways.filter(g => g.enabled).map(g => `<option value="${escapeHtml(g.id)}" ${g.id === state.gateway ? 'selected' : ''}>${escapeHtml(g.id)}${g.experimental ? ' (local exp.)' : ''}</option>`).join('')}
          </select>
        </div>
        <button id="close-model-picker" type="button" class="icon-btn" aria-label="Close">✕</button>
      </div>

      <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <input id="picker-search-input" class="input-control" style="flex:1;min-width:180px" type="search" placeholder="Search models by ID, provider, capability…" value="${escapeHtml(state.modelSearch)}">
        <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;color:var(--text-secondary)">
          <input id="picker-avail-only" type="checkbox" ${state.onlyAvailable ? 'checked' : ''}> Available only
        </label>
        <button id="picker-auto-btn" type="button" class="btn-secondary">Use Automatic (${escapeHtml(state.routingProfile)})</button>
      </div>

      <div style="padding:12px 16px;overflow-y:auto;max-height:58vh">
        ${favItems.length ? `<div class="conv-group-label">Favorites</div>${favItems.map(renderRow).join('')}` : ''}
        ${recentItems.length ? `<div class="conv-group-label">Recently Used</div>${recentItems.map(renderRow).join('')}` : ''}
        ${providers.length
          ? providers.map(([prov, items]) => `<div class="conv-group-label">${escapeHtml(prov)} (${items.length})</div>${items.map(renderRow).join('')}`).join('')
          : '<div style="padding:24px;text-align:center;color:var(--text-muted)">No models synchronized for this gateway yet. Click Refresh models in the top bar.</div>'}
      </div>
    </div>
  `;
}

export function renderModelsLibraryView(container, state) {
  const filtered = filterModels(state.models, {
    gateway: state.gateway,
    search: state.modelSearch,
    onlyAvailable: state.onlyAvailable
  });
  const grouped = groupModelsByProvider(filtered);

  container.innerHTML = `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h2>Model Library</h2>
          <p>Unified catalog for ${escapeHtml(state.gateway)} · identity keyed by <code>gateway:provider:modelId</code></p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input id="lib-search-input" class="input-control" type="search" placeholder="Filter models…" value="${escapeHtml(state.modelSearch)}">
          <button id="lib-sync-btn" type="button" class="btn-primary">Sync Catalog</button>
        </div>
      </div>

      ${grouped.length ? grouped.map(([prov, items]) => `
        <div>
          <div class="conv-group-label" style="padding-left:0">${escapeHtml(prov)} (${items.length})</div>
          <div class="cards-grid">
            ${items.map(m => {
              const isFav = state.prefs.favorites.includes(m.model_key);
              const isSel = state.selectedModelKey === m.model_key && state.routingMode === 'manual';
              return `
                <div class="model-card ${isSel ? 'selected' : ''}">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                    <div style="min-width:0">
                      <div style="font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(m.display_name || m.model_id)}</div>
                      <div style="font-size:11.5px;color:var(--text-muted);word-break:break-all">${escapeHtml(m.model_id)}</div>
                    </div>
                    <button type="button" class="icon-btn" data-fav-model="${escapeHtml(m.model_key)}" title="Favorite">${isFav ? '★' : '☆'}</button>
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap">
                    <span class="pill-badge ${m.available ? 'ok' : 'err'}">${m.available ? 'Available' : escapeHtml(m.execution_status || 'Unavailable')}</span>
                    ${m.context_window ? `<span class="pill-badge">${formatContextWindow(m.context_window)} ctx</span>` : ''}
                    ${m.supports_tools ? '<span class="pill-badge">Tools</span>' : ''}
                    ${m.supports_vision ? '<span class="pill-badge">Vision</span>' : ''}
                  </div>
                  ${m.description ? `<div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(m.description)}</div>` : ''}
                  <div style="margin-top:auto;padding-top:4px">
                    <button type="button" class="btn-secondary" style="width:100%;justify-content:center" data-use-model="${escapeHtml(m.model_key)}" ${!m.available ? 'disabled' : ''}>
                      ${isSel ? 'Selected' : 'Use in Chat'}
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `).join('') : '<div class="ctx-card"><span style="color:var(--text-muted)">No models found. Ensure OmniRoute is running and click Sync Catalog.</span></div>'}
    </div>
  `;
}

export function renderAgentsView(container, state) {
  const run = state.agentRun;
  const preset = AGENT_PRESETS.find(a => a.id === run.agentId) || AGENT_PRESETS[1];
  const badgeClass = run.status === 'completed' ? 'ok' : run.status === 'failed' ? 'err' : run.status === 'idle' ? '' : 'accent';

  container.innerHTML = `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h2>AI Agents Workspace</h2>
          <p>Runs real tasks through the AInOne backend streaming pipeline with persona system instructions and live SSE telemetry.</p>
        </div>
        <span class="pill-badge ${badgeClass}">${escapeHtml(run.status.toUpperCase())}</span>
      </div>

      <div class="cards-grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
        ${AGENT_PRESETS.filter(a => a.id !== 'assistant').map(a => `
          <button type="button" class="model-card ${run.agentId === a.id ? 'selected' : ''}" data-select-agent="${escapeHtml(a.id)}" style="text-align:left">
            <div style="font-weight:600">${escapeHtml(a.name)}</div>
            <div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(a.desc)}</div>
            <span class="pill-badge accent" style="align-self:flex-start;margin-top:4px">Profile: ${escapeHtml(a.profile)}</span>
          </button>
        `).join('')}
      </div>

      <div class="ctx-card" style="padding:16px">
        <div class="form-field">
          <label for="agent-task-input">Task Description for ${escapeHtml(preset.name)}</label>
          <textarea id="agent-task-input" class="input-control" rows="3" placeholder="Describe the engineering, debugging, or review task…">${escapeHtml(run.task)}</textarea>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button id="agent-stop-btn" type="button" class="btn-secondary" ${run.status !== 'thinking' && run.status !== 'executing' ? 'disabled' : ''}>Stop Run</button>
          <button id="agent-run-btn" type="button" class="btn-primary" ${run.status === 'thinking' || run.status === 'executing' ? 'disabled' : ''}>Run Agent</button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
        <div class="ctx-card">
          <div class="ctx-card-title"><span>Execution Timeline</span></div>
          <div class="timeline">
            ${run.steps.length
              ? run.steps.map(s => `
                <div class="timeline-step">
                  <span class="status-dot ${s.state === 'done' ? 'ok' : s.state === 'error' ? 'err' : 'warn'}" style="margin-top:5px"></span>
                  <div>
                    <div style="font-weight:500;font-size:13px">${escapeHtml(s.title)}</div>
                    <div style="font-size:11.5px;color:var(--text-muted)">${escapeHtml(s.detail || '')}</div>
                  </div>
                </div>`).join('')
              : '<div style="font-size:12.5px;color:var(--text-muted)">No execution started yet.</div>'}
          </div>
        </div>

        <div class="ctx-card">
          <div class="ctx-card-title"><span>Live Event Logs &amp; Tool Calls</span></div>
          <pre style="margin:0;max-height:220px;overflow:auto;font-size:11.5px;color:var(--text-secondary)">${escapeHtml(run.logs.join('\n') || 'Waiting for agent run…')}</pre>
        </div>
      </div>

      ${run.error ? `<div class="error-banner">${escapeHtml(run.error)}</div>` : ''}
      ${run.output ? `
        <div class="ctx-card" style="padding:16px">
          <div class="ctx-card-title"><span>Agent Output</span></div>
          <div class="msg-prose">${renderMarkdown(run.output)}</div>
        </div>` : ''}
    </div>
  `;
}

export function renderUsageView(container, state) {
  const data = state.usageData;
  const summary = data?.summary || {};
  const byModel = data?.byModel || [];
  const recentEvents = data?.recentEvents || [];

  container.innerHTML = `
    <div class="page-container">
      <div class="page-header">
        <div>
          <h2>Usage, Latency &amp; Gateway Health</h2>
          <p>Live gateway diagnostics and persisted token/latency telemetry.</p>
        </div>
        <div style="display:flex;gap:8px">
          <button id="usage-probe-btn" type="button" class="btn-secondary">Probe Gateways</button>
          <button id="usage-refresh-btn" type="button" class="btn-primary">Refresh Metrics</button>
        </div>
      </div>

      <div class="cards-grid">
        ${state.gateways.map(g => `
          <div class="metric-card">
            <div class="metric-label">${escapeHtml(g.id)} ${g.experimental ? '(local experimental)' : '(primary)'}</div>
            <div class="metric-value" style="color:${g.last_health_status === 'healthy' ? 'var(--ok)' : 'var(--text-primary)'}">${escapeHtml(g.last_health_status || 'unknown')}</div>
            <div class="metric-sub">${g.enabled ? 'Enabled' : 'Disabled'}${g.last_error_code ? ` · ${escapeHtml(g.last_error_code)}` : ''}</div>
          </div>
        `).join('')}
      </div>

      <div class="cards-grid">
        ${[
          ['Total Requests', summary.requests ?? 0, `Success: ${summary.successful ?? 0} · Failed: ${summary.failed ?? 0}`],
          ['Total Tokens', (summary.total_tokens ?? 0).toLocaleString(), `In: ${(summary.input_tokens ?? 0).toLocaleString()} · Out: ${(summary.output_tokens ?? 0).toLocaleString()}`],
          ['Avg Latency', `${summary.avg_latency_ms ?? 0}ms`, `Avg TTFT: ${summary.avg_ttft_ms ?? 0}ms`],
          ['Rate Limits / Fallbacks', `${summary.rate_limited ?? 0} / ${summary.fallback_events ?? 0}`, `Cancelled: ${summary.cancelled ?? 0}`]
        ].map(([label, val, sub]) => `
          <div class="metric-card">
            <div class="metric-label">${escapeHtml(label)}</div>
            <div class="metric-value">${escapeHtml(val)}</div>
            <div class="metric-sub">${escapeHtml(sub)}</div>
          </div>
        `).join('')}
      </div>

      <div class="data-table-wrap">
        ${byModel.length ? `
          <table class="data-table">
            <thead><tr><th>Gateway</th><th>Model</th><th>Requests</th><th>Success</th><th>429</th><th>Tokens</th><th>Avg Latency</th></tr></thead>
            <tbody>${byModel.map(r => `
              <tr>
                <td>${escapeHtml(r.gateway)}</td>
                <td><code>${escapeHtml(r.model_key || 'auto')}</code></td>
                <td>${r.requests}</td>
                <td>${r.successful ?? 0}</td>
                <td>${r.rate_limited ?? 0}</td>
                <td>${(r.total_tokens ?? 0).toLocaleString()}</td>
                <td>${r.avg_latency_ms ?? '-'}ms</td>
              </tr>`).join('')}
            </tbody>
          </table>` : '<div style="padding:16px;color:var(--text-muted)">No per-model usage recorded yet.</div>'}
      </div>

      <div class="data-table-wrap">
        ${recentEvents.length ? `
          <table class="data-table">
            <thead><tr><th>Time</th><th>Gateway</th><th>Requested → Resolved</th><th>Outcome</th><th>Tokens</th><th>Latency / TTFT</th></tr></thead>
            <tbody>${recentEvents.map(e => `
              <tr>
                <td>${escapeHtml(e.created_at)}</td>
                <td>${escapeHtml(e.gateway)}${e.fallback_used ? ' (fallback)' : ''}</td>
                <td><code>${escapeHtml(e.requested_model || '-')}</code> → <code>${escapeHtml(e.resolved_model || e.model_key || '-')}</code></td>
                <td>${escapeHtml(e.outcome)}${e.error_code ? ` (${escapeHtml(e.error_code)})` : ''}</td>
                <td>${e.total_tokens ?? '-'} (${escapeHtml(e.usage_source)})</td>
                <td>${e.latency_ms ?? '-'}ms / ${e.ttft_ms ?? '-'}ms</td>
              </tr>`).join('')}
            </tbody>
          </table>` : '<div style="padding:16px;color:var(--text-muted)">No recent events yet.</div>'}
      </div>
    </div>
  `;
}

export function renderSettingsModal(container, state) {
  const sections = [
    ['general', 'General'],
    ['appearance', 'Appearance'],
    ['models', 'Models'],
    ['providers', 'Providers'],
    ['api', 'API Configuration'],
    ['limits', 'Usage & Limits'],
    ['security', 'Privacy & Security'],
    ['shortcuts', 'Keyboard Shortcuts'],
    ['about', 'About AInOne']
  ];
  const sec = state.settingsSection;

  let bodyHtml = '';
  if (sec === 'general') {
    bodyHtml = `
      <h3 style="margin:0">General</h3>
      <div class="form-field">
        <label>Default Inference Gateway</label>
        <select id="set-default-gw" class="input-control">
          ${state.gateways.filter(g => g.enabled).map(g => `<option value="${escapeHtml(g.id)}" ${g.id === state.gateway ? 'selected' : ''}>${escapeHtml(g.id)}${g.experimental ? ' (experimental/local)' : ''}</option>`).join('')}
        </select>
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px">
        <input id="set-allow-fallback" type="checkbox" ${state.prefs.allowFallback ? 'checked' : ''}>
        Allow pre-stream gateway fallback (never routes to experimental FreeLLMAPI automatically)
      </label>
    `;
  } else if (sec === 'appearance') {
    bodyHtml = `
      <h3 style="margin:0">Appearance</h3>
      <div class="form-field">
        <label>Theme</label>
        <select id="set-theme" class="input-control">
          <option value="dark" ${state.prefs.theme === 'dark' ? 'selected' : ''}>Dark (macOS Obsidian)</option>
          <option value="light" ${state.prefs.theme === 'light' ? 'selected' : ''}>Light (macOS Paper)</option>
          <option value="system" ${state.prefs.theme === 'system' ? 'selected' : ''}>Match System</option>
        </select>
      </div>
    `;
  } else if (sec === 'models') {
    bodyHtml = `
      <h3 style="margin:0">Models &amp; Routing</h3>
      <div class="form-field">
        <label>Routing Mode</label>
        <select id="set-routing-mode" class="input-control">
          <option value="automatic" ${state.routingMode === 'automatic' ? 'selected' : ''}>Automatic Routing</option>
          <option value="manual" ${state.routingMode === 'manual' ? 'selected' : ''}>Manual Model Selection</option>
        </select>
      </div>
      <div class="form-field">
        <label>Automatic Routing Profile</label>
        <select id="set-routing-profile" class="input-control">
          ${['balanced', 'fast', 'intelligence', 'reliability', 'coding'].map(p => `<option value="${p}" ${state.routingProfile === p ? 'selected' : ''}>${p}</option>`).join('')}
        </select>
      </div>
      <button id="set-save-prefs-btn" type="button" class="btn-primary" style="align-self:flex-start">Save Model Preferences</button>
    `;
  } else if (sec === 'providers') {
    bodyHtml = `
      <h3 style="margin:0">Configured Gateways</h3>
      ${state.gateways.map(g => `
        <div class="ctx-card">
          <div class="ctx-kv"><span>Gateway ID</span><strong>${escapeHtml(g.id)}</strong></div>
          <div class="ctx-kv"><span>Base URL</span><strong>${escapeHtml(g.base_url)}</strong></div>
          <div class="ctx-kv"><span>Status</span><strong>${g.enabled ? 'Enabled' : 'Disabled'} · ${escapeHtml(g.last_health_status || 'unknown')}</strong></div>
          <div class="ctx-kv"><span>Isolation</span><strong>${g.experimental ? 'Local Experimental Only (Loopback)' : 'Primary Gateway'}</strong></div>
        </div>
      `).join('')}
    `;
  } else if (sec === 'api') {
    bodyHtml = `
      <h3 style="margin:0">API Configuration</h3>
      <p style="margin:0;color:var(--text-secondary);font-size:13px">Gateway API keys (<code>OMNIROUTE_API_KEY</code>, <code>FREELLMAPI_API_KEY</code>) are stored strictly server-side in <code>.env</code> and are never exposed to the browser.</p>
      <div class="ctx-card">
        <div class="ctx-kv"><span>AInOne API Origin</span><strong>${escapeHtml(window.location.origin)}</strong></div>
        <div class="ctx-kv"><span>Auth Mode</span><strong>${escapeHtml(state.user?.authMode || 'Not signed in')}</strong></div>
      </div>
    `;
  } else if (sec === 'limits') {
    const s = state.usageData?.summary || {};
    bodyHtml = `
      <h3 style="margin:0">Usage &amp; Limits</h3>
      <div class="ctx-card">
        <div class="ctx-kv"><span>Total Requests</span><strong>${s.requests ?? 0}</strong></div>
        <div class="ctx-kv"><span>Total Tokens</span><strong>${(s.total_tokens ?? 0).toLocaleString()}</strong></div>
        <div class="ctx-kv"><span>Rate-Limited Events</span><strong>${s.rate_limited ?? 0}</strong></div>
      </div>
    `;
  } else if (sec === 'security') {
    bodyHtml = `
      <h3 style="margin:0">Privacy &amp; Security</h3>
      <p style="margin:0;color:var(--text-secondary);font-size:13px">Conversations are persisted in your local SQLite database (<code>data/ainone.sqlite</code>). Session tokens are stored only in <code>sessionStorage</code>.</p>
      <button id="set-open-auth-btn" type="button" class="btn-secondary" style="align-self:flex-start">Manage Authentication</button>
    `;
  } else if (sec === 'shortcuts') {
    bodyHtml = `
      <h3 style="margin:0">Keyboard Shortcuts</h3>
      <div class="ctx-card">
        <div class="ctx-kv"><span>Send Message</span><strong>Enter</strong></div>
        <div class="ctx-kv"><span>New Line</span><strong>Shift + Enter</strong></div>
        <div class="ctx-kv"><span>Stop Streaming</span><strong>Escape</strong></div>
        <div class="ctx-kv"><span>New Chat</span><strong>Ctrl + N</strong></div>
        <div class="ctx-kv"><span>Toggle Sidebar</span><strong>Ctrl + B</strong></div>
        <div class="ctx-kv"><span>Open Settings</span><strong>Ctrl + ,</strong></div>
      </div>
    `;
  } else {
    bodyHtml = `
      <h3 style="margin:0">About AInOne</h3>
      <p style="margin:0;color:var(--text-secondary);font-size:13px">AInOne Unified AI Workspace · Milestone 50% Architecture. Integrates OmniRoute (primary) and FreeLLMAPI (local experimental) behind a normalized Node.js + SQLite backend.</p>
    `;
  }

  container.innerHTML = `
    <div class="modal-card">
      <div class="workspace-topbar">
        <strong>Settings</strong>
        <button id="close-settings-btn" type="button" class="icon-btn" aria-label="Close settings">✕</button>
      </div>
      <div class="settings-layout">
        <div class="settings-nav">
          ${sections.map(([id, label]) => `
            <button type="button" class="nav-item ${sec === id ? 'active' : ''}" data-settings-sec="${id}">${escapeHtml(label)}</button>
          `).join('')}
        </div>
        <div class="settings-body">${bodyHtml}</div>
      </div>
    </div>
  `;
}

export function renderCommandPalette(container, state) {
  const q = state.commandSearch.trim().toLowerCase();
  const staticCommands = [
    { id: 'cmd:new-chat', label: 'AInOne: New Chat', hint: 'Ctrl+N' },
    { id: 'cmd:nav:chat', label: 'View: Chat Session', hint: 'chat.session' },
    { id: 'cmd:nav:agents', label: 'View: AI Agents Runner', hint: 'agents.runner' },
    { id: 'cmd:nav:models', label: 'View: Model Library', hint: 'models.catalog' },
    { id: 'cmd:nav:usage', label: 'View: Usage & Gateway Health', hint: 'telemetry.usage' },
    { id: 'cmd:models', label: 'Models: Open Model Picker', hint: state.gateway },
    { id: 'cmd:sync', label: 'Models: Sync Gateway Catalog', hint: 'POST /sync' },
    { id: 'cmd:console', label: 'View: Toggle Output Console', hint: 'Ctrl+J' },
    { id: 'cmd:theme', label: 'Preferences: Toggle Color Theme', hint: state.prefs.theme },
    { id: 'cmd:settings', label: 'Preferences: Open Settings', hint: 'Ctrl+,' },
    { id: 'cmd:auth', label: 'Account: Clerk Profile & Sign Out', hint: state.user ? 'Signed in' : 'Sign In' }
  ];
  const convCommands = state.conversations.slice(0, 10).map(c => ({
    id: `conv:${c.id}`,
    label: `Open Chat: ${c.title || 'New conversation'}`,
    hint: 'Conversation'
  }));
  const all = [...staticCommands, ...convCommands].filter(item =>
    !q || item.label.toLowerCase().includes(q) || item.hint.toLowerCase().includes(q)
  );

  container.innerHTML = `
    <div class="cmd-palette">
      <input id="cmd-palette-input" class="cmd-palette-input" type="search" placeholder="Type a command or search conversations…" value="${escapeHtml(state.commandSearch)}">
      <div class="cmd-palette-list">
        ${all.length
          ? all.map((c, idx) => `
              <button type="button" class="cmd-item ${idx === 0 ? 'active' : ''}" data-cmd-id="${escapeHtml(c.id)}">
                <span>${escapeHtml(c.label)}</span>
                <span style="font-size:11px;opacity:0.75">${escapeHtml(c.hint)}</span>
              </button>
            `).join('')
          : '<div style="padding:14px;text-align:center;color:var(--text-muted)">No matching commands</div>'}
      </div>
    </div>
  `;
}

export function renderAuthModal(container, state) {
  const userCard = state.user
    ? `
      <div class="ctx-card">
        <div class="ctx-card-title"><span>Signed In</span></div>
        <div style="font-size:13px;color:var(--text-bright);font-weight:500">${escapeHtml(state.user.displayName || state.user.email || state.user.id)}</div>
        ${state.user.email ? `<div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(state.user.email)}</div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
          <button id="clerk-profile-btn" type="button" class="btn-primary">Manage Account</button>
          <button id="auth-logout-btn" type="button" class="btn-secondary">Sign Out</button>
        </div>
      </div>
    `
    : `
      <div class="ctx-card">
        <div class="ctx-card-title"><span>Clerk Authentication</span></div>
        <p style="margin:0;font-size:12px;color:var(--text-secondary)">Sign in or create an account via Clerk.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="clerk-signin-btn" type="button" class="btn-primary">Sign In</button>
          <button id="clerk-signup-btn" type="button" class="btn-secondary">Sign Up</button>
        </div>
        <div id="clerk-status-msg" style="font-size:11.5px;color:var(--text-muted)">${state.clerk?.loaded ? 'Clerk SDK ready' : 'Loading Clerk SDK…'}</div>
      </div>
    `;

  container.innerHTML = `
    <div class="modal-card" style="max-width:460px">
      <div class="workspace-topbar">
        <strong>Account</strong>
        <button id="close-auth-btn" type="button" class="icon-btn" aria-label="Close">✕</button>
      </div>
      <div style="padding:16px;display:flex;flex-direction:column;gap:12px">${userCard}</div>
    </div>
  `;
}

export function renderAuthGate(container, state) {
  const clerkStatus = state.clerk?.loaded
    ? ''
    : state.clerk?.enabled
      ? 'Loading Clerk authentication…'
      : 'Clerk is not configured in .env';

  container.innerHTML = `
    <div id="clerk-signin-mount"></div>
    <div id="gate-fallback-card" class="${state.clerk?.loaded ? 'hidden' : ''}">
      <div class="clerk-card-body">
        <div class="clerk-header">
          <h1>welcome to sign in</h1>
          <p>Welcome back! Please sign in to continue</p>
        </div>
        <div class="clerk-oauth-stack">
          <button id="gate-clerk-signin" type="button" class="clerk-continue-btn">
            <span>Sign In with Clerk</span>
            <span aria-hidden="true" style="font-size:10px;opacity:0.85">▸</span>
          </button>
        </div>
        <div id="gate-error-msg" class="clerk-error-msg">${escapeHtml(clerkStatus)}</div>
      </div>
      <div class="clerk-footer-switch">
        Don’t have an account? <button id="gate-clerk-signup" type="button" class="clerk-link-btn">Sign up</button>
      </div>
      <div class="clerk-footer-brand">
        <div class="clerk-secured-row">
          <span>Secured by</span>
          <svg width="50" height="14" viewBox="0 0 60 18" fill="none" aria-label="clerk">
            <circle cx="8" cy="9" r="6" fill="#6B6D7A"/>
            <circle cx="8" cy="9" r="2.6" fill="#F7F7F9"/>
            <text x="18" y="13" fill="#4A4B55" font-family="Inter, sans-serif" font-size="12" font-weight="700">clerk</text>
          </svg>
        </div>
        <span class="clerk-dev-btn" style="cursor:default">Development mode</span>
      </div>
    </div>
  `;
}
