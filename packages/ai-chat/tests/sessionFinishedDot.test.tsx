// @vitest-environment happy-dom
/**
 * 回归测试：处于当前可见会话（单栏激活会话或并排可见面板）中完成一轮后，
 * 切换到其他会话不得残留「已完成」圆点 dot 提示；仅后台完成的会话保留完成点直至切入查看。
 */
import type { ClientAIClient } from '@nomi-ai/ai-sdk-client';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PaneColumnPlan } from '../src/app/useSessionPanes';
import { useVisibleSessionsRead } from '../src/app/useVisibleSessionsRead';
import { Sidebar } from '../src/components/Sidebar';
import { AiChatContextProvider, useAiChat } from '../src/contexts/AiChatContext';
import { HarnessTabsProvider } from '../src/contexts/HarnessTabsContext';
import { SessionPanesProvider } from '../src/contexts/SessionPanesContext';
import { setAgentFilter, setChatMode, setGroupByWorkspace } from '../src/services/chatPrefs';
import {
  prepareConversationStore,
  resetPreparedConversationStore,
} from '../src/services/conversationBoot';
import { createMemoryConversationKernel } from '../src/services/conversationKernel';
import type { HarnessTabMeta } from '../src/services/harnessClient';
import type { SdkIPCClient } from '../src/services/IPCClient';

import { installFakeApi, resetFakeApi } from './helpers/fakeApi';

vi.mock('../src/services/api', async () => (await import('./helpers/fakeApi')).fakeApiModule());

const now = Date.now();

