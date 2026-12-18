import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AppUpdateStatus, ChatMessage, ChatStreamEvent, CustomSkinInfo, InteractionResult, InteractionSpec, PetAPI, PetStats, Reminder, RuntimeFailureReport, RuntimeReadyReport, Settings, StateActivity, TypingStatus, UserMemoryItem } from './shared/contracts';

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api: PetAPI = {
  updates: {
    status: () => ipcRenderer.invoke('updates:status'),
    check: () => ipcRenderer.invoke('updates:check'),
    configure: input => ipcRenderer.invoke('updates:configure', input),
    apply: () => ipcRenderer.invoke('updates:apply'),
    cancel: () => ipcRenderer.invoke('updates:cancel'),
  },
  news: {
    status: () => ipcRenderer.invoke('news:status'),
    configure: (input) => ipcRenderer.invoke('news:configure', input),
    open: (url) => ipcRenderer.invoke('news:open', url),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get') as Promise<Settings>,
    update: (patch) => ipcRenderer.invoke('settings:update', patch) as Promise<Settings>,
  },
  taskList: {
    status: () => ipcRenderer.invoke('task-list:status'),
    login: (input) => ipcRenderer.invoke('task-list:login', input),
    logout: () => ipcRenderer.invoke('task-list:logout'),
    list: (view) => ipcRenderer.invoke('task-list:list', view),
    create: (input) => ipcRenderer.invoke('task-list:create', input),
    update: (input) => ipcRenderer.invoke('task-list:update', input),
    openWebsite: () => ipcRenderer.invoke('task-list:open-website'),
    companion: () => ipcRenderer.invoke('task-list:companion'),
    configure: (input) => ipcRenderer.invoke('task-list:configure', input),
    focus: (input) => ipcRenderer.invoke('task-list:focus', input),
    briefing: (kind) => ipcRenderer.invoke('task-list:briefing', kind),
    plan: (input) => ipcRenderer.invoke('task-list:plan', input),
    rollover: (date) => ipcRenderer.invoke('task-list:rollover', date),
    select: (input) => ipcRenderer.invoke('task-list:select', input),
  },
  reminders: {
    list: () => ipcRenderer.invoke('reminders:list') as Promise<Reminder[]>,
    feed: () => ipcRenderer.invoke('reminders:feed'),
    save: (input) => ipcRenderer.invoke('reminders:save', input) as Promise<Reminder>,
    remove: (id, source) => ipcRenderer.invoke('reminders:remove', id, source) as Promise<boolean>,
    snooze: (id, minutes) => ipcRenderer.invoke('reminders:snooze', id, minutes) as Promise<Reminder | undefined>,
  },
  chat: {
    send: (text) => ipcRenderer.invoke('chat:send', text) as Promise<string>,
    history: () => ipcRenderer.invoke('chat:history') as Promise<ChatMessage[]>,
    clear: () => ipcRenderer.invoke('chat:clear') as Promise<void>,
    turn: (text, requestId) => ipcRenderer.invoke('chat:turn', text, requestId),
    act: (id) => ipcRenderer.invoke('chat:act', id),
  },
  ai: {
    status: () => ipcRenderer.invoke('ai:status') as Promise<boolean>,
    configuration: () => ipcRenderer.invoke('ai:configuration'),
    configure: (input) => ipcRenderer.invoke('ai:configure', input),
    test: () => ipcRenderer.invoke('ai:test'),
  },
  memory: {
    list: () => ipcRenderer.invoke('memory:list') as Promise<UserMemoryItem[]>,
    add: (text) => ipcRenderer.invoke('memory:add', text) as Promise<UserMemoryItem[]>,
    remove: (id) => ipcRenderer.invoke('memory:remove', id) as Promise<UserMemoryItem[]>,
  },
  skins: {
    status: () => ipcRenderer.invoke('skins:status'),
    assets: () => ipcRenderer.invoke('skins:assets'),
    importImage: () => ipcRenderer.invoke('skins:import-image'),
    importFolder: () => ipcRenderer.invoke('skins:import-folder'),
    clear: () => ipcRenderer.invoke('skins:clear'),
  },
  pomodoro: {
    start: () => ipcRenderer.invoke('pomodoro:start') as Promise<{ phase: string; endsAt: number }>,
    stop: () => ipcRenderer.invoke('pomodoro:stop') as Promise<void>,
    status: () => ipcRenderer.invoke('pomodoro:status') as Promise<{ phase: string; endsAt: number }>,
  },
  interactions: {
    list: () => ipcRenderer.invoke('interactions:list') as Promise<InteractionSpec[]>,
    trigger: (id) => ipcRenderer.invoke('interactions:trigger', id) as Promise<InteractionResult>,
    stats: () => ipcRenderer.invoke('interactions:stats') as Promise<PetStats>,
    quickFocus: () => ipcRenderer.invoke('interactions:quick-focus') as Promise<string>,
  },
  files: {
    getPathForFile: (file) => webUtils.getPathForFile(file),
    put: (paths) => ipcRenderer.invoke('files:put', paths),
    openPocket: () => ipcRenderer.invoke('files:open-pocket') as Promise<void>,
    pocketInfo: () => ipcRenderer.invoke('files:pocket-info'),
    choosePocket: () => ipcRenderer.invoke('files:choose-pocket'),
    resetPocket: () => ipcRenderer.invoke('files:reset-pocket'),
  },
  window: {
    beginDrag: () => ipcRenderer.invoke('window:drag-begin') as Promise<void>,
    updateDrag: () => ipcRenderer.invoke('window:drag-update') as Promise<void>,
    endDrag: () => ipcRenderer.invoke('window:drag-end') as Promise<void>,
    beginResize: () => ipcRenderer.invoke('window:resize-begin') as Promise<void>,
    updateResize: () => ipcRenderer.invoke('window:resize-update') as Promise<void>,
    endResize: () => ipcRenderer.invoke('window:resize-end') as Promise<void>,
    setIgnoreMouse: (ignore) => ipcRenderer.invoke('window:set-ignore-mouse', ignore) as Promise<void>,
    showContextMenu: () => ipcRenderer.invoke('window:show-context-menu') as Promise<void>,
    showReminder: () => ipcRenderer.invoke('window:show-reminder') as Promise<void>,
    showDashboard: () => ipcRenderer.invoke('window:show-dashboard') as Promise<void>,
    showQuickChat: () => ipcRenderer.invoke('window:quick-chat'),
    showFeedback: (text) => ipcRenderer.invoke('window:feedback', text),
    hideReminder: () => ipcRenderer.invoke('window:hide-reminder') as Promise<void>,
    hideDashboard: () => ipcRenderer.invoke('window:hide-dashboard') as Promise<void>,
    hidePet: () => ipcRenderer.invoke('window:hide-pet') as Promise<void>,
  },
  runtime: {
    ready: (report: RuntimeReadyReport) => ipcRenderer.invoke('runtime:ready', report) as Promise<void>,
    fail: (report: RuntimeFailureReport) => ipcRenderer.invoke('runtime:fail', report) as Promise<void>,
  },
  events: {
    onUpdate: listener => subscribe<AppUpdateStatus>('updates:status', listener),
    onUpdateOpen: listener => subscribe<void>('updates:open', listener),
    onNews: (listener) => subscribe<ChatMessage>('news:briefing', listener),
    onStateActivity: (listener) => subscribe<StateActivity>('state:activity', listener),
    onReminder: (listener) => subscribe<Reminder>('reminder:due', listener),
    onReminderCompose: (listener) => subscribe<void>('reminder:compose', listener),
    onRemindersUpdated: (listener) => subscribe<void>('reminders:updated', listener),
    onTaskListUpdated: (listener) => subscribe<void>('task-list:updated', listener),
    onDashboardMode: (listener) => subscribe<'quick' | 'full'>('dashboard:mode', listener),
    onStats: (listener) => subscribe<PetStats>('pet:stats', listener),
    onTypingStatus: (listener) => subscribe<TypingStatus>('typing:status', listener),
    onDisplayName: (listener) => subscribe<string>('display-name', listener),
    onPlaySound: (listener) => subscribe<string>('sound:play', listener),
    onPomodoro: (listener) => subscribe<{ phase: string; endsAt: number }>('pomodoro:status', listener),
    onSettingsUpdated: (listener) => subscribe<Settings>('settings:updated', listener),
    onChatStream: (listener) => subscribe<ChatStreamEvent>('chat:stream', listener),
    onMemoryUpdated: (listener) => subscribe<UserMemoryItem[]>('memory:updated', listener),
    onSkinUpdated: (listener) => subscribe<CustomSkinInfo>('skins:updated', listener),
    onDashboardNav: (listener) => subscribe<string>('dashboard:nav', listener),
  },
};

