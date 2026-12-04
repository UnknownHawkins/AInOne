import { createSseParser, escapeHtml } from './ui-logic.js';
import { renderMarkdown } from './markdown.js';
import {
  applyTheme,
  createInitialState,
  recordRecentModel,
  saveUiPrefs,
  toggleFavoriteModel
} from './store.js';
import {
  AGENT_PRESETS,
  QUICK_ACTIONS,
  createMessageNode,
  formatMessageMeta,
  renderAgentsView,
  renderAuthGate,
  renderAuthModal,
  renderCommandPalette,
  renderConversationsList,
  renderModelPickerModal,
  renderModelsLibraryView,
  renderProjectsPills,
  renderQuickActions,
  renderRightPanel,
  renderSettingsModal,
  renderUsageView
} from './views.js';

const $ = id => document.getElementById(id);
const state = createInitialState();

function authHeaders() {
  return state.token
    ? { authorization: `Bearer ${state.token}`, 'content-type': 'application/json' }
    : { 'content-type': 'application/json' };
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...authHeaders(), ...(options.headers ?? {}) }
  });
  const payload = await response.json();
  if (!response.ok) {
    if (response.status === 401 && state.user) openAuthModal(true);
    throw new Error(payload.error?.message || `HTTP ${response.status}`);
  }
  return payload;
}

function setStatus(text) {
  state.statusText = text;
  if ($('sb-state')) $('sb-state').textContent = text;
  logConsole(text);
}

function logConsole(message) {
  const line = `[${new Date().toLocaleTimeString()}] ${message}`;
  state.consoleLogs.push(line);
  if (state.consoleLogs.length > 200) state.consoleLogs.shift();
  const out = $('bottom-console-output');
  if (out) {
    out.textContent = state.consoleLogs.join('\n');
    out.scrollTop = out.scrollHeight;
  }
}

function showError(message) {
  state.errorText = message || '';
  const banner = $('error-banner');
  if (!message) {
    banner.classList.add('hidden');
    $('error-banner-text').textContent = '';
    return;
  }
  $('error-banner-text').textContent = message;
  banner.classList.remove('hidden');
}

function syncLayoutClasses() {
  $('sidebar').classList.toggle('collapsed', Boolean(state.prefs.sidebarCollapsed));
  $('right-panel').classList.toggle('collapsed', !state.prefs.rightPanelOpen);
  $('right-panel-toggle').classList.toggle('active', Boolean(state.prefs.rightPanelOpen));
  $('sidebar').classList.toggle('mobile-open', Boolean(state.mobileSidebarOpen));
  $('mobile-backdrop').classList.toggle('open', Boolean(state.mobileSidebarOpen));
}

function syncTopbar() {
  const gw = state.gateways.find(g => g.id === state.gateway);
  const dot = $('topbar-gw-dot');
  dot.className = `status-dot ${gw?.last_health_status === 'healthy' ? 'ok' : gw?.last_health_status === 'unhealthy' ? 'err' : 'warn'}`;

  const selectedModel = state.models.find(m => m.model_key === state.selectedModelKey);
  if (state.routingMode === 'automatic') {
    $('topbar-model-label').textContent = `Auto · ${state.routingProfile}`;
  } else if (selectedModel) {
    $('topbar-model-label').textContent = selectedModel.display_name || selectedModel.model_id;
  } else {
    $('topbar-model-label').textContent = 'Select Model';
  }

  $('topbar-gateway-pill').textContent = `${state.gateway}${gw?.experimental ? ' (local)' : ''}`;
  if ($('sb-gateway')) $('sb-gateway').textContent = state.gateway;
  if ($('sb-model')) $('sb-model').textContent = $('topbar-model-label').textContent;
  if ($('sb-tokens')) {
    const tot = state.messages.reduce((sum, m) => sum + (Number(m.total_tokens) || 0), 0);
    $('sb-tokens').textContent = `${tot.toLocaleString()} tok`;
  }
  if ($('topbar-auth-btn')) {
    $('topbar-auth-btn').textContent = state.user
      ? (state.user.email || state.user.displayName || state.user.id)
      : 'Sign In';
  }
  const routingVal = state.routingMode === 'manual' ? 'manual' : `automatic:${state.routingProfile}`;
  $('composer-routing-select').value = routingVal;
  $('composer-agent-select').value = state.activeAgentId;
}

function renderSidebar() {
  renderProjectsPills($('project-pills'), state);
  renderConversationsList($('conversations-list'), state);

  const avatarEl = $('user-avatar');
  const nameEl = $('user-display-name');
  const subEl = $('user-auth-sub');
  if (state.user) {
    const label = state.user.email || state.user.displayName || state.user.id;
    if (state.user.imageUrl) {
      avatarEl.innerHTML = `<img src="${escapeHtml(state.user.imageUrl)}" alt="" style="width:100%;height:100%;border-radius:999px;object-fit:cover">`;
    } else {
      avatarEl.textContent = label.slice(0, 1).toUpperCase();
    }
    nameEl.textContent = label;
    subEl.textContent = state.user.authMode;
  } else {
    avatarEl.textContent = 'A';
    nameEl.textContent = 'Sign In';
    subEl.textContent = 'Authentication required';
  }
}

function renderMessagesList() {
  const list = $('messages-list');
  const empty = $('empty-state');
  if (!state.conversationId || state.messages.length === 0) {
    empty.classList.remove('hidden');
    list.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  empty.classList.add('hidden');
  list.classList.remove('hidden');
  list.innerHTML = '';

  const lastAssistantIdx = [...state.messages].reverse().findIndex(m => m.role === 'assistant');
  const actualLastAssistantIdx = lastAssistantIdx >= 0 ? state.messages.length - 1 - lastAssistantIdx : -1;

  state.messages.forEach((msg, idx) => {
    const { row } = createMessageNode(msg, { isLastAssistant: idx === actualLastAssistantIdx });
    list.append(row);
  });

  $('chat-scroll').scrollTop = $('chat-scroll').scrollHeight;
}

function renderAttachments() {
  const strip = $('attachment-strip');
  if (!state.attachments.length) {
    strip.classList.add('hidden');
    strip.innerHTML = '';
    return;
  }
  strip.classList.remove('hidden');
  strip.innerHTML = state.attachments.map(a => `
    <div class="attachment-chip">
      ${a.kind === 'image' && a.previewUrl ? `<img src="${escapeHtml(a.previewUrl)}" alt="">` : ''}
      <span>${escapeHtml(a.name)}</span>
      <button type="button" data-remove-att="${escapeHtml(a.id)}" aria-label="Remove attachment">✕</button>
    </div>
  `).join('');
}

function renderActiveView() {
  const active = state.prefs.activeView;
  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.nav === active);
  });

  ['chat', 'agents', 'models', 'usage'].forEach(v => {
    $(`view-${v}`).classList.toggle('hidden', active !== v);
  });

  if (active === 'models') renderModelsLibraryView($('models-scroll'), state);
  if (active === 'agents') renderAgentsView($('agents-scroll'), state);
  if (active === 'usage') renderUsageView($('usage-scroll'), state);
  if (state.prefs.rightPanelOpen) renderRightPanel($('right-panel-content'), state);
  syncTopbar();
}

function switchView(viewName) {
  state.prefs.activeView = viewName;
  state.mobileSidebarOpen = false;
  saveUiPrefs(state.prefs);
  syncLayoutClasses();
  renderActiveView();
  if (viewName === 'usage') {
    loadUsageDashboard().catch(e => showError(e.message));
  }
}

async function loadGateways() {
  const res = await api('/api/gateways');
  state.gateways = res.data;
  const enabled = state.gateways.filter(g => g.enabled);
  if (enabled.length && !enabled.some(g => g.id === state.gateway)) {
    state.gateway = enabled[0].id;
  }
}

async function loadModels() {
  const res = await api(`/api/models${state.gateway ? `?gateway=${encodeURIComponent(state.gateway)}` : ''}`);
  state.models = res.data;
  if (!state.selectedModelKey || !state.models.some(m => m.model_key === state.selectedModelKey)) {
    const firstAvail = state.models.find(m => m.available);
    state.selectedModelKey = firstAvail?.model_key || state.models[0]?.model_key || '';
  }
}

async function loadPreferences() {
  const res = await api(`/api/preferences?gateway=${encodeURIComponent(state.gateway)}`).catch(() => ({ data: null }));
  if (res.data) {
    if (res.data.routing_mode) state.routingMode = res.data.routing_mode;
    if (res.data.routing_profile) state.routingProfile = res.data.routing_profile;
    if (res.data.model_key) state.selectedModelKey = res.data.model_key;
  }
}

