const PREF_KEY = 'ainone-ui-prefs-v1';

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : { ...fallback };
  } catch {
    return { ...fallback };
  }
}

export function saveUiPrefs(prefs) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors.
  }
}

export const DEFAULT_UI_PREFS = {
  theme: 'dark', // 'dark' | 'light' | 'system'
  sidebarCollapsed: false,
  rightPanelOpen: true,
  activeView: 'chat', // 'chat' | 'agents' | 'models' | 'usage'
  favorites: [], // array of model_key
  recentModels: [], // array of model_key (max 6)
  projects: [
    { id: 'general', name: 'General Workspace', color: '#0A84FF' }
  ],
  conversationProjects: {}, // { [convId]: projectId }
  activeProjectId: 'all',
  allowFallback: false,
  sendWithEnter: true
};

export function createInitialState() {
  const prefs = readJsonStorage(PREF_KEY, DEFAULT_UI_PREFS);
  return {
    token: sessionStorage.getItem('ainone-token') || '',
    user: null,
    gateways: [],
    models: [],
    conversations: [],
    conversationId: null,
    messages: [],
    usageData: null,
    controller: null,
    isStreaming: false,
    statusText: 'Initializing…',
    errorText: '',

    // Selection & routing (synced with /api/preferences)
    gateway: 'omniroute',
    provider: '',
    modelSearch: '',
    onlyAvailable: false,
    routingMode: 'automatic', // 'automatic' | 'manual'
    routingProfile: 'balanced', // 'balanced' | 'fast' | 'intelligence' | 'reliability' | 'coding'
    selectedModelKey: '',

    // Composer attachments & agent preset
    attachments: [], // { id, name, size, kind: 'text'|'image', content, previewUrl }
    activeAgentId: 'assistant', // 'assistant' | 'coder' | 'reviewer' | 'debugger' | 'architect'
    selectedTools: [], // UI tool hints (sent as prompt context when selected)

    // Agent workspace live run state
    agentRun: {
      status: 'idle', // 'idle' | 'thinking' | 'executing' | 'completed' | 'failed'
      agentId: 'coder',
      task: '',
      steps: [],
      logs: [],
      output: '',
      toolCalls: [],
      startedAt: null,
      endedAt: null,
      error: ''
    },

    // UI preferences
    prefs,
    sidebarSearch: '',
    modelPickerOpen: false,
    commandPaletteOpen: false,
    commandSearch: '',
    bottomPanelOpen: false,
    consoleLogs: [],
    settingsOpen: false,
    settingsSection: 'general',
    authModalOpen: false,
    clerk: { enabled: false, publishableKey: null, frontendApi: null, loaded: false },
    mobileSidebarOpen: false,
    contextMenuConvId: null
  };
}

export function resolveEffectiveTheme(themePref) {
  if (themePref === 'light' || themePref === 'dark') return themePref;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function applyTheme(themePref) {
  const effective = resolveEffectiveTheme(themePref);
  document.documentElement.setAttribute('data-theme', effective);
  return effective;
}

export function recordRecentModel(state, modelKey) {
  if (!modelKey) return;
  const next = [modelKey, ...state.prefs.recentModels.filter(k => k !== modelKey)].slice(0, 6);
  state.prefs.recentModels = next;
  saveUiPrefs(state.prefs);
}

export function toggleFavoriteModel(state, modelKey) {
  if (!modelKey) return;
  const exists = state.prefs.favorites.includes(modelKey);
  state.prefs.favorites = exists
    ? state.prefs.favorites.filter(k => k !== modelKey)
    : [...state.prefs.favorites, modelKey];
  saveUiPrefs(state.prefs);
}
