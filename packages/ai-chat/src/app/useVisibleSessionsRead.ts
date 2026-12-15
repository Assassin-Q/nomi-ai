import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  selectConvoOutcomes,
  selectDoneConvos,
  selectIpcClient,
  selectUnreadConvos,
  useAiChatActions,
  useAiChatSelector,
} from '../contexts/aiChatStore';
import { useHarnessTabs } from '../contexts/HarnessTabsContext';
import { api } from '../services/api';
import { CONVERSATIONS_CHANGED_EVENT, type ConversationStore } from '../services/conversationStore';
import { MAIN_TAB_ID, harnessClient } from '../services/harnessClient';
import { markOpenedRead } from '../services/unreadMarks';
import { parseSessionKey } from '../utils/sessionPanes';

import { resolveTabId, type PaneColumnPlan } from './useSessionPanes';

export interface VisibleSessionsReadOptions {
  /** 主对话区此刻是否真正可见（未切到整页/设置，且未收成极简小胶囊） */
  visible: boolean;
  /** 当前展示的一栏或并排两栏会话 */
  columns: readonly PaneColumnPlan[];
  /** 兜底的当前 Nomi 会话 id（冷启动尚未绑定到面板列时使用） */
  nomiSessionId: string | undefined;
  /** 兜底的当前 CLI 标签 id */
  activeCliTabId: string | undefined;
}

/**
 * 统一维护「用户此刻正看着哪些会话」并消除对应的完成/自动未读点：
 * - 正在看着某会话完成时，AiChatContext 通过这里注册的检查器直接判定为已查看，不进 doneConvos；
 * - 用户在后台跑完、切回该会话或把窗口切回前台时，自动清掉 CLI 标签的 finished/unread 与 Nomi 的自动完成点；
 * - 严格保留用户通过菜单手动「标记为未读」的状态（unreadConvos 与标签 unreadAt）。
 */
export function useVisibleSessionsRead({
  visible,
  columns,
  nomiSessionId,
  activeCliTabId,
}: VisibleSessionsReadOptions): void {
  const { actions } = useAiChatActions();
  const ipcClient = useAiChatSelector(selectIpcClient);
  const doneConvos = useAiChatSelector(selectDoneConvos);
  const convoOutcomes = useAiChatSelector(selectConvoOutcomes);
  const unreadConvos = useAiChatSelector(selectUnreadConvos);
  const tabs = useHarnessTabs();
  const tabList = tabs.state?.tabs;

  const [windowActive, setWindowActive] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden',
  );
  const [storeVersion, setStoreVersion] = useState(0);

  useEffect(() => {
    const syncVis = () => {
      if (typeof document !== 'undefined') setWindowActive(document.visibilityState !== 'hidden');
    };
    const onFocus = () => setWindowActive(true);
    const onBlur = () => setWindowActive(false);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerdown', onFocus, true);
    window.addEventListener('keydown', onFocus, true);
    document.addEventListener('visibilitychange', syncVis);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerdown', onFocus, true);
      window.removeEventListener('keydown', onFocus, true);
      document.removeEventListener('visibilitychange', syncVis);
    };
  }, []);

  useEffect(() => {
    const onChanged = () => setStoreVersion((v) => v + 1);
    window.addEventListener(CONVERSATIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CONVERSATIONS_CHANGED_EVENT, onChanged);
  }, []);

  const { visibleNomiIds, visibleCliTabIds } = useMemo(() => {
    const nomiIds = new Set<string>();
    const cliTabIds = new Set<string>();
    for (const col of columns) {
      if (col.key) {
        const parsed = parseSessionKey(col.key);
        if (parsed?.kind === 'nomi') {
          nomiIds.add(parsed.id);
        } else if (parsed) {
          const tabId = resolveTabId(tabList, col.key);
          if (tabId && tabId !== MAIN_TAB_ID) cliTabIds.add(tabId);
        }
      } else if (col.focus) {
        if (activeCliTabId && activeCliTabId !== MAIN_TAB_ID) cliTabIds.add(activeCliTabId);
        else if (nomiSessionId) nomiIds.add(nomiSessionId);
      }
    }
    return { visibleNomiIds: nomiIds, visibleCliTabIds: cliTabIds };
  }, [columns, tabList, nomiSessionId, activeCliTabId]);

  const visibleRef = useRef(visible);
  const windowActiveRef = useRef(windowActive);
  const visibleNomiRef = useRef(visibleNomiIds);
  useLayoutEffect(() => {
    visibleRef.current = visible;
    windowActiveRef.current = windowActive;
    visibleNomiRef.current = visibleNomiIds;
  });

  useLayoutEffect(() => {
    const reg = actions.registerViewingChecker;
    if (!reg) return;
    reg(
      (convoId) =>
        visibleRef.current && windowActiveRef.current && visibleNomiRef.current.has(convoId),
    );
    return () => reg(null);
  }, [actions]);

  const pendingTabClearRef = useRef(new Set<string>());
  const pendingNomiClearRef = useRef(new Set<string>());
  const prevActiveRef = useRef(false);
  const prevNomiVisibleRef = useRef(new Set<string>());

  useEffect(() => {
    const active = visible && windowActive;
    if (!active) {
      prevActiveRef.current = false;
      return;
    }
    const becameActive = !prevActiveRef.current;
    prevActiveRef.current = true;

    for (const tabId of visibleCliTabIds) {
      const tab = tabList?.find((t) => t.id === tabId);
      if (!tab || tab.unreadAt || (!tab.finished && !(tab.unread > 0))) continue;
      if (pendingTabClearRef.current.has(tabId)) continue;
      pendingTabClearRef.current.add(tabId);
      void harnessClient
        .markTabUnread(tabId, null)
        .catch(() => undefined)
        .finally(() => {
          pendingTabClearRef.current.delete(tabId);
        });
    }

    const store = ipcClient?.conversationStore?.() as ConversationStore | undefined;
    const unreadSet = new Set(unreadConvos ?? []);
    for (const id of visibleNomiIds) {
      if (unreadSet.has(id)) continue;
      const hadAutoDone = Boolean(doneConvos?.includes(id) || convoOutcomes?.[id] === 'done');
      if (hadAutoDone) actions.clearDone?.(id);
      const newlyVisible = becameActive || !prevNomiVisibleRef.current.has(id);
      if ((hadAutoDone || newlyVisible) && store?.get(id)?.unreadAt) {
        if (pendingNomiClearRef.current.has(id)) continue;
        pendingNomiClearRef.current.add(id);
        void markOpenedRead({
          target: { id },
          now: Date.now(),
          channel: {
            store,
            api,
            refreshManaged: (cid) => store.refreshManaged?.(cid),
          },
        })
          .catch(() => undefined)
          .finally(() => {
            pendingNomiClearRef.current.delete(id);
          });
      }
    }
    prevNomiVisibleRef.current = new Set(visibleNomiIds);
  }, [
    visible,
    windowActive,
    visibleCliTabIds,
    visibleNomiIds,
    tabList,
    ipcClient,
    doneConvos,
    convoOutcomes,
    unreadConvos,
    actions,
    storeVersion,
  ]);
}