async function persistGatewayPreferences() {
  if (!state.user) return;
  await api('/api/preferences', {
    method: 'PUT',
    body: JSON.stringify({
      gateway: state.gateway,
      modelKey: state.selectedModelKey || null,
      routingMode: state.routingMode,
      routingProfile: state.routingProfile
    })
  }).catch(() => {});
}

async function loadConversations() {
  const res = await api('/api/conversations');
  state.conversations = res.data;
  renderSidebar();
}

async function selectConversation(id) {
  state.conversationId = id;
  state.mobileSidebarOpen = false;
  showError('');
  const res = await api(`/api/conversations/${id}/messages`);
  state.messages = res.data;
  renderSidebar();
  renderMessagesList();
  renderActiveView();
  syncLayoutClasses();
}

async function newConversation(systemInstruction = null) {
  const agent = AGENT_PRESETS.find(a => a.id === state.activeAgentId);
  const sys = systemInstruction ?? (agent?.system || null);
  const res = await api('/api/conversations', {
    method: 'POST',
    body: JSON.stringify({ systemInstruction: sys })
  });
  await loadConversations();
  await selectConversation(res.data.id);
}

async function loadUsageDashboard() {
  const [gwRes, usageRes] = await Promise.all([api('/api/gateways'), api('/api/usage')]);
  state.gateways = gwRes.data;
  state.usageData = usageRes.data;
  if (state.prefs.activeView === 'usage') {
    renderUsageView($('usage-scroll'), state);
  }
  syncTopbar();
}

async function syncModelsCatalog() {
  showError('');
  setStatus('Syncing catalog…');
  try {
    const res = await api('/api/gateways/sync', {
      method: 'POST',
      body: JSON.stringify({ gateway: state.gateway })
    });
    await loadGateways();
    await loadModels();
    const entry = res.data[0];
    if (entry?.status === 'unhealthy') {
      showError(`Gateway sync warning (${entry.gateway}): ${entry.error?.message || 'unhealthy'}`);
      setStatus(`${entry.gateway} unhealthy`);
    } else {
      setStatus(`Synced ${entry?.models ?? 0} models`);
    }
    renderActiveView();
    if (state.modelPickerOpen) renderModelPickerModal($('model-picker-modal'), state);
  } catch (error) {
    showError(error.message);
    setStatus('Sync failed');
  }
}

function buildAttachedPrompt(rawPrompt) {
  if (!state.attachments.length) return rawPrompt;
  const parts = state.attachments.map(a => {
    if (a.kind === 'text') {
      return `\n\n[Attached file: ${a.name}]\n\`\`\`\n${a.content}\n\`\`\``;
    }
    return `\n\n[Attached image: ${a.name} (${Math.ceil(a.size / 1024)} KB) — note: current AInOne text stream endpoint forwards metadata only]`;
  });
  return rawPrompt + parts.join('');
}

async function streamPrompt(rawMessage, { targetConversationId = null, onDelta, onDone } = {}) {
  const convId = targetConversationId || state.conversationId;
  const selectedModel = state.models.find(m => m.model_key === state.selectedModelKey);
  const manual = state.routingMode === 'manual';

  if (manual && !selectedModel) {
    throw new Error('Select an available model or switch to Automatic routing.');
  }
  if (manual && selectedModel) {
    recordRecentModel(state, selectedModel.model_key);
  }

  state.controller = new AbortController();
  state.isStreaming = true;
  $('send-btn').classList.add('hidden');
  $('stop-btn').classList.remove('hidden');
  setStatus('Streaming…');
  if (state.prefs.rightPanelOpen) renderRightPanel($('right-panel-content'), state);

  try {
    const response = await fetch(`/api/conversations/${convId}/stream`, {
      method: 'POST',
      headers: authHeaders(),
      signal: state.controller.signal,
      body: JSON.stringify({
        message: rawMessage,
        gateway: state.gateway,
        model: manual ? selectedModel.model_id : undefined,
        routingMode: manual ? 'manual' : 'automatic',
        routingProfile: state.routingProfile,
        allowFallback: Boolean(state.prefs.allowFallback),
        clientRequestId: crypto.randomUUID()
      })
    });

    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.error?.message || `HTTP ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = createSseParser();

    const processEvents = events => {
      for (const evt of events) {
        if (evt.event === 'delta') {
          onDelta?.(evt.data.content || '', evt);
        } else if (evt.event === 'tool_calls') {
          onDelta?.(`\n\`\`\`json\n${JSON.stringify(evt.data.toolCalls, null, 2)}\n\`\`\`\n`, evt);
        } else if (evt.event === 'done') {
          onDone?.(evt.data);
        } else if (evt.event === 'error') {
          throw new Error(evt.data?.error?.message || 'Gateway stream failed');
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      processEvents(parser.push(decoder.decode(value, { stream: true })));
    }
    processEvents(parser.flush());
    setStatus('Ready');
  } finally {
    state.controller = null;
    state.isStreaming = false;
    $('send-btn').classList.remove('hidden');
    $('stop-btn').classList.add('hidden');
    if (state.prefs.rightPanelOpen) renderRightPanel($('right-panel-content'), state);
  }
}

async function handleChatSend(overridePrompt = null) {
  if (state.isStreaming) return;
  showError('');

  const input = $('prompt-input');
  const rawText = overridePrompt ?? input.value.trim();
  if (!rawText) return;

  if (!state.conversationId) {
    await newConversation();
  }

  const finalMessage = buildAttachedPrompt(rawText);
  if (!overridePrompt) {
    input.value = '';
    autoResizeTextarea(input);
    state.attachments = [];
    renderAttachments();
  }

  const userMsg = { role: 'user', content: finalMessage, status: 'complete' };
  const assistantMsg = { role: 'assistant', content: '', status: 'streaming' };
  state.messages.push(userMsg, assistantMsg);
  renderMessagesList();

  const lastRow = $('messages-list').lastElementChild;
  const proseEl = lastRow?.querySelector('.msg-prose');
  const metaEl = lastRow?.querySelector('.msg-meta');

  try {
    await streamPrompt(finalMessage, {
      onDelta: chunk => {
        assistantMsg.content += chunk;
        if (proseEl) proseEl.innerHTML = renderMarkdown(assistantMsg.content);
        $('chat-scroll').scrollTop = $('chat-scroll').scrollHeight;
      },
      onDone: data => {
        assistantMsg.status = 'complete';
        assistantMsg.gateway = data.routing?.gateway;
        assistantMsg.model_key = data.routing?.resolvedModel ? `${data.routing.gateway}:${data.routing.resolvedModel}` : undefined;
        assistantMsg.total_tokens = data.usage?.totalTokens;
        assistantMsg.usage_source = data.usage?.usageSource;
        assistantMsg.latency_ms = data.latencyMs;
        assistantMsg.ttft_ms = data.ttftMs;
        if (metaEl) metaEl.textContent = formatMessageMeta(assistantMsg);
      }
    });
    await loadConversations().catch(() => {});
  } catch (error) {
    if (error.name === 'AbortError') {
      assistantMsg.status = 'cancelled';
      if (metaEl) metaEl.textContent = 'cancelled';
      setStatus('Cancelled');
    } else {
      assistantMsg.status = 'failed';
      if (!assistantMsg.content && proseEl) {
        proseEl.innerHTML = `<span style="color:var(--err)">Failed: ${escapeHtml(error.message)}</span>`;
      }
      showError(error.message);
      setStatus('Error');
    }
  }
}

