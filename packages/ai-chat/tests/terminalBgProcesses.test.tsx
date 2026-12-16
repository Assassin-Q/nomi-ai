// @vitest-environment happy-dom
/**
 * 终端 / 会话后台进程展示与操作：
 * 1. 命令摘要、内存格式化与日志跟踪命令单引号转义；
 * 2. TerminalTab 顶部展示后台进程列表、点击端口打开预览、点击跟踪日志向终端发送 tail 命令、停止走二次确认；
 * 3. SessionBgProcessesButton 与 SessionDetailsDock 展示后台进程并联动聚焦/打开终端。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetConfirmDialogForTest } from '../src/components/ConfirmDialog';
import {
  SessionBgProcessesButton,
  SessionDetailsDock,
  SessionDetailsProvider,
} from '../src/components/SessionDetails';
import { ChangesUiProvider } from '../src/components/SessionWorkspace';
import { TerminalBgProcessesBar } from '../src/components/SideWorkspace/TerminalBgProcessesBar';
import TerminalTab from '../src/components/SideWorkspace/TerminalTab';
import { WorkspacePanesProvider, useSubagentPane } from '../src/components/SubagentPane';
import { HarnessTabsProvider } from '../src/contexts/HarnessTabsContext';
import {
  buildFollowLogCommand,
  buildInspectPidCommand,
  formatBgProcessMemory,
  resetWorkspaceBgProcessesForTests,
  summarizeBgProcessCmd,
  useWorkspaceBgProcesses,
} from '../src/hooks/useWorkspaceBgProcesses';
import { __setProjectsForTest } from '../src/services/projects';
import { resetTerminalStatuses, type SideTerminalBgProcess } from '../src/services/sideTerminal';

import { installFakeApi, resetFakeApi } from './helpers/fakeApi';

vi.mock('../src/services/api', async () => (await import('./helpers/fakeApi')).fakeApiModule());

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData() {
      return { dispose: () => undefined };
    }
    write() {}
    clear() {}
    focus() {}
    hasSelection() {
      return false;
    }
    getSelection() {
      return '';
    }
    clearSelection() {}
    dispose() {}
  },
}));

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class MockFitAddon {
    fit() {}
  },
}));

vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class MockWebLinksAddon {},
}));

const aiChatState = vi.hoisted(() => ({
  messages: [{ id: 'm1', role: 'assistant', text: 'ready', at: 1 }] as unknown[],
  isLoading: false,
  ipcClient: {
    currentConversationId: () => 'conv-1',
    conversationStore: () => ({ list: () => [], get: () => undefined }),
  },
}));
vi.mock('../src/contexts/AiChatContext', () => ({
  useAiChat: () => ({ state: aiChatState, actions: {} }),
}));

beforeEach(() => {
  localStorage.clear();
  resetWorkspaceBgProcessesForTests();
  resetTerminalStatuses();
  resetConfirmDialogForTest();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetFakeApi();
  resetWorkspaceBgProcessesForTests();
  resetTerminalStatuses();
  resetConfirmDialogForTest();
});

describe('后台进程辅助函数', () => {
  it('提炼命令摘要、格式化内存并安全转义日志路径', () => {
    const proc: SideTerminalBgProcess = {
      pid: 4321,
      ppid: 1,
      name: 'sh',
      cmd: '/bin/sh /Users/dev/app/scripts/preview.sh',
      cwd: '/Users/dev/app',
      rssBytes: 42 * 1024 * 1024,
      ports: [4173],
      logPath: "/tmp/it's a log.log",
      source: 'session',
      children: [{ pid: 4322, name: 'node', cmd: '/usr/local/bin/node server.js' }],
    };

    expect(summarizeBgProcessCmd(proc)).toBe(
      'sh /Users/dev/app/scripts/preview.sh → node server.js',
    );
    expect(formatBgProcessMemory(proc.rssBytes)).toBe('42 MB');
    expect(buildFollowLogCommand("/tmp/it's a log.log", false)).toBe(
      "tail -n 80 -f -- '/tmp/it'\\''s a log.log'\r",
    );
    expect(buildFollowLogCommand("C:\\logs\\app'1.log", true)).toBe(
      "Get-Content -Tail 80 -Wait -LiteralPath 'C:\\logs\\app''1.log'\r",
    );
    expect(buildFollowLogCommand("C:\\logs\\it's.log", true, 'cmd')).toBe(
      "powershell -NoProfile -Command \"Get-Content -Tail 80 -Wait -LiteralPath 'C:\\logs\\it''s.log'\"\r",
    );
    expect(buildInspectPidCommand(4321, false)).toBe('ps -fp 4321\r');
    expect(buildInspectPidCommand(4321, true, 'cmd')).toBe('tasklist /FI "PID eq 4321"\r');
  });

  it('同一工作区在传 projectId 与带尾部斜杠 cwd 时共用同一轮询桶', async () => {
    __setProjectsForTest([
      {
        id: 'p1',
        name: 'app',
        primary: '/Users/dev/app',
        folders: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    try {
      const listProcesses = vi.fn(async () => ({
        cwd: '/Users/dev/app',
        processes: [],
      }));
      installFakeApi({
        'sideTerminal.listProcesses': listProcesses,
      });

      const ConsumerA: React.FC = () => {
        useWorkspaceBgProcesses({ projectId: 'p1', cwd: '/Users/dev/app', tabId: 'tab-1' });
        return null;
      };
      const ConsumerB: React.FC = () => {
        useWorkspaceBgProcesses({ cwd: '/Users/dev/app/', tabId: 'tab-1' });
        return null;
      };

      render(
        <>
          <ConsumerA />
          <ConsumerB />
        </>,
      );

      await waitFor(() => {
        expect(listProcesses).toHaveBeenCalledTimes(1);
      });
    } finally {
      __setProjectsForTest([]);
    }
  });
});

describe('TerminalBgProcessesBar 与 TerminalTab 集成', () => {
  it('展示工作区后台 .sh 进程、发送 tail 日志命令并支持确认停止', async () => {
    const writes: Array<{ id: string; data: string }> = [];
    const stoppedPids: number[] = [];
    let liveList: SideTerminalBgProcess[] = [
      {
        pid: 8881,
        ppid: 1,
        name: 'sh',
        cmd: 'sh /Users/dev/xy-token-api/preview.sh',
        cwd: '/Users/dev/xy-token-api',
        rssBytes: 24 * 1024 * 1024,
        ports: [4173],
        logPath: '/tmp/preview.log',
        source: 'session',
        children: [{ pid: 8882, name: 'node', cmd: 'node preview-server.mjs' }],
      },
    ];

    installFakeApi({
      'sideTerminal.open': async (raw) => {
        const input = raw as { cwd?: string };
        return {
          ok: true,
          cwd: input.cwd || '/Users/dev/xy-token-api',
          shell: 'zsh',
          generation: 1,
          replayOffset: 0,
        };
      },
      'sideTerminal.resize': async () => true,
      'sideTerminal.write': async (raw) => {
        writes.push(raw as { id: string; data: string });
        return true;
      },
      'sideTerminal.close': async () => true,
      'sideTerminal.listProcesses': async () => ({
        cwd: '/Users/dev/xy-token-api',
        processes: liveList,
      }),
      'sideTerminal.stopProcess': async (raw) => {
        const input = raw as { pid: number };
        stoppedPids.push(input.pid);
        liveList = [];
        return { ok: true };
      },
    });

    const onOpenPort = vi.fn();

    render(
      <TerminalTab
        tabKey="terminal:t1"
        pageId="t1"
        cwd="/Users/dev/xy-token-api"
        defaultCwd="/Users/dev/xy-token-api"
        onMeta={() => undefined}
        onOpenPort={onOpenPort}
      />,
    );

    const row = await waitFor(() => screen.getByTestId('terminal-bg-process-row'));
    expect(row.textContent).toContain('preview.sh');
    expect(row.textContent).toContain('PID 8881');
    expect(row.textContent).toContain('24 MB');

    fireEvent.click(screen.getByTestId('terminal-bg-port'));
    expect(onOpenPort).toHaveBeenCalledWith('http://127.0.0.1:4173');

    fireEvent.click(screen.getByTestId('terminal-bg-inspect'));
    await waitFor(() => {
      expect(writes.some((w) => w.data.includes("tail -n 80 -f -- '/tmp/preview.log'"))).toBe(true);
    });

    fireEvent.click(screen.getByTestId('terminal-bg-stop'));
    const confirmBtn = await waitFor(() => screen.getByTestId('confirm-dialog-ok'));
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(stoppedPids).toEqual([8881]);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('terminal-bg-process-row')).toBeNull();
    });
  });

  it('无日志文件时发送 ps 只读检查命令', () => {
    const onInspect = vi.fn();
    render(
      <TerminalBgProcessesBar
        open
        processes={[
          {
            pid: 99,
            ppid: 1,
            name: 'uvicorn',
            cmd: 'uvicorn main:app',
            rssBytes: 0,
            ports: [],
            source: 'workspace',
            children: [],
          },
        ]}
        onInspect={onInspect}
        onStop={() => undefined}
        onOpenPort={() => undefined}
      />,
    );
    fireEvent.click(screen.getByTestId('terminal-bg-inspect'));
    expect(onInspect).toHaveBeenCalledTimes(1);
  });
});

describe('顶栏与会话详情中的后台进程联动', () => {
  it('检测到后台进程时在顶栏显示数量，点击自动打开内置终端并在会话详情列出', async () => {
    localStorage.setItem('nomi.sessionDetails.open', '1');
    installFakeApi({
      'git.changesSummary': async () => null,
      'sideTerminal.listProcesses': async () => ({
        cwd: '/Users/dev/xy-token-api',
        processes: [
          {
            pid: 7001,
            ppid: 1,
            name: 'sh',
            cmd: 'sh preview-docs.sh',
            cwd: '/Users/dev/xy-token-api',
            rssBytes: 12 * 1024 * 1024,
            ports: [4173],
            source: 'workspace',
            children: [],
          },
        ],
      }),
    });

    const OpenedProbe: React.FC = () => {
      const pane = useSubagentPane();
      return <span data-testid="probe-active-tab">{pane?.active ?? 'none'}</span>;
    };

    render(
      <HarnessTabsProvider>
        <WorkspacePanesProvider scope="n:conv-1" isolated>
          <ChangesUiProvider openWorkbench={() => undefined} closeWorkbench={() => undefined}>
            <SessionDetailsProvider>
              <SessionBgProcessesButton cwd="/Users/dev/xy-token-api" />
              <SessionDetailsDock
                overlay
                messages={[{ id: 'm1', role: 'assistant', text: 'done', at: 1 }]}
                cwd="/Users/dev/xy-token-api"
              />
              <OpenedProbe />
            </SessionDetailsProvider>
          </ChangesUiProvider>
        </WorkspacePanesProvider>
      </HarnessTabsProvider>,
    );

    const titleBtn = await waitFor(() => screen.getByTestId('titlebar-bg-processes'));
    expect(titleBtn.textContent).toContain('1');

    const detailRow = await waitFor(() => screen.getByTestId('session-details-bg-process'));
    expect(detailRow.textContent).toContain('sh preview-docs.sh');
    expect(detailRow.textContent).toContain(':4173');

    fireEvent.click(titleBtn);
    await waitFor(() => {
      expect(screen.getByTestId('probe-active-tab').textContent).toMatch(/^terminal:/);
    });
  });

  it('长命令后台进程不破坏卡片行弹性布局且不包裹 cd-tooltip', async () => {
    localStorage.setItem('nomi.sessionDetails.open', '1');
    installFakeApi({
      'git.changesSummary': async () => null,
      'sideTerminal.listProcesses': async () => ({
        cwd: '/Users/botycookie/ai/xy-token-api',
        processes: [
          {
            pid: 48009,
            ppid: 1,
            name: 'sh',
            cmd: 'sh dev.sh',
            cwd: '/Users/botycookie/ai/xy-token-api',
            rssBytes: 1800 * 1024 * 1024,
            ports: [],
            source: 'workspace',
            children: [
              {
                pid: 48010,
                name: 'air',
                cmd: 'air -c /Users/botycookie/ai/xy-token-api/.air.toml --very-long-argument',
              },
            ],
          },
        ],
      }),
    });

    render(
      <HarnessTabsProvider>
        <WorkspacePanesProvider scope="n:conv-1" isolated>
          <ChangesUiProvider openWorkbench={() => undefined} closeWorkbench={() => undefined}>
            <SessionDetailsProvider>
              <SessionDetailsDock
                overlay
                messages={[{ id: 'm1', role: 'assistant', text: 'done', at: 1 }]}
                cwd="/Users/botycookie/ai/xy-token-api"
              />
            </SessionDetailsProvider>
          </ChangesUiProvider>
        </WorkspacePanesProvider>
      </HarnessTabsProvider>,
    );

    const row = await waitFor(() => screen.getByTestId('session-details-bg-process'));
    expect(row.querySelector('.cd-tooltip')).toBeNull();
    expect(row.children).toHaveLength(2);
    expect(row.children[0]?.getAttribute('data-testid')).toBe('session-details-bg-process-open');
    expect(row.children[1]?.getAttribute('data-testid')).toBe('session-details-bg-process-stop');
    expect(row.textContent).toContain('air -c /Users/botycookie/ai/xy-token-api/.air.toml');

    const stopBtn = screen.getByTestId('session-details-bg-process-stop');
    expect(stopBtn.getAttribute('title')).toBeNull();
    expect(stopBtn.getAttribute('aria-label')).toContain('48009');

    const css = readFileSync(
      resolve(__dirname, '../src/components/SessionDetails/index.module.css'),
      'utf8',
    );
    const panelBlock = /\.panel\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const terminalRowBtnBlock = /\.terminalRow\s+\.row\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(panelBlock).toContain('overflow-x: hidden;');
    expect(terminalRowBtnBlock).toContain('flex: 1;');
    expect(terminalRowBtnBlock).toContain('min-width: 0;');
    expect(terminalRowBtnBlock).toContain('overflow: hidden;');
  });

  it('支持在会话详情卡片中直接关闭后台进程（含取消与确认后同步刷新顶栏）', async () => {
    localStorage.setItem('nomi.sessionDetails.open', '1');
    const stopCalls: Array<Record<string, unknown>> = [];
    let liveList: SideTerminalBgProcess[] = [
      {
        pid: 7001,
        ppid: 1,
        name: 'sh',
        cmd: 'sh preview-docs.sh',
        cwd: '/Users/dev/xy-token-api',
        rssBytes: 12 * 1024 * 1024,
        ports: [4173],
        source: 'workspace',
        children: [],
      },
    ];
    installFakeApi({
      'git.changesSummary': async () => null,
      'sideTerminal.listProcesses': async () => ({
        cwd: '/Users/dev/xy-token-api',
        processes: liveList,
      }),
      'sideTerminal.stopProcess': async (raw) => {
        stopCalls.push(raw as Record<string, unknown>);
        liveList = [];
        return { ok: true };
      },
    });

    render(
      <HarnessTabsProvider>
        <WorkspacePanesProvider scope="n:conv-1" isolated>
          <ChangesUiProvider openWorkbench={() => undefined} closeWorkbench={() => undefined}>
            <SessionDetailsProvider>
              <SessionBgProcessesButton cwd="/Users/dev/xy-token-api" />
              <SessionDetailsDock
                overlay
                messages={[{ id: 'm1', role: 'assistant', text: 'done', at: 1 }]}
                cwd="/Users/dev/xy-token-api"
              />
            </SessionDetailsProvider>
          </ChangesUiProvider>
        </WorkspacePanesProvider>
      </HarnessTabsProvider>,
    );

    await waitFor(() => screen.getByTestId('titlebar-bg-processes'));
    const stopBtn = await waitFor(() => screen.getByTestId('session-details-bg-process-stop'));

    fireEvent.click(stopBtn);
    const cancelBtn = await waitFor(() => screen.getByTestId('confirm-dialog-cancel'));
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('confirm-dialog')).toBeNull();
    });
    expect(stopCalls).toHaveLength(0);
    expect(screen.getByTestId('session-details-bg-process')).toBeTruthy();

    fireEvent.click(screen.getByTestId('session-details-bg-process-stop'));
    const okBtn = await waitFor(() => screen.getByTestId('confirm-dialog-ok'));
    fireEvent.click(okBtn);

    await waitFor(() => {
      expect(stopCalls).toEqual([{ pid: 7001, cwd: '/Users/dev/xy-token-api' }]);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('session-details-bg-processes')).toBeNull();
      expect(screen.queryByTestId('titlebar-bg-processes')).toBeNull();
    });
  });

  it('卡片中停止后台进程失败时显示错误提示并恢复关闭按钮可用态', async () => {
    localStorage.setItem('nomi.sessionDetails.open', '1');
    installFakeApi({
      'git.changesSummary': async () => null,
      'sideTerminal.listProcesses': async () => ({
        cwd: '/Users/dev/xy-token-api',
        processes: [
          {
            pid: 7002,
            ppid: 1,
            name: 'node',
            cmd: 'node dev-server.js',
            cwd: '/Users/dev/xy-token-api',
            rssBytes: 64 * 1024 * 1024,
            ports: [3000],
            source: 'workspace',
            children: [],
          },
        ],
      }),
      'sideTerminal.stopProcess': async () => ({
        ok: false,
        message: 'permission denied',
      }),
    });

    render(
      <HarnessTabsProvider>
        <WorkspacePanesProvider scope="n:conv-1" isolated>
          <ChangesUiProvider openWorkbench={() => undefined} closeWorkbench={() => undefined}>
            <SessionDetailsProvider>
              <SessionDetailsDock
                overlay
                messages={[{ id: 'm1', role: 'assistant', text: 'done', at: 1 }]}
                cwd="/Users/dev/xy-token-api"
              />
            </SessionDetailsProvider>
          </ChangesUiProvider>
        </WorkspacePanesProvider>
      </HarnessTabsProvider>,
    );

    const stopBtn = await waitFor(() => screen.getByTestId('session-details-bg-process-stop'));
    fireEvent.click(stopBtn);
    const okBtn = await waitFor(() => screen.getByTestId('confirm-dialog-ok'));
    fireEvent.click(okBtn);

    const errBox = await waitFor(() => screen.getByTestId('session-details-bg-process-error'));
    expect(errBox.textContent).toContain('permission denied');
    expect(
      (screen.getByTestId('session-details-bg-process-stop') as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
