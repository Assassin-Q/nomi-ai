import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import {
  getCustomAgents,
  saveCustomAgent,
  subscribeCustomAgents,
  type CustomAgent,
} from '../../../services/customAgents';
import {
  getExternalAgentDrivers,
  saveExternalAgentDriver,
  subscribeExternalAgentDrivers,
  type ExternalAgentDriver,
} from '../../../services/extAgents';
import {
  getHookRules,
  saveHookRule,
  subscribeHookRules,
  type HookRule,
} from '../../../services/hooks';
import {
  DEFAULT_WORKBENCH_STATE,
  saveCssSnippet,
  type WorkbenchCssSnippet,
  type WorkbenchState,
} from '../../../services/workbench';

function isSameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

let cssDraftStore: Record<string, WorkbenchCssSnippet> = {};
let agentDraftStore: Record<string, CustomAgent> = {};
let driverDraftStore: Record<string, ExternalAgentDriver> = {};
let hookDraftStore: Record<string, HookRule> = {};
let draftRev = 0;
const draftListeners = new Set<() => void>();

function notifyDrafts(): void {
  draftRev += 1;
  for (const fn of draftListeners) fn();
}

function subscribeDrafts(listener: () => void): () => void {
  draftListeners.add(listener);
  return () => draftListeners.delete(listener);
}

function getDraftRev(): number {
  return draftRev;
}

export function resetStudioDraftsForTest(): void {
  cssDraftStore = {};
  agentDraftStore = {};
  driverDraftStore = {};
  hookDraftStore = {};
  notifyDrafts();
}

export interface StudioDraftsController {
  agents: CustomAgent[];
  drivers: ExternalAgentDriver[];
  hooks: HookRule[];
  getCss: (base: WorkbenchCssSnippet) => WorkbenchCssSnippet;
  isCssDirty: (id: string) => boolean;
  patchCss: (base: WorkbenchCssSnippet, patch: Partial<WorkbenchCssSnippet>) => void;
  saveCss: (snippet: WorkbenchCssSnippet) => Promise<void>;
  discardCss: (id: string) => void;
  getAgent: (base: CustomAgent) => CustomAgent;
  isAgentDirty: (id: string) => boolean;
  patchAgent: (id: string, base: CustomAgent, patch: Partial<CustomAgent>) => void;
  saveAgent: (agent: CustomAgent) => Promise<void>;
  discardAgent: (id: string) => void;
  getDriver: (base: ExternalAgentDriver) => ExternalAgentDriver;
  isDriverDirty: (id: string) => boolean;
  patchDriver: (id: string, base: ExternalAgentDriver, patch: Partial<ExternalAgentDriver>) => void;
  saveDriver: (driver: ExternalAgentDriver) => Promise<void>;
  discardDriver: (id: string) => void;
  getHook: (base: HookRule) => HookRule;
  isHookDirty: (id: string) => boolean;
  patchHook: (id: string, base: HookRule, patch: Partial<HookRule>) => void;
  saveHook: (rule: HookRule) => Promise<void>;
  discardHook: (id: string) => void;
  saveCssDrafts: () => Promise<void>;
  discardCssDrafts: () => void;
  saveAgentAndDriverDrafts: () => Promise<void>;
  discardAgentAndDriverDrafts: () => void;
  saveDirtyHooks: () => Promise<void>;
  discardHookDrafts: () => void;
  dirtyByTab: {
    css: boolean;
    agents: boolean;
    hooks: boolean;
  };
  dirtyCssCount: number;
  dirtyAgentCount: number;
  dirtyHookCount: number;
  totalDirtyCount: number;
  savingAll: boolean;
  saveAllError: string;
  saveAllDrafts: () => Promise<void>;
  discardAllDrafts: () => void;
}

