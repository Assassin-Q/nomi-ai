import { createLogger } from '@nomi-ai/ui';

import { api, hasTransport, type AppClient } from './api';
import { onHostTransportReconnect } from './hostReconnect';

const log = createLogger('workbench');

export type WorkbenchState = Awaited<ReturnType<AppClient['workbench']['get']>>;
export type WorkbenchCssSnippet = WorkbenchState['cssSnippets'][number];
export type WorkbenchCssScope = WorkbenchCssSnippet['scope'];
export type WorkbenchBackgroundState = WorkbenchState['background'];
export type WorkbenchBackgroundLayer = WorkbenchBackgroundState['layers'][number];
export type WorkbenchBackgroundKind = WorkbenchBackgroundLayer['kind'];
export type WorkbenchShaderPreset = NonNullable<WorkbenchBackgroundLayer['shaderPreset']>;
export type WorkbenchScopedBackground = WorkbenchBackgroundState['scoped'][number];
export type WorkbenchLayoutState = WorkbenchState['layout'];
export type WorkbenchLayoutPreset = WorkbenchLayoutState['presets'][number];
export type WorkbenchMessageStyle = WorkbenchLayoutPreset['messageStyle'];
export type WorkbenchDensity = WorkbenchLayoutPreset['density'];
export type WorkbenchMediaAsset = NonNullable<
  Awaited<ReturnType<AppClient['workbench']['pickMedia']>>
>;

export const BUILTIN_WORKBENCH_PRESET_MAP: Readonly<Record<string, WorkbenchLayoutPreset>> = {
  default: {
    id: 'default',
    name: 'Standard Workbench',
    messageStyle: 'default',
    density: 'comfortable',
    glassBlur: 0,
    surfaceOpacity: 1,
    radiusScale: 1,
    hideTitlebar: false,
    hideSidebar: false,
    hideRail: false,
    hideSideWorkspace: false,
    sidebarPosition: 'left',
    composerPosition: 'bottom',
    maxContentWidth: 0,
  },
  focus: {
    id: 'focus',
    name: 'Focus Writing',
    messageStyle: 'document',
    density: 'spacious',
    glassBlur: 8,
    surfaceOpacity: 0.92,
    radiusScale: 1.2,
    hideTitlebar: false,
    hideSidebar: true,
    hideRail: false,
    hideSideWorkspace: true,
    sidebarPosition: 'left',
    composerPosition: 'floating',
    maxContentWidth: 860,
  },
  'command-deck': {
    id: 'command-deck',
    name: 'Command Deck',
    messageStyle: 'card',
    density: 'compact',
    glassBlur: 14,
    surfaceOpacity: 0.82,
    radiusScale: 0.85,
    hideTitlebar: false,
    hideSidebar: false,
    hideRail: false,
    hideSideWorkspace: false,
    sidebarPosition: 'left',
    composerPosition: 'bottom',
    maxContentWidth: 0,
  },
};

export const DEFAULT_WORKBENCH_PRESETS: WorkbenchLayoutPreset[] = [
  BUILTIN_WORKBENCH_PRESET_MAP.default!,
];

export function isBuiltinWorkbenchPreset(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(BUILTIN_WORKBENCH_PRESET_MAP, id);
}

export function isBuiltinPresetModified(preset: WorkbenchLayoutPreset): boolean {
  const base = BUILTIN_WORKBENCH_PRESET_MAP[preset.id];
  if (!base) return false;
  return (
    preset.messageStyle !== base.messageStyle ||
    preset.density !== base.density ||
    Math.abs(preset.glassBlur - base.glassBlur) > 0.001 ||
    Math.abs(preset.surfaceOpacity - base.surfaceOpacity) > 0.001 ||
    Math.abs(preset.radiusScale - base.radiusScale) > 0.001 ||
    (preset.fontFamily ?? '').trim() !== (base.fontFamily ?? '').trim() ||
    (preset.monoFontFamily ?? '').trim() !== (base.monoFontFamily ?? '').trim() ||
    preset.hideTitlebar !== base.hideTitlebar ||
    preset.hideSidebar !== base.hideSidebar ||
    preset.hideRail !== base.hideRail ||
    preset.hideSideWorkspace !== base.hideSideWorkspace ||
    preset.sidebarPosition !== base.sidebarPosition ||
    preset.composerPosition !== base.composerPosition ||
    preset.maxContentWidth !== base.maxContentWidth
  );
}

export function resetSinglePresetValues(preset: WorkbenchLayoutPreset): WorkbenchLayoutPreset {
  const builtin = BUILTIN_WORKBENCH_PRESET_MAP[preset.id];
  if (builtin) return { ...builtin };
  return {
    ...BUILTIN_WORKBENCH_PRESET_MAP.default!,
    id: preset.id,
    name: preset.name,
  };
}