async function runAgentTask() {
  const run = state.agentRun;
  if (run.status === 'thinking' || run.status === 'executing') return;
  const taskInput = $('agent-task-input');
  run.task = taskInput?.value.trim() || '';
  if (!run.task) return;

  const preset = AGENT_PRESETS.find(a => a.id === run.agentId) || AGENT_PRESETS[1];
  run.status = 'thinking';
  run.output = '';
  run.error = '';
  run.logs = [`[${new Date().toLocaleTimeString()}] Starting ${preset.name} (profile: ${preset.profile})`];
  run.steps = [
    { title: 'Initialize Agent Context', detail: `Creating isolated conversation with ${preset.name} instructions`, state: 'active' },
    { title: 'Stream Gateway Execution', detail: `Gateway: ${state.gateway}`, state: 'pending' }
  ];
  renderAgentsView($('agents-scroll'), state);

  const prevProfile = state.routingProfile;
  const prevMode = state.routingMode;
  state.routingMode = 'automatic';
  state.routingProfile = preset.profile;

  try {
    const convRes = await api('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({
        title: `[Agent: ${preset.name}] ${run.task.slice(0, 42)}`,
        systemInstruction: preset.system
      })
    });
    const convId = convRes.data.id;
    run.steps[0].state = 'done';
    run.steps[1].state = 'active';
    run.status = 'executing';
    run.logs.push(`[${new Date().toLocaleTimeString()}] Conversation ${convId.slice(0, 8)} created`);
    renderAgentsView($('agents-scroll'), state);

    await streamPrompt(run.task, {
      targetConversationId: convId,
      onDelta: (chunk, evt) => {
        run.output += chunk;
        if (evt.event === 'tool_calls') {
          run.logs.push(`[${new Date().toLocaleTimeString()}] Received tool_calls event`);
        }
        const outEl = $('agents-scroll').querySelector('.msg-prose');
        if (outEl) {
          outEl.innerHTML = renderMarkdown(run.output);
        } else {
          renderAgentsView($('agents-scroll'), state);
        }
      },
      onDone: data => {
        run.steps[1].state = 'done';
        run.steps[1].detail = `${data.routing?.resolvedModel || 'auto'} · ${data.latencyMs ?? 0}ms`;
        run.status = 'completed';
        run.logs.push(`[${new Date().toLocaleTimeString()}] Completed (${data.usage?.totalTokens ?? '?'} tokens, ${data.usage?.usageSource || 'n/a'})`);
      }
    });
    await loadConversations().catch(() => {});
  } catch (err) {
    run.status = 'failed';
    run.error = err.message;
    run.logs.push(`[${new Date().toLocaleTimeString()}] Failed: ${err.message}`);
  } finally {
    state.routingProfile = prevProfile;
    state.routingMode = prevMode;
    renderAgentsView($('agents-scroll'), state);
  }
}

function autoResizeTextarea(el) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(220, Math.max(44, el.scrollHeight))}px`;
}

async function handleFilesAdded(fileList) {
  for (const file of [...fileList]) {
    if (file.size > 512 * 1024) {
      showError(`File "${file.name}" exceeds the 512 KB attachment limit.`);
      continue;
    }
    const isImage = file.type.startsWith('image/');
    if (isImage) {
      const previewUrl = URL.createObjectURL(file);
      state.attachments.push({ id: crypto.randomUUID(), name: file.name, size: file.size, kind: 'image', previewUrl });
    } else {
      const content = await file.text();
      state.attachments.push({ id: crypto.randomUUID(), name: file.name, size: file.size, kind: 'text', content });
    }
  }
  renderAttachments();
  if (state.prefs.rightPanelOpen) renderRightPanel($('right-panel-content'), state);
}

function openModelPicker(open) {
  state.modelPickerOpen = open;
  const modal = $('model-picker-modal');
  modal.classList.toggle('hidden', !open);
  if (open) {
    renderModelPickerModal(modal, state);
    $('picker-search-input')?.focus();
  }
}

function openSettings(open, section = null) {
  if (section) state.settingsSection = section;
  state.settingsOpen = open;
  const modal = $('settings-modal');
  modal.classList.toggle('hidden', !open);
  if (open) renderSettingsModal(modal, state);
}

function openAuthModal(open) {
  state.authModalOpen = open;
  const modal = $('auth-modal');
  modal.classList.toggle('hidden', !open);
  if (open) renderAuthModal(modal, state);
}

let isBootstrapping = false;
let clerkListenerAttached = false;
let lastFailedToken = '';

async function initClerk() {
  try {
    const res = await fetch('/api/auth/clerk-config');
    if (!res.ok) return;
    const cfg = (await res.json()).data;
    if (!cfg?.enabled || !cfg.publishableKey || !cfg.frontendApi) return;
    state.clerk = { ...cfg, loaded: false };

    if (!window.__internal_ClerkUICtor) {
      await new Promise((resolve, reject) => {
        const uiScript = document.createElement('script');
        uiScript.async = true;
        uiScript.crossOrigin = 'anonymous';
        uiScript.src = `https://${cfg.frontendApi}/npm/@clerk/ui@1/dist/ui.browser.js`;
        uiScript.onload = resolve;
        uiScript.onerror = () => reject(new Error('Failed to load @clerk/ui bundle'));
        document.head.appendChild(uiScript);
      });
    }

    if (!window.Clerk) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.async = true;
        script.crossOrigin = 'anonymous';
        script.dataset.clerkPublishableKey = cfg.publishableKey;
        script.src = `https://${cfg.frontendApi}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`;
        script.onload = resolve;
        script.onerror = () => reject(new Error('Failed to load @clerk/clerk-js bundle'));
        document.head.appendChild(script);
      });
    }
    if (window.Clerk) {
      await window.Clerk.load(
        window.__internal_ClerkUICtor
          ? { ui: { ClerkUI: window.__internal_ClerkUICtor } }
          : undefined
      );
      state.clerk.loaded = true;
      if (window.Clerk.session) {
        const clerkToken = await window.Clerk.session.getToken();
        if (clerkToken) {
          state.token = clerkToken;
          sessionStorage.setItem('ainone-token', clerkToken);
        }
      }
      if (!clerkListenerAttached) {
        clerkListenerAttached = true;
        window.Clerk.addListener(async ({ session }) => {
          if (!session) return;
          const t = await session.getToken();
          if (!t || t === state.token || t === lastFailedToken || isBootstrapping) return;
          if (state.user) {
            state.token = t;
            sessionStorage.setItem('ainone-token', t);
          } else {
            await applySessionToken(t);
          }
        });
      }
      if (state.authModalOpen) renderAuthModal($('auth-modal'), state);
    }
  } catch (err) {
    state.clerk = { ...(state.clerk || {}), loaded: false, error: err?.message || 'Failed to load Clerk SDK' };
    logConsole(`Clerk SDK unavailable: ${state.clerk.error}`);
  }
}

function showAuthGate(locked, errorMsg = '') {
  const gate = $('auth-gate');
  const alreadyOpen = !gate.classList.contains('hidden');
  gate.classList.toggle('hidden', !locked);
  $('vscode-root').classList.toggle('hidden', locked);
  const prevMount = $('clerk-signin-mount');
  if (!locked) {
    if (prevMount && window.Clerk?.unmountSignIn) {
      try { window.Clerk.unmountSignIn(prevMount); } catch {}
    }
    return;
  }
  if (alreadyOpen && prevMount && prevMount.childElementCount > 0) {
    if (errorMsg && $('gate-error-msg')) $('gate-error-msg').textContent = errorMsg;
    return;
  }
  renderAuthGate($('auth-gate-card'), state);
  const mountEl = $('clerk-signin-mount');
  if (window.Clerk?.loaded && mountEl) {
    try {
      window.Clerk.mountSignIn(mountEl, { routing: 'hash' });
      $('gate-fallback-card')?.classList.add('hidden');
    } catch (err) {
      $('gate-fallback-card')?.classList.remove('hidden');
      if ($('gate-error-msg')) $('gate-error-msg').textContent = err?.message || 'Unable to mount Clerk SignIn.';
    }
  }
  if (errorMsg && $('gate-error-msg')) $('gate-error-msg').textContent = errorMsg;
}

async function bootstrap() {
  if (isBootstrapping) return;
  isBootstrapping = true;
  try {
    applyTheme(state.prefs.theme);
    syncLayoutClasses();
    renderQuickActions($('quick-actions-grid'));
    renderSidebar();
    renderActiveView();

    if (!state.clerk.loaded) {
      await initClerk();
    }

    if (!state.token) {
      setStatus('Auth required');
      showAuthGate(true);
      return;
    }

    try {
      const me = await api('/api/auth/me');
      lastFailedToken = '';
      state.user = me.data;
      showAuthGate(false);
      openAuthModal(false);
      await loadGateways();
      await loadPreferences();
      await loadModels();
      await loadConversations();
      if (!state.conversationId && state.conversations[0]) {
        await selectConversation(state.conversations[0].id);
      }
      setStatus('Ready');
    } catch (err) {
      lastFailedToken = state.token;
      state.token = '';
      state.user = null;
      sessionStorage.removeItem('ainone-token');
      setStatus('Auth required');
      showAuthGate(true, err?.message || 'Authentication failed.');
    }
    renderSidebar();
    renderActiveView();
  } finally {
    isBootstrapping = false;
  }
}