export function useStudioDrafts(
  wb: WorkbenchState = DEFAULT_WORKBENCH_STATE,
): StudioDraftsController {
  const rev = useSyncExternalStore(subscribeDrafts, getDraftRev);
  const agents = useSyncExternalStore(subscribeCustomAgents, getCustomAgents);
  const drivers = useSyncExternalStore(subscribeExternalAgentDrivers, getExternalAgentDrivers);
  const hooks = useSyncExternalStore(subscribeHookRules, getHookRules);

  const [savingAll, setSavingAll] = useState(false);
  const [saveAllError, setSaveAllError] = useState('');

  const dirtyCssList = useMemo(() => {
    void rev;
    return wb.cssSnippets
      .map((base) => ({ base, draft: cssDraftStore[base.id] }))
      .filter(
        (item): item is { base: WorkbenchCssSnippet; draft: WorkbenchCssSnippet } =>
          Boolean(item.draft) && !isSameJson(item.base, item.draft),
      );
  }, [wb.cssSnippets, rev]);

  const dirtyAgentList = useMemo(() => {
    void rev;
    return agents
      .map((base) => ({ base, draft: agentDraftStore[base.id] }))
      .filter(
        (item): item is { base: CustomAgent; draft: CustomAgent } =>
          Boolean(item.draft) && !isSameJson(item.base, item.draft),
      );
  }, [agents, rev]);

  const dirtyDriverList = useMemo(() => {
    void rev;
    return drivers
      .map((base) => ({ base, draft: driverDraftStore[base.id] }))
      .filter(
        (item): item is { base: ExternalAgentDriver; draft: ExternalAgentDriver } =>
          Boolean(item.draft) && !isSameJson(item.base, item.draft),
      );
  }, [drivers, rev]);

  const dirtyHookList = useMemo(() => {
    void rev;
    return hooks
      .map((base) => ({ base, draft: hookDraftStore[base.id] }))
      .filter(
        (item): item is { base: HookRule; draft: HookRule } =>
          Boolean(item.draft) && !isSameJson(item.base, item.draft),
      );
  }, [hooks, rev]);

  const dirtyCssIds = useMemo(() => new Set(dirtyCssList.map((x) => x.base.id)), [dirtyCssList]);
  const dirtyAgentIds = useMemo(
    () => new Set(dirtyAgentList.map((x) => x.base.id)),
    [dirtyAgentList],
  );
  const dirtyDriverIds = useMemo(
    () => new Set(dirtyDriverList.map((x) => x.base.id)),
    [dirtyDriverList],
  );
  const dirtyHookIds = useMemo(() => new Set(dirtyHookList.map((x) => x.base.id)), [dirtyHookList]);

  const patchCss = useCallback((base: WorkbenchCssSnippet, patch: Partial<WorkbenchCssSnippet>) => {
    const next = { ...(cssDraftStore[base.id] ?? base), ...patch };
    const copy = { ...cssDraftStore };
    if (isSameJson(next, base)) delete copy[base.id];
    else copy[base.id] = next;
    cssDraftStore = copy;
    notifyDrafts();
  }, []);

  const discardCss = useCallback((id: string) => {
    if (!(id in cssDraftStore)) return;
    const copy = { ...cssDraftStore };
    delete copy[id];
    cssDraftStore = copy;
    notifyDrafts();
  }, []);

  const saveCss = useCallback(
    async (snippet: WorkbenchCssSnippet) => {
      await saveCssSnippet(snippet);
      discardCss(snippet.id);
    },
    [discardCss],
  );

  const patchAgent = useCallback((id: string, base: CustomAgent, patch: Partial<CustomAgent>) => {
    const next = { ...(agentDraftStore[id] ?? base), ...patch };
    const copy = { ...agentDraftStore };
    if (isSameJson(next, base)) delete copy[id];
    else copy[id] = next;
    agentDraftStore = copy;
    notifyDrafts();
  }, []);

  const discardAgent = useCallback((id: string) => {
    if (!(id in agentDraftStore)) return;
    const copy = { ...agentDraftStore };
    delete copy[id];
    agentDraftStore = copy;
    notifyDrafts();
  }, []);

  const saveAgent = useCallback(
    async (agent: CustomAgent) => {
      await saveCustomAgent(agent);
      discardAgent(agent.id);
    },
    [discardAgent],
  );

  const patchDriver = useCallback(
    (id: string, base: ExternalAgentDriver, patch: Partial<ExternalAgentDriver>) => {
      const next = { ...(driverDraftStore[id] ?? base), ...patch };
      const copy = { ...driverDraftStore };
      if (isSameJson(next, base)) delete copy[id];
      else copy[id] = next;
      driverDraftStore = copy;
      notifyDrafts();
    },
    [],
  );

  const discardDriver = useCallback((id: string) => {
    if (!(id in driverDraftStore)) return;
    const copy = { ...driverDraftStore };
    delete copy[id];
    driverDraftStore = copy;
    notifyDrafts();
  }, []);

  const saveDriver = useCallback(
    async (driver: ExternalAgentDriver) => {
      await saveExternalAgentDriver(driver);
      discardDriver(driver.id);
    },
    [discardDriver],
  );

  const patchHook = useCallback((id: string, base: HookRule, patch: Partial<HookRule>) => {
    const next = { ...(hookDraftStore[id] ?? base), ...patch };
    const copy = { ...hookDraftStore };
    if (isSameJson(next, base)) delete copy[id];
    else copy[id] = next;
    hookDraftStore = copy;
    notifyDrafts();
  }, []);

  const discardHook = useCallback((id: string) => {
    if (!(id in hookDraftStore)) return;
    const copy = { ...hookDraftStore };
    delete copy[id];
    hookDraftStore = copy;
    notifyDrafts();
  }, []);

  const saveHook = useCallback(
    async (rule: HookRule) => {
      await saveHookRule(rule);
      discardHook(rule.id);
    },
    [discardHook],
  );

  const saveCssDrafts = useCallback(async () => {
    setSavingAll(true);
    setSaveAllError('');
    try {
      for (const item of dirtyCssList) await saveCss(item.draft);
    } catch (err) {
      setSaveAllError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAll(false);
    }
  }, [dirtyCssList, saveCss]);

  const discardCssDrafts = useCallback(() => {
    setSaveAllError('');
    cssDraftStore = {};
    notifyDrafts();
  }, []);

  const saveAgentAndDriverDrafts = useCallback(async () => {
    setSavingAll(true);
    setSaveAllError('');
    try {
      for (const item of dirtyAgentList) await saveAgent(item.draft);
      for (const item of dirtyDriverList) await saveDriver(item.draft);
    } catch (err) {
      setSaveAllError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAll(false);
    }
  }, [dirtyAgentList, dirtyDriverList, saveAgent, saveDriver]);

  const discardAgentAndDriverDrafts = useCallback(() => {
    setSaveAllError('');
    agentDraftStore = {};
    driverDraftStore = {};
    notifyDrafts();
  }, []);

  const saveDirtyHooks = useCallback(async () => {
    setSavingAll(true);
    setSaveAllError('');
    try {
      for (const item of dirtyHookList) {
        await saveHook(item.draft);
      }
    } catch (err) {
      setSaveAllError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setSavingAll(false);
    }
  }, [dirtyHookList, saveHook]);

  const discardHookDrafts = useCallback(() => {
    setSaveAllError('');
    hookDraftStore = {};
    notifyDrafts();
  }, []);

  const saveAllDrafts = useCallback(async () => {
    setSavingAll(true);
    setSaveAllError('');
    try {
      for (const item of dirtyCssList) await saveCss(item.draft);
      for (const item of dirtyAgentList) await saveAgent(item.draft);
      for (const item of dirtyDriverList) await saveDriver(item.draft);
      for (const item of dirtyHookList) await saveHook(item.draft);
    } catch (err) {
      setSaveAllError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAll(false);
    }
  }, [
    dirtyCssList,
    dirtyAgentList,
    dirtyDriverList,
    dirtyHookList,
    saveCss,
    saveAgent,
    saveDriver,
    saveHook,
  ]);

  const discardAllDrafts = useCallback(() => {
    setSaveAllError('');
    cssDraftStore = {};
    agentDraftStore = {};
    driverDraftStore = {};
    hookDraftStore = {};
    notifyDrafts();
  }, []);

  const dirtyCssCount = dirtyCssList.length;
  const dirtyAgentCount = dirtyAgentList.length + dirtyDriverList.length;
  const dirtyHookCount = dirtyHookList.length;
  const totalDirtyCount = dirtyCssCount + dirtyAgentCount + dirtyHookCount;

  return {
    agents,
    drivers,
    hooks,
    getCss: (base) => {
      void rev;
      return cssDraftStore[base.id] ?? base;
    },
    isCssDirty: (id) => dirtyCssIds.has(id),
    patchCss,
    saveCss,
    discardCss,
    getAgent: (base) => {
      void rev;
      return agentDraftStore[base.id] ?? base;
    },
    isAgentDirty: (id) => dirtyAgentIds.has(id),
    patchAgent,
    saveAgent,
    discardAgent,
    getDriver: (base) => {
      void rev;
      return driverDraftStore[base.id] ?? base;
    },
    isDriverDirty: (id) => dirtyDriverIds.has(id),
    patchDriver,
    saveDriver,
    discardDriver,
    getHook: (base) => {
      void rev;
      return hookDraftStore[base.id] ?? base;
    },
    isHookDirty: (id) => dirtyHookIds.has(id),
    patchHook,
    saveHook,
    discardHook,
    saveCssDrafts,
    discardCssDrafts,
    saveAgentAndDriverDrafts,
    discardAgentAndDriverDrafts,
    saveDirtyHooks,
    discardHookDrafts,
    dirtyByTab: {
      css: dirtyCssCount > 0,
      agents: dirtyAgentCount > 0,
      hooks: dirtyHookCount > 0,
    },
    dirtyCssCount,
    dirtyAgentCount,
    dirtyHookCount,
    totalDirtyCount,
    savingAll,
    saveAllError,
    saveAllDrafts,
    discardAllDrafts,
  };
}