export const DEFAULT_WORKBENCH_STATE: WorkbenchState = {
  safeMode: false,
  cssSnippets: [],
  background: {
    enabled: false,
    layers: [],
    scoped: [],
  },
  layout: {
    activePresetId: 'default',
    presets: DEFAULT_WORKBENCH_PRESETS,
  },
};

const LAYOUT_CACHE_KEY = 'cd.workbench.layout';
let state: WorkbenchState = { ...DEFAULT_WORKBENCH_STATE };
let loadSeq = 0;
let layoutSaveTimer: ReturnType<typeof setTimeout> | null = null;
let bgSaveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

export function cancelPendingWorkbenchSaves(): void {
  if (layoutSaveTimer !== null) {
    clearTimeout(layoutSaveTimer);
    layoutSaveTimer = null;
  }
  if (bgSaveTimer !== null) {
    clearTimeout(bgSaveTimer);
    bgSaveTimer = null;
  }
}

function isValidLayoutCache(v: unknown): v is WorkbenchLayoutState {
  if (!v || typeof v !== 'object') return false;
  const candidate = v as Partial<WorkbenchLayoutState>;
  if (typeof candidate.activePresetId !== 'string' || !Array.isArray(candidate.presets)) {
    return false;
  }
  return candidate.presets.every(
    (p) =>
      p &&
      typeof p === 'object' &&
      typeof p.id === 'string' &&
      typeof p.name === 'string' &&
      typeof p.messageStyle === 'string',
  );
}

function cacheLayoutOnly(layout: WorkbenchLayoutState): void {
  try {
    localStorage.setItem(LAYOUT_CACHE_KEY, JSON.stringify(layout));
  } catch {
    /* ignore */
  }
}