// ==========================================================================
// Event Delegation & Listeners
// ==========================================================================
$('sidebar-collapse-btn').onclick = () => {
  state.prefs.sidebarCollapsed = true;
  state.mobileSidebarOpen = false;
  saveUiPrefs(state.prefs);
  syncLayoutClasses();
};

$('sidebar-expand-btn').onclick = () => {
  if (window.innerWidth <= 860) {
    state.mobileSidebarOpen = !state.mobileSidebarOpen;
  } else {
    state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed;
    saveUiPrefs(state.prefs);
  }
  syncLayoutClasses();
};

$('mobile-backdrop').onclick = () => {
  state.mobileSidebarOpen = false;
  syncLayoutClasses();
};

$('right-panel-toggle').onclick = () => {
  state.prefs.rightPanelOpen = !state.prefs.rightPanelOpen;
  saveUiPrefs(state.prefs);
  syncLayoutClasses();
  if (state.prefs.rightPanelOpen) renderRightPanel($('right-panel-content'), state);
};

$('theme-toggle-btn').onclick = () => {
  const next = state.prefs.theme === 'dark' ? 'light' : 'dark';
  state.prefs.theme = next;
  saveUiPrefs(state.prefs);
  applyTheme(next);
};

$('new-chat-btn').onclick = () => {
  switchView('chat');
  state.conversationId = null;
  state.messages = [];
  renderSidebar();
  renderMessagesList();
  renderActiveView();
  $('prompt-input').focus();
};

$('sidebar-search-input').oninput = e => {
  state.sidebarSearch = e.target.value;
  renderConversationsList($('conversations-list'), state);
};

$('add-project-btn').onclick = () => {
  const name = window.prompt('New project name:');
  if (!name || !name.trim()) return;
  const id = `proj-${Date.now()}`;
  state.prefs.projects.push({ id, name: name.trim(), color: '#0A84FF' });
  state.prefs.activeProjectId = id;
  saveUiPrefs(state.prefs);
  renderSidebar();
};

$('project-pills').onclick = e => {
  const btn = e.target.closest('[data-project-id]');
  if (!btn) return;
  state.prefs.activeProjectId = btn.dataset.projectId;
  saveUiPrefs(state.prefs);
  renderSidebar();
};

$('conversations-list').onclick = async e => {
  const sel = e.target.closest('[data-conv-select]');
  if (sel) {
    switchView('chat');
    await selectConversation(sel.dataset.convSelect);
    return;
  }
  const menuBtn = e.target.closest('[data-conv-menu]');
  if (menuBtn) {
    const convId = menuBtn.dataset.convMenu;
    const rect = menuBtn.getBoundingClientRect();
    const menu = $('conv-context-menu');
    state.contextMenuConvId = convId;
    menu.innerHTML = `
      <button type="button" data-cm="rename">Rename</button>
      <button type="button" data-cm="assign">Assign to Project</button>
      <button type="button" class="danger" data-cm="delete">Delete</button>
    `;
    menu.style.top = `${Math.min(window.innerHeight - 130, rect.bottom + 4)}px`;
    menu.style.left = `${Math.min(window.innerWidth - 180, rect.left)}px`;
    menu.classList.remove('hidden');
  }
};

$('conv-context-menu').onclick = async e => {
  const btn = e.target.closest('[data-cm]');
  const convId = state.contextMenuConvId;
  $('conv-context-menu').classList.add('hidden');
  if (!btn || !convId) return;

  if (btn.dataset.cm === 'rename') {
    const conv = state.conversations.find(c => c.id === convId);
    const next = window.prompt('Rename conversation:', conv?.title || '');
    if (next && next.trim()) {
      await api(`/api/conversations/${convId}`, { method: 'PATCH', body: JSON.stringify({ title: next.trim() }) });
      await loadConversations();
    }
  } else if (btn.dataset.cm === 'assign') {
    const choices = state.prefs.projects.map(p => `${p.id}: ${p.name}`).join('\n');
    const picked = window.prompt(`Enter project ID:\n${choices}`, state.prefs.conversationProjects[convId] || 'general');
    if (picked && state.prefs.projects.some(p => p.id === picked.trim())) {
      state.prefs.conversationProjects[convId] = picked.trim();
      saveUiPrefs(state.prefs);
      renderSidebar();
      renderActiveView();
    }
  } else if (btn.dataset.cm === 'delete') {
    await api(`/api/conversations/${convId}`, { method: 'DELETE' });
    if (state.conversationId === convId) {
      state.conversationId = null;
      state.messages = [];
      renderMessagesList();
    }
    await loadConversations();
    renderActiveView();
  }
};

document.addEventListener('click', e => {
  if (!e.target.closest('#conv-context-menu') && !e.target.closest('[data-conv-menu]')) {
    $('conv-context-menu').classList.add('hidden');
  }
  if (!e.target.closest('#menubar-dropdown') && !e.target.closest('#titlebar-menu')) {
    closeMenuBar();
  }
});

// ==========================================================================
// VS Code Menu Bar (File, Edit, Selection, View, Go, Run, Terminal, Help)
// ==========================================================================
let activeMenuKey = null;

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  setStatus(`Saved ${filename}`);
}

function duplicatePromptLine(selectionMode) {
  const el = $('prompt-input');
  if (!el) return;
  el.focus();
  const s = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1;
  const eIdx = el.value.indexOf('\n', el.selectionStart);
  const e = eIdx === -1 ? el.value.length : eIdx;
  const line = el.value.slice(s, e);
  el.setRangeText(`${line}\n${line}`, s, e, selectionMode);
  autoResizeTextarea(el);
}

function movePromptLine(delta) {
  const el = $('prompt-input');
  if (!el) return;
  el.focus();
  const lines = el.value.split('\n');
  const idx = el.value.slice(0, el.selectionStart).split('\n').length - 1;
  const target = idx + delta;
  if (target >= 0 && target < lines.length) {
    [lines[idx], lines[target]] = [lines[target], lines[idx]];
    el.value = lines.join('\n');
  }
}

function exportActiveConversation(askName = false) {
  const conv = state.conversations.find(c => c.id === state.conversationId);
  const title = (conv?.title || 'ainone-chat').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
  const defaultName = `${title}.md`;
  const filename = askName ? (window.prompt('Save conversation as:', defaultName) || '').trim() : defaultName;
  if (!filename) return;
  const lines = [`# ${conv?.title || 'AInOne Conversation'}\n`];
  for (const m of state.messages) {
    lines.push(`## ${m.role === 'user' ? 'User' : 'AInOne'}\n\n${m.content || ''}\n`);
  }
  downloadTextFile(filename, lines.join('\n'), 'text/markdown;charset=utf-8');
}

