// @vitest-environment happy-dom
import { t } from '@nomi-ai/ui';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetConfirmDialogForTest } from '../src/components/ConfirmDialog';
import {
  EndpointControls,
  SessionControls,
  NewChatContext,
} from '../src/components/EndpointControls';
import { WorkspacePicker } from '../src/components/WorkspacePicker';
import { HarnessTabsProvider } from '../src/contexts/HarnessTabsContext';
import { setChatMode } from '../src/services/chatPrefs';
import { ConversationStore } from '../src/services/conversationStore';
import type { HarnessTabMeta, HarnessTabsState } from '../src/services/harnessClient';
import { __setProjectsForTest, type Project } from '../src/services/projects';
import { shortenPath } from '../src/utils/workspacePath';

import { installFakeApi, resetFakeApi } from './helpers/fakeApi';

vi.mock('../src/services/api', async () => (await import('./helpers/fakeApi')).fakeApiModule());

/** Nomi 对话的会话存储（Nomi 项目用）；缺省没有 */
let chatIpc: unknown;
vi.mock('../src/contexts/AiChatContext', () => ({
  useAiChat: () => ({
    state: { messages: [], ipcClient: chatIpc },
    actions: { newConversation: async () => undefined },
  }),
}));

const proj = (id: string, name: string, primary: string, folders: string[] = []): Project => ({
  id,
  name,
  primary,
  folders,
  createdAt: 1,
  updatedAt: 1,
});