function readCachedLayout(): WorkbenchLayoutState | null {
  try {
    const raw = localStorage.getItem(LAYOUT_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidLayoutCache(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function emit(next: WorkbenchState): void {
  state = next;
  cacheLayoutOnly(next.layout);
  for (const fn of listeners) fn();
}

export function getWorkbenchState(): WorkbenchState {
  return state;
}

export function subscribeWorkbench(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function activeWorkbenchPreset(s: WorkbenchState = state): WorkbenchLayoutPreset {
  return (
    s.layout.presets.find((p) => p.id === s.layout.activePresetId) ??
    s.layout.presets[0] ??
    DEFAULT_WORKBENCH_PRESETS[0]!
  );
}

export async function refreshWorkbench(): Promise<WorkbenchState> {
  if (!hasTransport()) return state;
  const seq = ++loadSeq;
  const next = await api.workbench.get();
  if (seq === loadSeq) {
    emit(next);
  }
  return state;
}

export function initWorkbench(): () => void {
  const cachedLayout = readCachedLayout();
  if (cachedLayout) {
    state = { ...DEFAULT_WORKBENCH_STATE, layout: cachedLayout };
  }
  if (!hasTransport()) return () => undefined;
  void refreshWorkbench().catch((err) => log.debug('workbench.get unavailable', err));
  const offChanged = api.on('workbench.changed', (next) => {
    loadSeq += 1;
    emit(next);
  });
  const offReconnect = onHostTransportReconnect(() => {
    void refreshWorkbench().catch((err) => log.debug('workbench reconnect refresh failed', err));
  });
  return () => {
    offChanged();
    offReconnect();
  };
}

export async function setWorkbenchSafeMode(enabled: boolean): Promise<WorkbenchState> {
  cancelPendingWorkbenchSaves();
  if (!hasTransport()) {
    const next = { ...state, safeMode: enabled };
    emit(next);
    return next;
  }
  const next = await api.workbench.setSafeMode({ enabled });
  loadSeq += 1;
  emit(next);
  return next;
}

export async function saveCssSnippet(snippet: WorkbenchCssSnippet): Promise<WorkbenchState> {
  if (!hasTransport()) {
    const id = snippet.id || Math.random().toString(36).slice(2, 10);
    const nextSnip = { ...snippet, id };
    const exists = state.cssSnippets.some((s) => s.id === id);
    const next: WorkbenchState = {
      ...state,
      cssSnippets: exists
        ? state.cssSnippets.map((s) => (s.id === id ? nextSnip : s))
        : [...state.cssSnippets, nextSnip],
    };
    emit(next);
    return next;
  }
  const next = await api.workbench.saveCssSnippet(snippet);
  loadSeq += 1;
  emit(next);
  return next;
}

export async function deleteCssSnippet(id: string): Promise<WorkbenchState> {
  if (!hasTransport()) {
    const next: WorkbenchState = {
      ...state,
      cssSnippets: state.cssSnippets.filter((s) => s.id !== id),
    };
    emit(next);
    return next;
  }
  const next = await api.workbench.deleteCssSnippet({ id });
  loadSeq += 1;
  emit(next);
  return next;
}

export async function setWorkbenchBackground(
  background: WorkbenchBackgroundState,
): Promise<WorkbenchState> {
  if (bgSaveTimer !== null) {
    clearTimeout(bgSaveTimer);
    bgSaveTimer = null;
  }
  if (!hasTransport()) {
    const next: WorkbenchState = { ...state, background };
    emit(next);
    return next;
  }
  const next = await api.workbench.setBackground(background);
  loadSeq += 1;
  emit(next);
  return next;
}

export function setWorkbenchBackgroundDebounced(
  background: WorkbenchBackgroundState,
  delayMs = 180,
): void {
  if (bgSaveTimer !== null) {
    clearTimeout(bgSaveTimer);
    bgSaveTimer = null;
  }
  loadSeq += 1;
  const seq = loadSeq;
  emit({ ...state, background });
  if (!hasTransport()) return;
  bgSaveTimer = setTimeout(() => {
    bgSaveTimer = null;
    void api.workbench
      .setBackground(background)
      .then((next) => {
        if (seq === loadSeq) emit(next);
      })
      .catch((err) => log.debug('workbench.setBackground debounced failed', err));
  }, delayMs);
}

export async function pickWorkbenchMedia(
  kind: 'image' | 'video' | 'font' | 'any' = 'any',
): Promise<WorkbenchMediaAsset | null> {
  if (!hasTransport()) return null;
  return await api.workbench.pickMedia({ kind });
}

export async function setWorkbenchLayout(layout: WorkbenchLayoutState): Promise<WorkbenchState> {
  if (layoutSaveTimer !== null) {
    clearTimeout(layoutSaveTimer);
    layoutSaveTimer = null;
  }
  if (!hasTransport()) {
    const next: WorkbenchState = { ...state, layout };
    emit(next);
    return next;
  }
  const next = await api.workbench.setLayout(layout);
  loadSeq += 1;
  emit(next);
  return next;
}

function applyPresetLocally(preset: WorkbenchLayoutPreset): WorkbenchState {
  const id = preset.id || Math.random().toString(36).slice(2, 10);
  const nextPreset = { ...preset, id };
  const exists = state.layout.presets.some((p) => p.id === id);
  return {
    ...state,
    layout: {
      activePresetId: id,
      presets: exists
        ? state.layout.presets.map((p) => (p.id === id ? nextPreset : p))
        : [...state.layout.presets, nextPreset],
    },
  };
}

export async function saveLayoutPreset(preset: WorkbenchLayoutPreset): Promise<WorkbenchState> {
  if (layoutSaveTimer !== null) {
    clearTimeout(layoutSaveTimer);
    layoutSaveTimer = null;
  }
  if (!hasTransport()) {
    const next = applyPresetLocally(preset);
    emit(next);
    return next;
  }
  const next = await api.workbench.saveLayoutPreset(preset);
  loadSeq += 1;
  emit(next);
  return next;
}

export function saveLayoutPresetDebounced(preset: WorkbenchLayoutPreset, delayMs = 180): void {
  if (layoutSaveTimer !== null) {
    clearTimeout(layoutSaveTimer);
    layoutSaveTimer = null;
  }
  loadSeq += 1;
  const seq = loadSeq;
  emit(applyPresetLocally(preset));
  if (!hasTransport()) return;
  layoutSaveTimer = setTimeout(() => {
    layoutSaveTimer = null;
    void api.workbench
      .saveLayoutPreset(preset)
      .then((next) => {
        if (seq === loadSeq) emit(next);
      })
      .catch((err) => log.debug('workbench.saveLayoutPreset debounced failed', err));
  }, delayMs);
}

export async function deleteLayoutPreset(id: string): Promise<WorkbenchState> {
  if (layoutSaveTimer !== null) {
    clearTimeout(layoutSaveTimer);
    layoutSaveTimer = null;
  }
  if (!hasTransport()) {
    const nextPresets = state.layout.presets.filter((p) => p.id !== id);
    const next: WorkbenchState = {
      ...state,
      layout: {
        activePresetId:
          state.layout.activePresetId === id
            ? (nextPresets[0]?.id ?? 'default')
            : state.layout.activePresetId,
        presets: nextPresets.length ? nextPresets : DEFAULT_WORKBENCH_PRESETS,
      },
    };
    emit(next);
    return next;
  }
  const next = await api.workbench.deleteLayoutPreset({ id });
  loadSeq += 1;
  emit(next);
  return next;
}

export async function resetWorkbench(): Promise<WorkbenchState> {
  cancelPendingWorkbenchSaves();
  if (!hasTransport()) {
    emit({ ...DEFAULT_WORKBENCH_STATE });
    return getWorkbenchState();
  }
  const next = await api.workbench.reset();
  loadSeq += 1;
  emit(next);
  return next;
}