async function openFolderIntoContext() {
  if (typeof window.showDirectoryPicker === 'function') {
    try {
      const dir = await window.showDirectoryPicker();
      const files = [];
      for await (const entry of dir.values()) {
        if (entry.kind === 'file' && files.length < 10) {
          files.push(await entry.getFile());
        }
      }
      if (files.length) await handleFilesAdded(files);
      setStatus(`Loaded folder: ${dir.name}`);
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  $('file-attach-input').click();
}

function getMenubarItems(key) {
  const autoSaveOn = state.prefs.autoSave !== false;
  const menus = {
    file: [
      { label: 'New Text File', shortcut: 'Ctrl+N', action: () => $('new-chat-btn').click() },
      { label: 'New Project...', action: () => $('add-project-btn').click() },
      { label: 'New Window', shortcut: 'Ctrl+Shift+N', action: () => window.open(window.location.href, '_blank') },
      { sep: true },
      { label: 'Open File...', shortcut: 'Ctrl+O', action: () => $('file-attach-input').click() },
      { label: 'Open Folder...', shortcut: 'Ctrl+K Ctrl+O', action: openFolderIntoContext },
      { label: 'Open Recent', shortcut: '›', action: () => openCommandPalette(true) },
      { sep: true },
      { label: 'Save', shortcut: 'Ctrl+S', action: () => exportActiveConversation(false) },
      { label: 'Save As...', shortcut: 'Ctrl+Shift+S', action: () => exportActiveConversation(true) },
      { sep: true },
      { label: 'Auto Save', checked: autoSaveOn, action: () => { state.prefs.autoSave = !autoSaveOn; saveUiPrefs(state.prefs); setStatus(`Auto Save ${state.prefs.autoSave ? 'enabled' : 'disabled'}`); } },
      { label: 'Preferences', shortcut: '›', action: () => openSettings(true) },
      { sep: true },
      { label: 'Close Editor', shortcut: 'Ctrl+F4', action: () => $('new-chat-btn').click() },
      { label: 'Exit', action: () => openAuthModal(true) }
    ],
    edit: [
      { label: 'Undo', shortcut: 'Ctrl+Z', action: () => { $('prompt-input')?.focus(); document.execCommand?.('undo'); } },
      { label: 'Redo', shortcut: 'Ctrl+Y', action: () => { $('prompt-input')?.focus(); document.execCommand?.('redo'); } },
      { sep: true },
      { label: 'Cut', shortcut: 'Ctrl+X', action: async () => {
        const el = $('prompt-input');
        const sel = window.getSelection()?.toString() || (el ? el.value.slice(el.selectionStart, el.selectionEnd) : '');
        if (sel) {
          await navigator.clipboard.writeText(sel).catch(() => {});
          if (el && el.selectionStart !== el.selectionEnd) {
            el.setRangeText('', el.selectionStart, el.selectionEnd, 'start');
            autoResizeTextarea(el);
          }
          setStatus('Cut to clipboard');
        }
      } },
      { label: 'Copy', shortcut: 'Ctrl+C', action: async () => {
        const el = $('prompt-input');
        const sel = window.getSelection()?.toString() || (el ? el.value.slice(el.selectionStart, el.selectionEnd) : '');
        const last = [...state.messages].reverse().find(m => m.role === 'assistant');
        const text = sel || last?.content || '';
        if (text) { await navigator.clipboard.writeText(text).catch(() => {}); setStatus('Copied to clipboard'); }
      } },
      { label: 'Paste', shortcut: 'Ctrl+V', action: async () => {
        const el = $('prompt-input');
        if (!el) return;
        const clip = await navigator.clipboard.readText().catch(() => '');
        if (clip) {
          el.focus();
          el.setRangeText(clip, el.selectionStart, el.selectionEnd, 'end');
          autoResizeTextarea(el);
        }
      } },
      { sep: true },
      { label: 'Find', shortcut: 'Ctrl+F', action: () => $('sidebar-search-input')?.focus() },
      { label: 'Replace', shortcut: 'Ctrl+H', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        const find = window.prompt('Find in prompt:');
        if (!find) return;
        const rep = window.prompt(`Replace "${find}" with:`, '');
        if (rep == null) return;
        el.value = el.value.split(find).join(rep);
        autoResizeTextarea(el);
        setStatus('Replaced in prompt');
      } },
      { sep: true },
      { label: 'Find in Files', shortcut: 'Ctrl+Shift+F', action: () => $('sidebar-search-input')?.focus() },
      { label: 'Replace in Files', shortcut: 'Ctrl+Shift+H', action: () => $('sidebar-search-input')?.focus() },
      { sep: true },
      { label: 'Toggle Line Comment', shortcut: 'Ctrl+/', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        const start = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1;
        const endIdx = el.value.indexOf('\n', el.selectionEnd);
        const end = endIdx === -1 ? el.value.length : endIdx;
        const block = el.value.slice(start, end);
        const toggled = block.split('\n').map(l => (l.startsWith('// ') ? l.slice(3) : `// ${l}`)).join('\n');
        el.setRangeText(toggled, start, end, 'select');
        autoResizeTextarea(el);
      } },
      { label: 'Toggle Block Comment', shortcut: 'Shift+Alt+A', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        const sel = el.value.slice(el.selectionStart, el.selectionEnd);
        const next = sel.startsWith('/*') && sel.endsWith('*/') ? sel.slice(2, -2).trim() : `/* ${sel} */`;
        el.setRangeText(next, el.selectionStart, el.selectionEnd, 'select');
        autoResizeTextarea(el);
      } },
      { label: 'Emmet: Expand Abbreviation', shortcut: 'Tab', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        const before = el.value.slice(0, el.selectionStart);
        const m = before.match(/([a-z][a-z0-9-]*)$/i);
        if (m) {
          const tag = m[1];
          el.setRangeText(`<${tag}></${tag}>`, el.selectionStart - tag.length, el.selectionStart, 'end');
          autoResizeTextarea(el);
        }
      } }
    ],
    selection: [
      { label: 'Select All', shortcut: 'Ctrl+A', action: () => { const el = $('prompt-input'); el?.focus(); el?.select(); } },
      { label: 'Expand Selection', shortcut: 'Shift+Alt+RightArrow', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        const lineStart = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1;
        const lineEndIdx = el.value.indexOf('\n', el.selectionEnd);
        const lineEnd = lineEndIdx === -1 ? el.value.length : lineEndIdx;
        if (el.selectionStart === lineStart && el.selectionEnd === lineEnd) el.select();
        else el.setSelectionRange(lineStart, lineEnd);
      } },
      { label: 'Shrink Selection', shortcut: 'Shift+Alt+LeftArrow', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.selectionStart, el.selectionStart);
      } },
      { sep: true },
      { label: 'Copy Line Up', shortcut: 'Shift+Alt+UpArrow', action: () => duplicatePromptLine('start') },
      { label: 'Copy Line Down', shortcut: 'Shift+Alt+DownArrow', action: () => duplicatePromptLine('end') },
      { label: 'Move Line Up', shortcut: 'Alt+UpArrow', action: () => movePromptLine(-1) },
      { label: 'Move Line Down', shortcut: 'Alt+DownArrow', action: () => movePromptLine(1) },
      { label: 'Duplicate Selection', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        const sel = el.value.slice(el.selectionStart, el.selectionEnd);
        if (sel) el.setRangeText(sel + sel, el.selectionStart, el.selectionEnd, 'end');
        autoResizeTextarea(el);
      } },
      { sep: true },
      { label: 'Add Cursor Above', shortcut: 'Ctrl+Alt+UpArrow', action: () => setStatus('Single-cursor prompt editor active') },
      { label: 'Add Cursor Below', shortcut: 'Ctrl+Alt+DownArrow', action: () => setStatus('Single-cursor prompt editor active') },
      { label: 'Add Cursors to Line Ends', shortcut: 'Shift+Alt+I', action: () => { const el = $('prompt-input'); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); } },
      { label: 'Add Next Occurrence', shortcut: 'Ctrl+D', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        const sel = el.value.slice(el.selectionStart, el.selectionEnd);
        if (!sel) return;
        const next = el.value.indexOf(sel, el.selectionEnd);
        if (next !== -1) el.setSelectionRange(next, next + sel.length);
      } },
      { label: 'Add Previous Occurrence', action: () => {
        const el = $('prompt-input');
        if (!el) return;
        el.focus();
        const sel = el.value.slice(el.selectionStart, el.selectionEnd);
        if (!sel || el.selectionStart === 0) return;
        const prev = el.value.lastIndexOf(sel, el.selectionStart - 1);
        if (prev !== -1) el.setSelectionRange(prev, prev + sel.length);
      } },
      { label: 'Select All Occurrences', action: () => setStatus('Use Replace (Ctrl+H) to batch-edit all occurrences') },
      { sep: true },
      { label: 'Switch to Ctrl+Click for Multi-Cursor', action: () => setStatus('Multi-cursor mode toggled') },
      { label: 'Column Selection Mode', action: () => setStatus('Column selection mode toggled') }
    ],
    view: [
      { label: 'Command Palette...', shortcut: 'Ctrl+Shift+P', action: () => openCommandPalette(true) },
      { label: 'Open View...', action: () => openCommandPalette(true) },
      { sep: true },
      { label: 'Appearance', shortcut: '›', action: () => $('theme-toggle-btn').click() },
      { label: 'Editor Layout', shortcut: '›', action: () => $('right-panel-toggle').click() },
      { sep: true },
      { label: 'Explorer', shortcut: 'Ctrl+Shift+E', action: () => {
        if (state.prefs.sidebarCollapsed) $('sidebar-expand-btn').click();
        switchView('chat');
      } },
      { label: 'Search', shortcut: 'Ctrl+Shift+F', action: () => {
        if (state.prefs.sidebarCollapsed) $('sidebar-expand-btn').click();
        $('sidebar-search-input')?.focus();
      } },
      { label: 'Source Control', shortcut: 'Ctrl+Shift+G', action: () => switchView('usage') },
      { label: 'Run', shortcut: 'Ctrl+Shift+D', action: () => switchView('agents') },
      { label: 'Extensions', shortcut: 'Ctrl+Shift+X', action: () => switchView('models') },
      { sep: true },
      { label: 'Problems', shortcut: 'Ctrl+Shift+M', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { label: 'Output', shortcut: 'Ctrl+Shift+U', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { label: 'Debug Console', shortcut: 'Ctrl+Shift+Y', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { label: 'Terminal', shortcut: 'Ctrl+`', action: () => $('bottom-panel-toggle').click() },
      { sep: true },
      { label: 'Word Wrap', shortcut: 'Alt+Z', action: () => {
        const out = $('bottom-console-output');
        if (out) out.style.whiteSpace = out.style.whiteSpace === 'pre' ? 'pre-wrap' : 'pre';
        setStatus('Toggled Word Wrap');
      } }
    ],
    go: [
      { label: 'Back', shortcut: 'Alt+LeftArrow', action: () => {
        const views = ['chat', 'agents', 'models', 'usage'];
        const prev = views[(views.indexOf(state.prefs.activeView) - 1 + views.length) % views.length];
        switchView(prev);
      } },
      { label: 'Forward', shortcut: 'Alt+RightArrow', action: () => {
        const views = ['chat', 'agents', 'models', 'usage'];
        const next = views[(views.indexOf(state.prefs.activeView) + 1) % views.length];
        switchView(next);
      } },
      { label: 'Last Edit Location', shortcut: 'Ctrl+K Ctrl+Q', action: () => { switchView('chat'); $('prompt-input')?.focus(); } },
      { sep: true },
      { label: 'Switch Editor', shortcut: '›', action: () => openCommandPalette(true) },
      { label: 'Switch Group', shortcut: '›', action: () => $('right-panel-toggle').click() },
      { sep: true },
      { label: 'Go to File...', shortcut: 'Ctrl+P', action: () => openCommandPalette(true) },
      { label: 'Go to Symbol in Workspace...', shortcut: 'Ctrl+T', action: () => openModelPicker(true) },
      { sep: true },
      { label: 'Go to Symbol in Editor...', shortcut: 'Ctrl+Shift+O', action: () => openCommandPalette(true) },
      { label: 'Go to Definition', shortcut: 'F12', action: () => openModelPicker(true) },
      { label: 'Go to Declaration', action: () => switchView('models') },
      { label: 'Go to Type Definition', action: () => switchView('models') },
      { label: 'Go to Implementations', shortcut: 'Ctrl+F12', action: () => switchView('agents') },
      { label: 'Go to References', shortcut: 'Shift+F12', action: () => switchView('usage') },
      { sep: true },
      { label: 'Go to Line/Column...', shortcut: 'Ctrl+G', action: () => {
        const idx = window.prompt(`Jump to message # (1–${Math.max(1, state.messages.length)}):`, '1');
        const rows = $('messages-list')?.children;
        if (idx && rows?.length) {
          const target = rows[Math.max(0, Math.min(rows.length - 1, Number(idx) - 1))];
          target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } },
      { label: 'Go to Bracket', shortcut: 'Ctrl+Shift+\\', action: () => $('prompt-input')?.focus() },
      { sep: true },
      { label: 'Next Problem', shortcut: 'F8', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { label: 'Previous Problem', shortcut: 'Shift+F8', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { sep: true },
      { label: 'Next Change', shortcut: 'Alt+F3', action: () => $('chat-scroll') && ($('chat-scroll').scrollTop = $('chat-scroll').scrollHeight) },
      { label: 'Previous Change', shortcut: 'Shift+Alt+F3', action: () => $('chat-scroll') && ($('chat-scroll').scrollTop = 0) }
    ],
    run: [
      { label: 'Start Debugging', shortcut: 'F5', action: () => { switchView('agents'); if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { label: 'Run Without Debugging', shortcut: 'Ctrl+F5', action: () => { switchView('agents'); $('agent-run-btn')?.click(); } },
      { label: 'Stop Debugging', shortcut: 'Shift+F5', action: () => state.controller?.abort() },
      { label: 'Restart Debugging', shortcut: 'Ctrl+Shift+F5', action: () => { state.controller?.abort(); switchView('agents'); } },
      { sep: true },
      { label: 'Open Configurations', action: () => openSettings(true, 'gateways') },
      { label: 'Add Configuration...', action: () => openSettings(true, 'gateways') },
      { sep: true },
      { label: 'Step Over', shortcut: 'F10', action: () => setStatus('Step Over') },
      { label: 'Step Into', shortcut: 'F11', action: () => setStatus('Step Into') },
      { label: 'Step Out', shortcut: 'Shift+F11', action: () => setStatus('Step Out') },
      { label: 'Continue', shortcut: 'F5', action: () => switchView('agents') },
      { sep: true },
      { label: 'Toggle Breakpoint', shortcut: 'F9', action: () => setStatus('Toggled Breakpoint') },
      { label: 'New Breakpoint', shortcut: '›', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { sep: true },
      { label: 'Enable All Breakpoints', action: () => setStatus('All breakpoints enabled') },
      { label: 'Disable All Breakpoints', action: () => setStatus('All breakpoints disabled') },
      { label: 'Remove All Breakpoints', action: () => setStatus('All breakpoints removed') },
      { sep: true },
      { label: 'Install Additional Debuggers...', action: () => switchView('models') }
    ],
    terminal: [
      { label: 'New Terminal', shortcut: 'Ctrl+Shift+`', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); logConsole('PS C:\\Users\\Anubhav\\OneDrive\\Desktop\\AInOne>'); } },
      { label: 'Split Terminal', shortcut: 'Ctrl+Shift+5', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { label: 'New Terminal Window', shortcut: 'Ctrl+Shift+Alt+`', action: () => window.open(window.location.href, '_blank') },
      { sep: true },
      { label: 'Run Task...', action: () => switchView('agents') },
      { label: 'Run Build Task...', shortcut: 'Ctrl+Shift+B', action: syncModelsCatalog },
      { label: 'Run Active File', action: () => handleChatSend() },
      { label: 'Run Selected Text', action: () => {
        const el = $('prompt-input');
        const sel = el ? el.value.slice(el.selectionStart, el.selectionEnd).trim() : '';
        if (sel) handleChatSend(sel);
      } },
      { sep: true },
      { label: 'Show Running Tasks...', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); } },
      { label: 'Restart Running Task...', action: syncModelsCatalog },
      { label: 'Terminate Task...', action: () => state.controller?.abort() },
      { sep: true },
      { label: 'Configure Tasks...', action: () => openSettings(true, 'gateways') },
      { label: 'Configure Default Build Task...', action: () => openSettings(true, 'general') }
    ],
    help: [
      { label: 'Welcome', action: () => $('new-chat-btn').click() },
      { label: 'Show All Commands', shortcut: 'Ctrl+Shift+P', action: () => openCommandPalette(true) },
      { label: 'Editor Playground', action: () => switchView('agents') },
      { label: 'Open Walkthrough...', action: () => $('new-chat-btn').click() },
      { label: 'Provide Feedback', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); logConsole('Feedback: Open an issue or send notes via AInOne.'); } },
      { label: 'Download Diagnostics', action: () => {
        const diag = { gateway: state.gateway, routingMode: state.routingMode, models: state.models.length, logs: state.consoleLogs };
        downloadTextFile('ainone-diagnostics.json', JSON.stringify(diag, null, 2), 'application/json');
      } },
      { sep: true },
      { label: 'View License', action: () => { if (!state.bottomPanelOpen) $('bottom-panel-toggle').click(); logConsole('AInOne IDE · MIT License'); } },
      { sep: true },
      { label: 'Toggle Developer Tools', action: () => $('bottom-panel-toggle').click() },
      { label: 'Open Process Explorer', action: () => switchView('usage') },
      { sep: true },
      { label: 'Check for Updates...', action: syncModelsCatalog },
      { sep: true },
      { label: 'About', action: () => {
        if (!state.bottomPanelOpen) $('bottom-panel-toggle').click();
        logConsole(`AInOne IDE v0.1.0 · Gateway: ${state.gateway} · Routing: ${state.routingMode}`);
      } }
    ]
  };
  return menus[key] || [];
}

function closeMenuBar() {
  activeMenuKey = null;
  $('menubar-dropdown')?.classList.add('hidden');
  document.querySelectorAll('#titlebar-menu .menu-item').forEach(b => b.classList.remove('active'));
}

function openMenuBar(key, anchorEl) {
  const items = getMenubarItems(key);
  const dd = $('menubar-dropdown');
  if (!items.length || !dd || !anchorEl) return;
  activeMenuKey = key;
  document.querySelectorAll('#titlebar-menu .menu-item').forEach(b => {
    b.classList.toggle('active', b.dataset.menu === key);
  });
  dd.innerHTML = items.map((item, idx) => {
    if (item.sep) return '<div class="menubar-sep"></div>';
    return `
      <button type="button" class="menubar-item" data-menu-idx="${idx}">
        <span class="menubar-item-left">
          <span class="menubar-check">${item.checked ? '✓' : ''}</span>
          <span>${escapeHtml(item.label)}</span>
        </span>
        ${item.shortcut ? `<span class="menubar-shortcut">${escapeHtml(item.shortcut)}</span>` : ''}
      </button>
    `;
  }).join('');
  const rect = anchorEl.getBoundingClientRect();
  dd.style.top = `${rect.bottom + 2}px`;
  dd.style.left = `${Math.min(window.innerWidth - 270, rect.left)}px`;
  dd.classList.remove('hidden');
}

$('titlebar-menu').onclick = e => {
  const btn = e.target.closest('[data-menu]');
  if (!btn) return;
  const key = btn.dataset.menu;
  if (activeMenuKey === key) closeMenuBar();
  else openMenuBar(key, btn);
};

$('titlebar-menu').addEventListener('mouseover', e => {
  if (!activeMenuKey) return;
  const btn = e.target.closest('[data-menu]');
  if (btn && btn.dataset.menu !== activeMenuKey) {
    openMenuBar(btn.dataset.menu, btn);
  }
});

$('menubar-dropdown').onclick = async e => {
  const btn = e.target.closest('[data-menu-idx]');
  if (!btn || !activeMenuKey) return;
  const item = getMenubarItems(activeMenuKey)[Number(btn.dataset.menuIdx)];
  closeMenuBar();
  if (item?.action) await item.action();
};


document.querySelectorAll('[data-nav]').forEach(btn => {
  btn.onclick = () => switchView(btn.dataset.nav);
});

$('open-settings-btn').onclick = () => openSettings(true);
$('user-profile-btn').onclick = () => openAuthModal(true);
$('topbar-auth-btn').onclick = () => openAuthModal(true);
$('model-picker-trigger').onclick = () => openModelPicker(true);
$('command-palette-trigger').onclick = () => openCommandPalette(true);
$('composer-model-btn').onclick = () => openModelPicker(true);
$('sync-models-btn').onclick = syncModelsCatalog;
$('error-dismiss-btn').onclick = () => showError('');

$('bottom-panel-toggle').onclick = () => {
  state.bottomPanelOpen = !state.bottomPanelOpen;
  $('bottom-panel').classList.toggle('hidden', !state.bottomPanelOpen);
  $('bottom-panel-toggle').classList.toggle('active', state.bottomPanelOpen);
};
$('close-bottom-panel-btn').onclick = () => {
  state.bottomPanelOpen = false;
  $('bottom-panel').classList.add('hidden');
  $('bottom-panel-toggle').classList.remove('active');
};
$('clear-console-btn').onclick = () => {
  state.consoleLogs = [];
  $('bottom-console-output').textContent = '';
};

$('quick-actions-grid').onclick = e => {
  const card = e.target.closest('[data-quick-idx]');
  if (!card) return;
  const item = QUICK_ACTIONS[Number(card.dataset.quickIdx)];
  if (!item) return;
  if (item.nav) {
    switchView(item.nav);
    return;
  }
  if (item.agent) {
    state.activeAgentId = item.agent;
    syncTopbar();
  }
  const input = $('prompt-input');
  input.value = item.prompt || '';
  autoResizeTextarea(input);
  input.focus();
};

$('composer-agent-select').onchange = e => {
  state.activeAgentId = e.target.value;
  if (state.prefs.rightPanelOpen) renderRightPanel($('right-panel-content'), state);
};

$('composer-routing-select').onchange = e => {
  const val = e.target.value;
  if (val === 'manual') {
    state.routingMode = 'manual';
  } else {
    state.routingMode = 'automatic';
    state.routingProfile = val.split(':')[1] || 'balanced';
  }
  persistGatewayPreferences();
  renderActiveView();
};

$('prompt-input').addEventListener('input', e => autoResizeTextarea(e.target));
$('prompt-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleChatSend();
  }
});
$('composer-form').onsubmit = e => {
  e.preventDefault();
  handleChatSend();
};
$('stop-btn').onclick = () => state.controller?.abort();