const tab = (over: Partial<HarnessTabMeta>): HarnessTabMeta => ({
  id: 'x',
  title: 'X',
  backend: 'codex',
  cwd: '/Users/me/projects/very/long/path/to/my-awesome-repo',
  cliSessionId: null,
  status: 'idle',
  unread: 0,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

function mockIpc(
  tabs: HarnessTabsState,
  picked: string | null = '/picked/dir',
  messages: unknown[] = [],
) {
  const invoke = vi.fn(async (ch: string) => {
    if (ch === 'harness.tabs') return tabs;
    if (ch === 'harness.state')
      return { backend: 'nomi', cwd: '/w', bins: { claude: '/c', codex: '/x', dsh: '/d' } };
    if (ch === 'providers.state')
      return { providers: [], envProviders: [], routes: {}, roles: [], encryption: 'none' };
    if (ch === 'harness.recentCwds') return ['/recent/one', '/recent/two'];
    if (ch === 'harness.pickDir') return picked;
    if (ch === 'harness.tabMessages') return messages;
    return {};
  });
  installFakeApi(invoke);
  return invoke;
}
const state = (cli: Partial<HarnessTabMeta> = {}): HarnessTabsState => ({
  tabs: [tab({ id: 'main', backend: 'nomi', cwd: '/docs' }), tab({ id: 'cx', ...cli })],
  activeTabId: 'cx',
  running: 0,
  queued: 0,
});

beforeEach(() => setChatMode('dev'));
afterEach(() => {
  cleanup();
  resetConfirmDialogForTest();
  vi.restoreAllMocks();
  localStorage.clear();
  resetFakeApi();
});

describe('shortenPath', () => {
  it('replaces the home dir and keeps the last segments', () => {
    expect(shortenPath('/Users/me/code/app')).toBe('~/code/app');
    expect(shortenPath('/Users/me/projects/very/long/path/to/my-awesome-repo')).toBe(
      '…/to/my-awesome-repo',
    );
    expect(shortenPath('/')).toBe('/');
  });
});

describe('WorkspacePicker', () => {
  it('shows the short path with the full path as accessible name; recent + native picker', async () => {
    const invoke = mockIpc(state());
    const onChange = vi.fn();
    const r = render(<WorkspacePicker value="/Users/me/code/app" onChange={onChange} />);
    const btn = r.getByTestId('workspace-picker-button');
    expect(r.getByTestId('workspace-picker-path').textContent).toBe('~/code/app');
    expect(btn.getAttribute('title')).toBeNull();
    expect(btn.getAttribute('aria-label')).toContain('/Users/me/code/app');
    fireEvent.click(btn);
    await waitFor(() => expect(r.getAllByTestId('workspace-recent-item')).toHaveLength(2));
    fireEvent.click(r.getAllByTestId('workspace-recent-item')[0]!);
    expect(onChange).toHaveBeenCalledWith('/recent/one');
    fireEvent.click(btn);
    fireEvent.click(r.getByTestId('workspace-browse'));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('/picked/dir'));
    expect(invoke).toHaveBeenCalledWith('harness.pickDir', { defaultPath: '/Users/me/code/app' });
  });
});

describe('EndpointControls project for new chats', () => {
  const mount = () =>
    render(
      <HarnessTabsProvider>
        <>
          <EndpointControls />
          {/* 项目在新会话的输入框上方（NewChatContext），待带入前文在对话区顶部（SessionControls） */}
          <NewChatContext />
          <SessionControls />
        </>
      </HarnessTabsProvider>,
    );

  beforeEach(() =>
    __setProjectsForTest([
      proj('p_repo', 'my-awesome-repo', '/Users/me/projects/very/long/path/to/my-awesome-repo'),
      proj('p_two', 'two', '/recent/two', ['/recent/shared']),
    ]),
  );

  it('groups worktrees, loads status on demand and switches only the chosen project folder', async () => {
    __setProjectsForTest([
      proj('p_two', 'two', '/w/ui/src', ['/w/ui/docs', '/other/ui/api', '/notes']),
    ]);
    const invoke = mockIpc(state({ projectId: 'p_two', cwd: '/w/ui/src' }));
    let other = 'feature';
    const fake = installFakeApi((ch, input) => {
      const cwd = input?.cwd;
      if (ch === 'harness.gitBranch') {
        if (cwd === '/notes') return null;
        return cwd === '/other/ui/api'
          ? { branch: other, gitRoot: '/other/ui' }
          : { branch: 'main', gitRoot: '/w/ui' };
      }
      if (ch === 'harness.gitRepos') return [];
      if (ch === 'harness.gitSummary')
        return { ok: true, status: cwd === '/other/ui/api' ? ' M a.txt' : '' };
      if (ch === 'harness.gitBranches') return { current: other, branches: [other, 'release'] };
      if (ch === 'harness.gitCheckout') {
        other = input.branch;
        return { ok: true };
      }
      return invoke(ch);
    });
    const r = mount();
    const button = await r.findByTestId('new-chat-branch-button');
    expect(button.textContent).toContain('main');
    expect(button.textContent).toContain(t('ui.session-workspace.branch-more', 1));
    expect(fake.inputs('harness.gitSummary')).toEqual([]);
    fireEvent.click(button);
    const rows = await r.findAllByTestId('branch-repo');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('/w/ui');
    expect(rows[1]!.textContent).toContain('/other/ui');
    expect(rows[2]!.hasAttribute('disabled')).toBe(true);
    await r.findByText(t('ui.session-workspace.branch-dirty'));
    expect(fake.inputs('harness.gitSummary')).toEqual([
      { cwd: '/w/ui/src' },
      { cwd: '/other/ui/api' },
    ]);
    fireEvent.click(rows[1]!);
    fireEvent.click(await r.findByText('release'));
    await waitFor(() =>
      expect(fake.inputs('harness.gitCheckout')).toEqual([
        { cwd: '/other/ui/api', branch: 'release', create: false },
      ]),
    );
    await waitFor(() => expect(r.queryByTestId('new-chat-branch-menu')).toBeNull());
    expect(button.textContent).toContain('main');
    fireEvent.click(button);
    await waitFor(() =>
      expect(r.getAllByTestId('branch-repo')[1]!.textContent).toContain('release'),
    );
  });

  it('keeps the single picker for two Windows paths in one worktree', async () => {
    __setProjectsForTest([proj('p_two', 'two', 'D:/UI/src', ['d:/ui/docs'])]);
    const invoke = mockIpc(state({ projectId: 'p_two', cwd: 'D:/UI/src' }));
    const fake = installFakeApi((ch, input) => {
      if (ch === 'harness.gitBranch')
        return {
          branch: null,
          detached: 'abc1234',
          gitRoot: input.cwd === 'D:/UI/src' ? 'D:\\UI' : 'd:/ui/',
        };
      if (ch === 'harness.gitBranches')
        return { current: null, detached: 'abc1234', branches: ['main'] };
      return invoke(ch);
    });
    const r = mount();
    const button = await r.findByTestId('new-chat-branch-button');
    expect(button.textContent).toBe('abc1234');
    fireEvent.click(button);
    await r.findByTestId('branch-item');
    expect(fake.inputs('harness.gitBranches')).toEqual([{ cwd: 'D:/UI/src' }]);
    expect(fake.inputs('harness.gitRepos')).toEqual([]);
  });

  it('is shown for a CLI tab with the tab project (all folders in the tooltip)', async () => {
    mockIpc(state({ projectId: 'p_two' }));
    const r = mount();
    await waitFor(() => r.getByTestId('cli-project'));
    expect(r.getByTestId('cli-project-name').textContent).toBe('two');
    expect(r.getByTestId('cli-project-button').textContent).toContain('+1');
    expect(r.getByTestId('cli-project-button').getAttribute('title')).toBeNull();
    expect(r.getByTestId('cli-project-name').getAttribute('title')).toContain('/recent/shared');
  });

  it('shows the Nomi conversation project (not the CLI one) on the Nomi main tab', async () => {
    const invoke = mockIpc({ ...state({ projectId: 'p_two' }), activeTabId: 'main' });
    const r = mount();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('harness.tabs'));
    expect(r.queryByTestId('cli-project')).toBeNull();
    // 还没有会话、也没有当前项目：显示「不使用项目」
    await waitFor(() =>
      expect(r.getByTestId('nomi-project-name').textContent).toBe(t('ui.cli-monitor.no-project')),
    );
  });

  describe('Nomi conversation project', () => {
    const nomiStore = () => {
      const store = new ConversationStore();
      chatIpc = {
        conversationStore: () => store,
        currentConversationId: () => store.currentId(),
        ensureConversationId: () => store.nomiTarget(),
      };
      return store;
    };
    afterEach(() => {
      chatIpc = undefined;
    });

    it('creates a branch in a nested repository even when the main folder is not Git', async () => {
      nomiStore().create({ projectId: 'p_two' });
      const invoke = mockIpc({ ...state(), activeTabId: 'main' });
      const fake = installFakeApi((ch, input) => {
        if (ch === 'harness.gitBranch')
          return input.cwd === '/recent/two' ? null : { branch: 'main', gitRoot: input.cwd };
        if (ch === 'harness.gitRepos') return ['/recent/two/client', '/recent/two/server'];
        if (ch === 'harness.gitSummary') return { ok: true, status: '' };
        if (ch === 'harness.gitBranches') return { current: 'main', branches: ['main'] };
        if (ch === 'harness.gitCheckout') return { ok: true };
        return invoke(ch);
      });
      const r = mount();
      fireEvent.click(await r.findByTestId('new-chat-branch-button'));
      const rows = await r.findAllByTestId('branch-repo');
      expect(rows[0]!.textContent).toContain(t('ui.session-workspace.branch-non-git'));
      fireEvent.click(rows[2]!);
      fireEvent.change(await r.findByTestId('new-chat-branch-search'), {
        target: { value: 'feature/api' },
      });
      fireEvent.click(r.getByTestId('new-chat-branch-create'));
      fireEvent.click(await r.findByTestId('confirm-dialog-ok'));
      await waitFor(() =>
        expect(fake.inputs('harness.gitCheckout')).toEqual([
          { cwd: '/recent/two/server', branch: 'feature/api', create: true },
        ]),
      );
    });

    it('is stored per conversation (only the id; no main-tab cwd sync)', async () => {
      const store = nomiStore();
      const c = store.create({ projectId: 'p_repo' });
      const invoke = mockIpc({ ...state(), activeTabId: 'main' });
      const r = mount();
      await waitFor(() =>
        expect(r.getByTestId('nomi-project-name').textContent).toBe('my-awesome-repo'),
      );
      fireEvent.click(r.getByTestId('nomi-project-button'));
      const items = await r.findAllByTestId('project-picker-item');
      expect(items).toHaveLength(2);
      fireEvent.click(items[1]!);
      await waitFor(() => expect(store.get(c.id)?.projectId).toBe('p_two'));
      expect(invoke.mock.calls.some(([ch]) => String(ch).startsWith('harness.setCwd'))).toBe(false);
    });

    it('can be cleared (back to granted folders)', async () => {
      const store = nomiStore();
      const c = store.create({ projectId: 'p_two' });
      mockIpc({ ...state(), activeTabId: 'main' });
      const r = mount();
      fireEvent.click(await r.findByTestId('nomi-project-button'));
      fireEvent.click(await r.findByTestId('nomi-project-clear'));
      await waitFor(() => expect(store.get(c.id)?.projectId).toBeUndefined());
      await waitFor(() =>
        expect(r.getByTestId('nomi-project-name').textContent).toBe(t('ui.cli-monitor.no-project')),
      );
    });

    it('「新建项目…」opens the create dialog', async () => {
      nomiStore();
      mockIpc({ ...state(), activeTabId: 'main' });
      const r = mount();
      fireEvent.click(await r.findByTestId('nomi-project-button'));
      fireEvent.click(await r.findByTestId('nomi-project-new'));
      expect(await r.findByTestId('project-dialog')).toBeTruthy();
    });
  });

  const history = [
    { id: 'u', role: 'user', content: '修一下登录', timestamp: 1 },
    { id: 'a', role: 'assistant', content: '好的', timestamp: 2 },
  ];
  const pick = async (r: ReturnType<typeof mount>, idx: number) => {
    fireEvent.click(r.getByTestId('cli-project-button'));
    const items = await r.findAllByTestId('project-picker-item');
    fireEvent.click(items[idx]!);
  };

  it('全新标签（没有会话也没有对话）直接换项目，不弹框', async () => {
    const invoke = mockIpc(state());
    const r = mount();
    await waitFor(() => r.getByTestId('cli-project'));
    await pick(r, 1);
    expect(r.queryByTestId('cli-cwd-switch')).toBeNull();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('harness.tabProject', {
        id: 'cx',
        projectId: 'p_two',
        carry: false,
      }),
    );
  });

  it('已经有 CLI 会话但还没有对话：也直接换项目开新会话，不弹框，且可清除项目绑定', async () => {
    const invoke = mockIpc(state({ cliSessionId: 'sess-1', projectId: 'p_two' }));
    const r = mount();
    await waitFor(() => r.getByTestId('cli-project'));
    fireEvent.click(r.getByTestId('cli-project-button'));
    fireEvent.click(await r.findByTestId('cli-project-clear'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('harness.tabProject', {
        id: 'cx',
        projectId: null,
        carry: false,
      }),
    );

    await pick(r, 0);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('harness.tabProject', {
        id: 'cx',
        projectId: 'p_repo',
        carry: false,
      }),
    );
  });

  it('有了对话之后不再显示项目（只在新会话时选）', async () => {
    const invoke = mockIpc(state({ cliSessionId: 'sess-1' }), '/picked/dir', history);
    const r = mount();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('harness.tabMessages', expect.anything()),
    );
    await waitFor(() => expect(r.queryByTestId('cli-project')).toBeNull());
  });

  it('有待带入的前文时显示按钮，× 放弃', async () => {
    const invoke = mockIpc(state({ carriedMessages: 3 }));
    const r = mount();
    const chip = await r.findByTestId('cli-carry-chip');
    expect(chip.textContent).toContain('3');
    fireEvent.click(r.getByTestId('cli-carry-clear'));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('harness.tabCarryClear', { id: 'cx' }));
  });
});