contextBridge.exposeInMainWorld('petAPI', api);
if (process.env.PET_E2E === '1') {
  contextBridge.exposeInMainWorld('__petE2E', {
    snapshot: () => ipcRenderer.invoke('runtime:e2e-snapshot'),
    quit: () => ipcRenderer.invoke('runtime:e2e-quit'),
  });
}

function currentRole(): 'pet' | 'dashboard' | 'reminder' | undefined {
  const pathname = window.location.pathname;
  if (pathname.includes('/pet_window/')) return 'pet';
  if (pathname.includes('/dashboard_window/')) return 'dashboard';
  if (pathname.includes('/reminder_window/')) return 'reminder';
  return undefined;
}

function reportRendererFailure(message: string): void {
  const role = currentRole();
  if (!role) return;
  void ipcRenderer.invoke('runtime:renderer-failed', { role, message });
}

window.addEventListener('error', (event) => {
  reportRendererFailure(event.error instanceof Error ? event.error.stack || event.error.message : event.message);
});

window.addEventListener('unhandledrejection', (event) => {
  reportRendererFailure(event.reason instanceof Error ? event.reason.stack || event.reason.message : String(event.reason));
});

window.addEventListener('DOMContentLoaded', () => {
  const role = currentRole();
  if (!role) {
    reportRendererFailure(`Cannot resolve renderer role from ${window.location.pathname}`);
    return;
  }
  window.setTimeout(() => {
    void ipcRenderer.invoke('runtime:renderer-ready', { role, bootstrapComplete: true });
  }, 0);
});