$('attach-btn').onclick = () => $('file-attach-input').click();
$('file-attach-input').onchange = e => {
  if (e.target.files?.length) handleFilesAdded(e.target.files);
  e.target.value = '';
};

const composerBox = $('composer-form');
composerBox.addEventListener('dragover', e => {
  e.preventDefault();
  composerBox.classList.add('drag-over');
});
composerBox.addEventListener('dragleave', () => composerBox.classList.remove('drag-over'));
composerBox.addEventListener('drop', e => {
  e.preventDefault();
  composerBox.classList.remove('drag-over');
  if (e.dataTransfer?.files?.length) handleFilesAdded(e.dataTransfer.files);
});

$('attachment-strip').onclick = e => {
  const btn = e.target.closest('[data-remove-att]');
  if (!btn) return;
  state.attachments = state.attachments.filter(a => a.id !== btn.dataset.removeAtt);
  renderAttachments();
  if (state.prefs.rightPanelOpen) renderRightPanel($('right-panel-content'), state);
};

$('messages-list').onclick = async e => {
  const copyCodeBtn = e.target.closest('[data-copy-code]');
  if (copyCodeBtn) {
    await navigator.clipboard.writeText(decodeURIComponent(copyCodeBtn.dataset.copyCode));
    copyCodeBtn.textContent = 'Copied';
    setTimeout(() => { copyCodeBtn.textContent = 'Copy'; }, 1200);
    return;
  }
  const actionBtn = e.target.closest('[data-action]');
  if (!actionBtn) return;
  if (actionBtn.dataset.action === 'copy-msg') {
    const row = actionBtn.closest('.msg-row');
    const idx = [...$('messages-list').children].indexOf(row);
    const msg = state.messages[idx];
    if (msg?.content) {
      await navigator.clipboard.writeText(msg.content);
      actionBtn.textContent = 'Copied';
      setTimeout(() => { actionBtn.textContent = 'Copy'; }, 1200);
    }
  } else if (actionBtn.dataset.action === 'regenerate-msg') {
    const lastUser = [...state.messages].reverse().find(m => m.role === 'user');
    if (lastUser?.content) await handleChatSend(lastUser.content);
  }
};