describe('当前可见会话完成不留已完成 dot 提示', () => {
  beforeEach(() => {
    localStorage.clear();
    setChatMode('dev');
    setGroupByWorkspace(false);
  });

  afterEach(() => {
    resetFakeApi();
    resetPreparedConversationStore();
    vi.restoreAllMocks();
    cleanup();
  });

  it('useVisibleSessionsRead：注册检查器使正看着的 Nomi 会话完成不进 doneConvos；并排可见 CLI 标签自动清 finished/unread，手动 unreadAt 保留', async () => {
    const tabMarkUnread = vi.fn(async () => ({}));
    let tabs: HarnessTabMeta[] = [
      {
        id: 't1',
        title: 'codex-1',
        backend: 'codex',
        cwd: '/work/a',
        cliSessionId: 'cli-1',
        status: 'idle',
        unread: 1,
        finished: true,
        createdAt: 1,
        updatedAt: now,
      },
      {
        id: 't2',
        title: 'codex-manual',
        backend: 'codex',
        cwd: '/work/b',
        cliSessionId: 'cli-2',
        status: 'idle',
        unread: 0,
        finished: false,
        unreadAt: now - 500,
        createdAt: 1,
        updatedAt: now,
      },
    ];
    const invoke = vi.fn(async (ch: string, input?: { id?: string; unreadAt?: number | null }) => {
      if (ch === 'harness.tabs') {
        return { tabs, activeTabId: 'main', running: 0, queued: 0 };
      }
      if (ch === 'harness.state') {
        return { backend: 'nomi', cwd: '/work', bins: { codex: '/x' } };
      }
      if (ch === 'harness.recentCwds') return [];
      if (ch === 'harness.tabMarkUnread') {
        tabMarkUnread(input);
        if (input?.id && input.unreadAt === null) {
          tabs = tabs.map((t) =>
            t.id === input.id ? { ...t, finished: false, unread: 0, unreadAt: undefined } : t,
          );
        }
        return {};
      }
      return {};
    });
    installFakeApi(invoke);

    const kernel = createMemoryConversationKernel();
    await prepareConversationStore({ kernel });

    const client = {
      chat: { agentStream: vi.fn(), stream: vi.fn(), sendMessage: vi.fn(), abort: vi.fn() },
      memory: { userProfile: { get: () => undefined, set: vi.fn() } },
      dispose: vi.fn(),
    } as unknown as ClientAIClient;

    let apiRef!: ReturnType<typeof useAiChat>;
    let columns: PaneColumnPlan[] = [
      { paneId: 'pane-a', key: 'nomi:placeholder', focus: true, owned: true, bound: true },
    ];

    const Probe: React.FC<{
      cols: PaneColumnPlan[];
      nomiSessionId?: string;
      visible?: boolean;
    }> = ({ cols, nomiSessionId, visible = true }) => {
      apiRef = useAiChat();
      useVisibleSessionsRead({
        visible,
        columns: cols,
        nomiSessionId,
        activeCliTabId: undefined,
      });
      return null;
    };

    const view = render(
      <AiChatContextProvider client={client}>
        <HarnessTabsProvider>
          <Probe cols={columns} visible />
        </HarnessTabsProvider>
      </AiChatContextProvider>,
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const ipc = apiRef.state.ipcClient as SdkIPCClient;
    const c1 = ipc.conversationStore().create({ name: '会话一' }).id;
    const c2 = ipc.conversationStore().create({ name: '会话二' }).id;
    const nomiId = c1;
    ipc.conversationStore().switchTo(c1);
    await act(async () => {
      await apiRef.actions.loadChatHistory();
    });

    // 左面板显示 nomi:c1（即使当前处于后台标签或分屏可见），右面板并排显示 codex t1 与手动未读 t2
    columns = [
      { paneId: 'pane-a', key: `nomi:${c1}`, focus: true, owned: true, bound: true },
      { paneId: 'pane-b', key: 'cli:codex:cli-1', focus: false, owned: false, bound: true },
    ];
    view.rerender(
      <AiChatContextProvider client={client}>
        <HarnessTabsProvider>
          <Probe cols={columns} nomiSessionId={nomiId} visible />
        </HarnessTabsProvider>
      </AiChatContextProvider>,
    );

    // 1. 当前可见面板里的 Nomi 会话 c1 完成一轮：不进 doneConvos，切到 c2 后仍不留点
    act(() => {
      apiRef.dispatch({ type: 'SET_LOADING', payload: true, convoId: c1 });
      apiRef.dispatch({ type: 'SET_LOADING', payload: false, convoId: c1, outcome: 'done' });
    });
    expect(apiRef.state.doneConvos).toEqual([]);
    expect(ipc.conversationStore().get(c1)?.unreadAt).toBeUndefined();

    // 2. 分屏右面板的 CLI 标签 t1 自动清除 finished/unread，手动 unreadAt 的 t2 不受影响
    await waitFor(() => expect(tabMarkUnread).toHaveBeenCalledWith({ id: 't1', unreadAt: null }));
    expect(tabMarkUnread).not.toHaveBeenCalledWith({ id: 't2', unreadAt: null });

    // 3. 不在屏幕上的后台会话 c2 完成：进 doneConvos，切入查看 c2 后立即清除
    act(() => {
      apiRef.dispatch({ type: 'SET_LOADING', payload: true, convoId: c2 });
      apiRef.dispatch({ type: 'SET_LOADING', payload: false, convoId: c2, outcome: 'done' });
    });
    expect(apiRef.state.doneConvos).toEqual([c2]);

    // 切到 c2：原来的 c1 不亮，且 c2 被打开后完成点也消掉
    ipc.conversationStore().switchTo(c2);
    columns = [{ paneId: 'pane-a', key: `nomi:${c2}`, focus: true, owned: true, bound: true }];
    view.rerender(
      <AiChatContextProvider client={client}>
        <HarnessTabsProvider>
          <Probe cols={columns} nomiSessionId={c2} visible />
        </HarnessTabsProvider>
      </AiChatContextProvider>,
    );
    await waitFor(() => expect(apiRef.state.doneConvos).toEqual([]));
    expect(apiRef.state.doneConvos).not.toContain(c1);
  });

  it('Sidebar：分屏可见中的 CLI / Nomi 会话即时屏蔽自动完成 dot，后台会话与手动未读正常亮起', async () => {
    setAgentFilter('codex');
    const tabs: HarnessTabMeta[] = [
      {
        id: 't1',
        title: 'codex-split-visible',
        backend: 'codex',
        cwd: '/w',
        cliSessionId: 'c-1',
        status: 'idle',
        unread: 0,
        finished: true,
        createdAt: 1,
        updatedAt: now,
      },
      {
        id: 't2',
        title: 'codex-bg-done',
        backend: 'codex',
        cwd: '/w',
        cliSessionId: 'c-2',
        status: 'idle',
        unread: 0,
        finished: true,
        createdAt: 1,
        updatedAt: now - 1000,
      },
      {
        id: 't3',
        title: 'codex-manual-unread',
        backend: 'codex',
        cwd: '/w',
        cliSessionId: 'c-3',
        status: 'idle',
        unread: 0,
        finished: false,
        unreadAt: now - 100,
        createdAt: 1,
        updatedAt: now - 2000,
      },
    ];
    installFakeApi(async (ch) => {
      if (ch === 'harness.tabs') return { tabs, activeTabId: 'main', running: 0, queued: 0 };
      if (ch === 'harness.state') return { backend: 'nomi', cwd: '/w', bins: { codex: '/x' } };
      if (ch === 'harness.recentCwds') return [];
      if (ch === 'history.list') return { items: [], nextOffset: null, hasMore: false };
      return {};
    });

    const kernel = createMemoryConversationKernel();
    await prepareConversationStore({ kernel });
    const fakeClient = {
      chat: { agentStream: vi.fn(), stream: vi.fn(), sendMessage: vi.fn(), abort: vi.fn() },
      memory: { userProfile: { get: () => undefined, set: vi.fn() } },
      dispose: vi.fn(),
    } as unknown as ClientAIClient;

    const view = render(
      <AiChatContextProvider client={fakeClient}>
        <HarnessTabsProvider>
          <SessionPanesProvider
            persist={false}
            initial={{
              panes: [
                { id: 'pane-a', sessionKey: 'nomi:main' },
                { id: 'pane-b', sessionKey: 'tab:t1' },
              ],
              focusedPaneId: 'pane-a',
            }}
          >
            <Sidebar collapsed={false} onToggle={() => undefined} onNewChat={vi.fn()} />
          </SessionPanesProvider>
        </HarnessTabsProvider>
      </AiChatContextProvider>,
    );

    const findRowByTitle = (title: string) =>
      Array.from(view.container.querySelectorAll('[data-testid="history-item"]')).find((el) =>
        el.textContent?.includes(title),
      ) as HTMLElement | undefined;

    await waitFor(() => {
      expect(findRowByTitle('codex-split-visible')).toBeTruthy();
      expect(findRowByTitle('codex-bg-done')).toBeTruthy();
      expect(findRowByTitle('codex-manual-unread')).toBeTruthy();
    });

    // t1 正在右侧分屏面板展示：即使后端暂留 finished: true，侧栏也不显示完成点
    expect(
      findRowByTitle('codex-split-visible')!.querySelector('[data-testid="thread-live"]'),
    ).toBeNull();
    // t2 在后台跑完且未处于分屏/激活面板：正常亮完成点
    expect(findRowByTitle('codex-bg-done')!.querySelector('[data-live="done"]')).toBeTruthy();
    // t3 手动标为未读：即使放在可见区也不应受影响，正常亮未读点
    expect(findRowByTitle('codex-manual-unread')!.querySelector('[data-live="done"]')).toBeTruthy();
  });
});