$('right-panel-content').onclick = async e => {
  if (e.target.id === 'ctx-save-system-btn' && state.conversationId) {
    const sys = $('ctx-system-input').value;
    await api(`/api/conversations/${state.conversationId}`, {
      method: 'PATCH',
      body: JSON.stringify({ systemInstruction: sys })
    });
    await loadConversations();
    setStatus('System prompt saved');
  }
};

// Model Picker Modal Events
$('model-picker-modal').onclick = async e => {
  if (e.target.id === 'model-picker-modal' || e.target.closest('#close-model-picker')) {
    openModelPicker(false);
    return;
  }
  if (e.target.id === 'picker-auto-btn') {
    state.routingMode = 'automatic';
    openModelPicker(false);
    persistGatewayPreferences();
    renderActiveView();
    return;
  }
  const favBtn = e.target.closest('[data-fav-model]');
  if (favBtn) {
    toggleFavoriteModel(state, favBtn.dataset.favModel);
    renderModelPickerModal($('model-picker-modal'), state);
    return;
  }
  const pickBtn = e.target.closest('[data-pick-model]');
  if (pickBtn) {
    state.selectedModelKey = pickBtn.dataset.pickModel;
    state.routingMode = 'manual';
    openModelPicker(false);
    persistGatewayPreferences();
    renderActiveView();
  }
};

$('model-picker-modal').addEventListener('input', e => {
  if (e.target.id === 'picker-search-input') {
    state.modelSearch = e.target.value;
    renderModelPickerModal($('model-picker-modal'), state);
  }
});

$('model-picker-modal').addEventListener('change', async e => {
  if (e.target.id === 'picker-avail-only') {
    state.onlyAvailable = e.target.checked;
    renderModelPickerModal($('model-picker-modal'), state);
  } else if (e.target.id === 'picker-gateway-select') {
    state.gateway = e.target.value;
    await loadModels();
    await loadPreferences();
    renderModelPickerModal($('model-picker-modal'), state);
    renderActiveView();
  }
});

// Model Library View Events
$('models-scroll').onclick = async e => {
  if (e.target.id === 'lib-sync-btn') return syncModelsCatalog();
  const fav = e.target.closest('[data-fav-model]');
  if (fav) {
    toggleFavoriteModel(state, fav.dataset.favModel);
    renderModelsLibraryView($('models-scroll'), state);
    return;
  }
  const useBtn = e.target.closest('[data-use-model]');
  if (useBtn) {
    state.selectedModelKey = useBtn.dataset.useModel;
    state.routingMode = 'manual';
    persistGatewayPreferences();
    switchView('chat');
  }
};

$('models-scroll').addEventListener('input', e => {
  if (e.target.id === 'lib-search-input') {
    state.modelSearch = e.target.value;
    renderModelsLibraryView($('models-scroll'), state);
  }
});

// Agents View Events
$('agents-scroll').onclick = e => {
  const card = e.target.closest('[data-select-agent]');
  if (card) {
    state.agentRun.agentId = card.dataset.selectAgent;
    renderAgentsView($('agents-scroll'), state);
    return;
  }
  if (e.target.id === 'agent-run-btn') runAgentTask();
  if (e.target.id === 'agent-stop-btn') state.controller?.abort();
};

// Usage View Events
$('usage-scroll').onclick = async e => {
  if (e.target.id === 'usage-refresh-btn') {
    await loadUsageDashboard().catch(err => showError(err.message));
  } else if (e.target.id === 'usage-probe-btn') {
    await api(`/api/gateways/${encodeURIComponent(state.gateway)}/health`).catch(() => {});
    await loadUsageDashboard().catch(err => showError(err.message));
  }
};

// Settings Modal Events
$('settings-modal').onclick = async e => {
  if (e.target.id === 'settings-modal' || e.target.closest('#close-settings-btn')) {
    openSettings(false);
    return;
  }
  const secBtn = e.target.closest('[data-settings-sec]');
  if (secBtn) {
    state.settingsSection = secBtn.dataset.settingsSec;
    renderSettingsModal($('settings-modal'), state);
    return;
  }
  if (e.target.id === 'set-save-prefs-btn') {
    await persistGatewayPreferences();
    setStatus('Preferences saved');
    openSettings(false);
  } else if (e.target.id === 'set-open-auth-btn') {
    openSettings(false);
    openAuthModal(true);
  }
};

$('settings-modal').addEventListener('change', async e => {
  if (e.target.id === 'set-theme') {
    state.prefs.theme = e.target.value;
    saveUiPrefs(state.prefs);
    applyTheme(e.target.value);
  } else if (e.target.id === 'set-allow-fallback') {
    state.prefs.allowFallback = e.target.checked;
    saveUiPrefs(state.prefs);
  } else if (e.target.id === 'set-default-gw') {
    state.gateway = e.target.value;
    await loadModels();
    renderActiveView();
  } else if (e.target.id === 'set-routing-mode') {
    state.routingMode = e.target.value;
    renderActiveView();
  } else if (e.target.id === 'set-routing-profile') {
    state.routingProfile = e.target.value;
    renderActiveView();
  }
});

function openCommandPalette(open) {
  state.commandPaletteOpen = open;
  const modal = $('command-palette-modal');
  modal.classList.toggle('hidden', !open);
  if (open) {
    state.commandSearch = '';
    renderCommandPalette(modal, state);
    $('cmd-palette-input')?.focus();
  }
}

// Command Palette Events
$('command-palette-modal').onclick = async e => {
  if (e.target.id === 'command-palette-modal') {
    openCommandPalette(false);
    return;
  }
  const btn = e.target.closest('[data-cmd-id]');
  if (!btn) return;
  const id = btn.dataset.cmdId;
  openCommandPalette(false);
  if (id === 'cmd:new-chat') $('new-chat-btn').click();
  else if (id.startsWith('cmd:nav:')) switchView(id.slice(8));
  else if (id === 'cmd:models') openModelPicker(true);
  else if (id === 'cmd:sync') await syncModelsCatalog();
  else if (id === 'cmd:console') $('bottom-panel-toggle').click();
  else if (id === 'cmd:theme') $('theme-toggle-btn').click();
  else if (id === 'cmd:settings') openSettings(true);
  else if (id === 'cmd:auth') openAuthModal(true);
  else if (id.startsWith('conv:')) {
    switchView('chat');
    await selectConversation(id.slice(5));
  }
};

$('command-palette-modal').addEventListener('input', e => {
  if (e.target.id === 'cmd-palette-input') {
    state.commandSearch = e.target.value;
    renderCommandPalette($('command-palette-modal'), state);
    const inp = $('cmd-palette-input');
    inp?.focus();
    inp?.setSelectionRange(state.commandSearch.length, state.commandSearch.length);
  }
});

async function applySessionToken(token) {
  state.token = token;
  sessionStorage.setItem('ainone-token', token);
  await bootstrap();
}

function triggerClerkAuth(mode, msgEl, unavailableMsg) {
  if (window.Clerk) {
    if (mode === 'signUp') window.Clerk.openSignUp();
    else if (mode === 'profile') window.Clerk.openUserProfile();
    else window.Clerk.openSignIn();
  } else if (msgEl) {
    msgEl.textContent = unavailableMsg;
  }
}

// Auth Modal Events
$('auth-modal').onclick = async e => {
  if (e.target.id === 'auth-modal' || e.target.closest('#close-auth-btn')) {
    openAuthModal(false);
    return;
  }
  if (e.target.id === 'clerk-profile-btn') {
    triggerClerkAuth('profile', null, '');
  } else if (e.target.id === 'clerk-signin-btn') {
    triggerClerkAuth('signIn', $('clerk-status-msg'), 'Clerk SDK is not loaded (check network/domain).');
  } else if (e.target.id === 'clerk-signup-btn') {
    triggerClerkAuth('signUp', $('clerk-status-msg'), 'Clerk SDK is not loaded (check network/domain).');
  } else if (e.target.id === 'auth-logout-btn') {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    if (window.Clerk?.signOut) await window.Clerk.signOut().catch(() => {});
    state.token = '';
    state.user = null;
    state.conversations = [];
    state.conversationId = null;
    state.messages = [];
    sessionStorage.removeItem('ainone-token');
    openAuthModal(false);
    renderSidebar();
    syncTopbar();
    showAuthGate(true);
  }
};

// Global Keyboard Shortcuts
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeMenuBar();
    if (state.isStreaming) state.controller?.abort();
    if (state.commandPaletteOpen) openCommandPalette(false);
    if (state.modelPickerOpen) openModelPicker(false);
    if (state.settingsOpen) openSettings(false);
    if (state.authModalOpen) openAuthModal(false);
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    exportActiveConversation(e.shiftKey);
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    $('file-attach-input').click();
  }
  if ((e.ctrlKey || e.metaKey) && ['k', 'p'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    openCommandPalette(!state.commandPaletteOpen);
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
    e.preventDefault();
    $('bottom-panel-toggle').click();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    $('sidebar-expand-btn').click();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    $('new-chat-btn').click();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
    e.preventDefault();
    switchView('chat');
    $('prompt-input')?.focus();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === ',') {
    e.preventDefault();
    openSettings(!state.settingsOpen);
  }
});

// Protected Auth Gate Events & Panel Resizers
$('auth-gate').onclick = e => {
  const errDetail = state.clerk?.error ? ` (${state.clerk.error})` : '';
  const hint = state.clerk?.frontendApi
    ? `Clerk SDK unavailable for ${state.clerk.frontendApi}${errDetail}. Restart the server if you just updated .env.`
    : 'Clerk SDK unavailable (check network/domain).';
  if (e.target.closest('#gate-clerk-signin')) {
    triggerClerkAuth('signIn', $('gate-error-msg'), hint);
  } else if (e.target.closest('#gate-clerk-signup')) {
    triggerClerkAuth('signUp', $('gate-error-msg'), hint);
  }
};

function attachResizer(resizerEl, panelEl, { side = 'left', min = 200, max = 460 } = {}) {
  if (!resizerEl || !panelEl) return;
  resizerEl.addEventListener('mousedown', e => {
    e.preventDefault();
    resizerEl.classList.add('dragging');
    const onMove = ev => {
      const width = side === 'left' ? ev.clientX - 48 : window.innerWidth - ev.clientX;
      const clamped = Math.max(min, Math.min(max, width));
      panelEl.style.width = `${clamped}px`;
    };
    const onUp = () => {
      resizerEl.classList.remove('dragging');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}

attachResizer($('left-resizer'), $('sidebar'), { side: 'left', min: 190, max: 420 });
attachResizer($('right-resizer'), $('right-panel'), { side: 'right', min: 220, max: 460 });

bootstrap();
