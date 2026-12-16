// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExtensionsPanel } from '../src/components/ExtensionsPanel';
import { SettingsView } from '../src/components/SettingsView';
import type { SettingsSection } from '../src/components/SettingsView/sections';
import { SettingsModal } from '../src/components/SettingsView/SettingsModal';
import { AgentsTab } from '../src/components/SettingsView/WorkbenchStudio/AgentsTab';
import { BackgroundTab } from '../src/components/SettingsView/WorkbenchStudio/BackgroundTab';
import { HooksTab } from '../src/components/SettingsView/WorkbenchStudio/HooksTab';
import { LayoutTab } from '../src/components/SettingsView/WorkbenchStudio/LayoutTab';
import { PluginExportGroup } from '../src/components/SettingsView/WorkbenchStudio/PluginExportGroup';
import { resetStudioDraftsForTest } from '../src/components/SettingsView/WorkbenchStudio/useStudioDrafts';
import { WorkbenchStudioSection } from '../src/components/SettingsView/WorkbenchStudio/WorkbenchStudioSection';
import { WorkbenchRuntime } from '../src/components/WorkbenchRuntime';
import { AiChatContextProvider } from '../src/contexts/AiChatContext';
import { initCustomAgents } from '../src/services/customAgents';
import { initExtAgents } from '../src/services/extAgents';
import { initHooks, refreshHooks, resetHooksCacheForTest } from '../src/services/hooks';
import {
  BUILTIN_WORKBENCH_PRESET_MAP,
  DEFAULT_WORKBENCH_STATE,
  getWorkbenchState,
  resetWorkbench,
  saveCssSnippet,
  saveLayoutPreset,
  subscribeWorkbench,
} from '../src/services/workbench';

import { installFakeApi, resetFakeApi } from './helpers/fakeApi';

vi.mock('../src/services/api', async () => (await import('./helpers/fakeApi')).fakeApiModule());

afterEach(async () => {
  cleanup();
  resetFakeApi();
  resetHooksCacheForTest();
  resetStudioDraftsForTest();
  await resetWorkbench();
});

describe('Workbench Studio UX improvements', () => {
  it('syncs message style, translucency, radius scale, and renders/restores hidden-chrome escape pill', async () => {
    await saveLayoutPreset({
      ...BUILTIN_WORKBENCH_PRESET_MAP.default!,
      messageStyle: 'terminal',
      surfaceOpacity: 0.8,
      radiusScale: 1.25,
      hideTitlebar: true,
      hideSidebar: true,
    });

    render(<WorkbenchRuntime />);

    await waitFor(() => {
      expect(document.documentElement.dataset.nomiMessageStyle).toBe('terminal');
      expect(document.documentElement.dataset.nomiSurfaceTranslucent).toBe('true');
      expect(document.documentElement.dataset.nomiRadiusCustom).toBe('true');
      expect(screen.getByTestId('workbench-hidden-chrome-pill')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('workbench-restore-nav-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('workbench-hidden-chrome-pill')).toBeNull();
      expect(document.documentElement.dataset.nomiHideTitlebar).toBeUndefined();
      expect(document.documentElement.dataset.nomiHideSidebar).toBeUndefined();
    });

    // 仅隐藏顶栏时也应提供恢复导航胶囊
    await saveLayoutPreset({
      ...BUILTIN_WORKBENCH_PRESET_MAP.default!,
      hideTitlebar: true,
      hideSidebar: false,
    });
    await waitFor(() => {
      expect(screen.getByTestId('workbench-hidden-chrome-pill')).toBeTruthy();
      expect(document.documentElement.dataset.nomiHideTitlebar).toBe('true');
      expect(document.documentElement.dataset.nomiHideSidebar).toBeUndefined();
    });
    fireEvent.click(screen.getByTestId('workbench-restore-nav-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('workbench-hidden-chrome-pill')).toBeNull();
      expect(document.documentElement.dataset.nomiHideTitlebar).toBeUndefined();
    });
  });

  it('tracks builtin preset modifications, restores preset without wiping CSS, and avoids 40px width collapse', async () => {
    await saveCssSnippet({
      id: 'keep-css',
      name: 'Keep Me',
      enabled: true,
      scope: 'chat',
      priority: 10,
      code: '[data-nomi-part="sidebar"] { color: red; }',
    });

    const Harness: React.FC = () => {
      const wb = React.useSyncExternalStore(subscribeWorkbench, getWorkbenchState);
      return <LayoutTab wb={wb} />;
    };

    render(<Harness />);

    fireEvent.click(screen.getByRole('radio', { name: /适中 860|Medium 860/ }));

    await waitFor(() => {
      expect(getWorkbenchState().layout.presets[0]?.maxContentWidth).toBe(860);
      expect(screen.getByTestId('workbench-preset-modified-badge')).toBeTruthy();
      expect(screen.getByTestId('workbench-restore-preset')).toBeTruthy();
    });

    const slider = screen.getByTestId('workbench-max-width-slider') as HTMLInputElement;
    expect(Number(slider.min)).toBeGreaterThanOrEqual(480);

    fireEvent.click(screen.getByTestId('workbench-restore-preset'));
    await waitFor(() => {
      expect(getWorkbenchState().layout.presets[0]?.maxContentWidth).toBe(0);
      expect(screen.queryByTestId('workbench-preset-modified-badge')).toBeNull();
      expect(getWorkbenchState().cssSnippets).toHaveLength(1);
    });
  });

  it('allows typing commas and spaces in ExternalAgentCard args without swallowing characters', async () => {
    let currentDrivers = [
      {
        id: 'drv-1',
        name: 'CLI Driver',
        source: 'user',
        enabled: true,
        protocol: 'exec' as const,
        command: 'echo',
        args: ['{{prompt}}'],
        allowLoopback: false,
        timeoutMs: 30000,
        updatedAt: 1,
      },
    ];
    const fake = installFakeApi({
      'workbench.get': () => DEFAULT_WORKBENCH_STATE,
      'workbench.reset': () => DEFAULT_WORKBENCH_STATE,
      'customAgents.list': () => [],
      'customAgents.templates': () => [],
      'extAgents.list': () => currentDrivers,
      'extAgents.save': (input: (typeof currentDrivers)[number]) => {
        currentDrivers = [input];
        return input;
      },
      'hooks.list': () => [],
    });

    initCustomAgents();
    initExtAgents();
    initHooks();
    await fake.emit('extAgents.changed', currentDrivers);

    render(<AgentsTab />);

    const argsInput = (await screen.findByTestId('ext-driver-args-drv-1')) as HTMLInputElement;
    fireEvent.change(argsInput, { target: { value: '{{prompt}}, ' } });
    expect(argsInput.value).toBe('{{prompt}}, ');

    fireEvent.change(argsInput, { target: { value: '{{prompt}}, --verbose' } });
    expect(argsInput.value).toBe('{{prompt}}, --verbose');

    fireEvent.click(screen.getByTestId('ext-driver-save-drv-1'));
    await waitFor(() => {
      expect(fake.inputs('extAgents.save')).toContainEqual(
        expect.objectContaining({ id: 'drv-1', args: ['{{prompt}}', '--verbose'] }),
      );
    });
  });

  it('preserves CSS drafts across studio tabs and auto-saves dirty hooks before dry-run', async () => {
    await saveCssSnippet({
      id: 'css-1',
      name: 'Card Style',
      enabled: true,
      scope: 'chat',
      priority: 10,
      code: '.a { color: red; }',
    });

    let hooksList = [
      {
        id: 'h-1',
        name: 'Prefix',
        source: 'user',
        enabled: true,
        event: 'prompt:beforeBuild' as const,
        runtime: 'declarative' as const,
        priority: 10,
        timeoutMs: 1000,
        allowLoopback: false,
        action: 'prepend' as const,
        value: '[OLD] ',
        updatedAt: 1,
      },
    ];
    const fake = installFakeApi({
      'workbench.get': () => DEFAULT_WORKBENCH_STATE,
      'workbench.reset': () => DEFAULT_WORKBENCH_STATE,
      'customAgents.list': () => [],
      'customAgents.templates': () => [],
      'extAgents.list': () => [],
      'hooks.list': () => hooksList,
      'hooks.save': (input: (typeof hooksList)[number]) => {
        hooksList = [input];
        return input;
      },
      'hooks.dispatch': ({
        event,
        payload,
      }: {
        event: string;
        payload?: Record<string, string>;
      }) => ({
        event,
        blocked: false,
        payload: { text: `${hooksList[0]?.value ?? ''}${payload?.text ?? ''}` },
        steps: [
          {
            hookId: 'h-1',
            hookName: 'Prefix',
            runtime: 'declarative',
            status: 'applied',
            output: `${hooksList[0]?.value ?? ''}${payload?.text ?? ''}`,
            durationMs: 2,
          },
        ],
      }),
    });

    initHooks();
    await refreshHooks();

    const StudioWrap: React.FC = () => {
      const [tab, setTab] = useState<'layout' | 'backgrounds' | 'css' | 'plugins'>('css');
      return <WorkbenchStudioSection tab={tab} onTab={setTab} />;
    };
    render(<StudioWrap />);

    const codeArea = (await screen.findByTestId('workbench-css-code-css-1')) as HTMLTextAreaElement;
    fireEvent.change(codeArea, { target: { value: '.a { color: blue; }' } });
    expect(screen.getByTestId('workbench-unsaved-bar')).toBeTruthy();

    // 切到 layout 再切回 css，未保存草稿仍在
    fireEvent.click(screen.getByTestId('workbench-studio-section-tab-layout'));
    fireEvent.click(screen.getByTestId('workbench-studio-section-tab-css'));
    expect((screen.getByTestId('workbench-css-code-css-1') as HTMLTextAreaElement).value).toBe(
      '.a { color: blue; }',
    );

    cleanup();

    // 在独立 HooksTab 修改规则未点单卡保存直接点 Dry-Run：自动先保存脏 Hook 再 dispatch
    render(<HooksTab />);
    const hookVal = (await screen.findByTestId('hook-value-h-1')) as HTMLInputElement;
    fireEvent.change(hookVal, { target: { value: '[NEW] ' } });
    fireEvent.click(screen.getByTestId('hook-dryrun-btn'));

    const trace = await screen.findByTestId('hook-dryrun-trace');
    expect(trace.textContent).toContain('[NEW] ');
    expect(fake.inputs('hooks.save')).toContainEqual(
      expect.objectContaining({ id: 'h-1', value: '[NEW] ' }),
    );
  });

  it('renders live background preview stage in BackgroundTab and expands scoped layers editor', async () => {
    const Harness: React.FC = () => {
      const wb = React.useSyncExternalStore(subscribeWorkbench, getWorkbenchState);
      return <BackgroundTab wb={wb} />;
    };
    render(<Harness />);

    expect(screen.queryByTestId('workbench-bg-live-preview')).toBeNull();

    // 添加渐变图层后顶部出现无文字干扰的实时合成预览窗
    fireEvent.click(screen.getByRole('button', { name: /渐变遮罩|Gradient Layer/ }));
    await waitFor(() => {
      expect(screen.getByTestId('workbench-bg-live-preview')).toBeTruthy();
      expect(screen.getByTestId('workbench-bg-layers-inline')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('workbench-scoped-add'));
    await waitFor(() => {
      expect(getWorkbenchState().background.scoped).toHaveLength(1);
    });

    const scId = getWorkbenchState().background.scoped[0]!.id;
    expect(screen.getByTestId(`workbench-scoped-layers-${scId}`)).toBeTruthy();

    fireEvent.click(screen.getByTestId(`workbench-scoped-add-${scId}-gradient`));
    await waitFor(() => {
      expect(getWorkbenchState().background.scoped[0]!.layers).toHaveLength(2);
    });
  });

  it('places custom agents under Models & Agents and hooks under Extensions/MCP while keeping studio visual-only', async () => {
    const SettingsHarness = () => {
      const [section, setSection] = useState<SettingsSection>('studio');
      return (
        <AiChatContextProvider>
          <SettingsView section={section} onSection={setSection} onClose={() => undefined} />
        </AiChatContextProvider>
      );
    };
    render(<SettingsHarness />);

    const studioTabs = await screen.findByTestId('workbench-studio-section-tabs');
    expect(studioTabs.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(screen.queryByTestId('workbench-studio-section-tab-agents')).toBeNull();
    expect(screen.queryByTestId('workbench-studio-section-tab-hooks')).toBeNull();

    // 切到「模型与 Agents」可进入「自定义 Agents 与驱动」
    fireEvent.click(screen.getByTestId('settings-nav-ai'));
    const customAgentsTab = await screen.findByTestId('settings-ai-page-tab-custom-agents');
    fireEvent.click(customAgentsTab);
    expect(await screen.findByTestId('custom-agents-tab')).toBeTruthy();

    cleanup();

    // 「扩展 / MCP」包含「Hooks 与自动化」标签
    render(<ExtensionsPanel isVisible onClose={() => undefined} />);
    const hooksTabBtn = screen.getAllByRole('tab')[2]!;
    fireEvent.click(hooksTabBtn);
    expect(await screen.findByTestId('ext-hooks-tab')).toBeTruthy();
  });

  it('exports only checked layouts, CSS snippets, and background in PluginExportGroup', async () => {
    const fake = installFakeApi({
      'workbench.get': () => DEFAULT_WORKBENCH_STATE,
      'workbench.reset': () => DEFAULT_WORKBENCH_STATE,
      'themes.listCustom': () => [],
      'plugins.exportBundle': () => '/tmp/my-pack.nomiplugin',
    });

    const wb = {
      ...DEFAULT_WORKBENCH_STATE,
      background: {
        enabled: true,
        layers: [
          {
            id: 'l1',
            name: 'Grad',
            kind: 'gradient' as const,
            enabled: true,
            opacity: 0.9,
            blur: 0,
            speed: 1,
            interactive: false,
            playbackRate: 1,
          },
        ],
        scoped: [],
      },
      cssSnippets: [
        {
          id: 'css-on',
          name: 'Enabled CSS',
          enabled: true,
          scope: 'chat' as const,
          priority: 10,
          code: 'body {}',
        },
        {
          id: 'css-off',
          name: 'Disabled CSS',
          enabled: false,
          scope: 'chat' as const,
          priority: 20,
          code: 'div {}',
        },
      ],
    };

    render(<PluginExportGroup wb={wb} onError={vi.fn()} formatError={(e) => String(e)} />);

    fireEvent.click(screen.getByTestId('export-check-bg'));
    fireEvent.click(screen.getByTestId('plugin-export-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('plugin-export-success')).toBeTruthy();
    });
    expect(fake.inputs('plugins.exportBundle')).toContainEqual(
      expect.objectContaining({
        id: 'studio.my-workbench',
        includeCssSnippetIds: ['css-on'],
        includeBackground: false,
        includeLayoutPresetIds: ['default'],
      }),
    );
  });

  it('toggles docked live preview mode inside SettingsModal when viewing studio', async () => {
    const ModalHarness = () => {
      const [section, setSection] = useState<SettingsSection | null>('studio');
      return (
        <AiChatContextProvider>
          <SettingsModal
            section={section}
            onSection={setSection}
            onClose={() => setSection(null)}
          />
        </AiChatContextProvider>
      );
    };

    render(<ModalHarness />);

    const dockBtn = await screen.findByTestId('workbench-dock-preview-btn', {}, { timeout: 15000 });
    fireEvent.click(dockBtn);

    const dialog = screen.getByTestId('settings-modal');
    expect(dialog.getAttribute('data-docked')).toBe('true');

    fireEvent.click(screen.getByTestId('settings-modal-dock-toggle'));
    expect(dialog.getAttribute('data-docked')).toBeNull();
  });

  it('allows selecting font presets, revealing custom font input, and importing local fonts in compact FontSettingField', async () => {
    let wbState = {
      ...DEFAULT_WORKBENCH_STATE,
      layout: {
        ...DEFAULT_WORKBENCH_STATE.layout,
        presets: DEFAULT_WORKBENCH_STATE.layout.presets.map((p) => ({ ...p })),
      },
      cssSnippets: [...DEFAULT_WORKBENCH_STATE.cssSnippets],
    };

    const fake = installFakeApi({
      'workbench.get': () => wbState,
      'workbench.reset': () => wbState,
      'workbench.pickMedia': () => ({
        name: 'LXGW-WenKai.woff2',
        url: 'workbench-asset://media/LXGW-WenKai.woff2',
      }),
      'workbench.saveLayoutPreset': (preset: (typeof wbState.layout.presets)[number]) => {
        wbState = {
          ...wbState,
          layout: {
            activePresetId: preset.id,
            presets: wbState.layout.presets.map((p) => (p.id === preset.id ? preset : p)),
          },
        };
        return wbState;
      },
      'workbench.saveCssSnippet': (snip: (typeof wbState.cssSnippets)[number]) => {
        wbState = {
          ...wbState,
          cssSnippets: [...wbState.cssSnippets.filter((s) => s.id !== snip.id), snip],
        };
        return wbState;
      },
    });

    const Harness: React.FC = () => {
      const wb = React.useSyncExternalStore(subscribeWorkbench, getWorkbenchState);
      return <LayoutTab wb={wb} />;
    };
    render(<Harness />);

    expect(screen.queryByTestId('workbench-font-input-sans')).toBeNull();

    const sansSelect = screen.getByTestId('workbench-font-select-sans') as HTMLSelectElement;
    fireEvent.change(sansSelect, {
      target: { value: 'Inter, "PingFang SC", "Microsoft YaHei", sans-serif' },
    });
    expect(screen.queryByTestId('workbench-font-input-sans')).toBeNull();

    fireEvent.change(sansSelect, { target: { value: '__import__' } });
    await waitFor(() => {
      expect(fake.inputs('workbench.pickMedia')).toHaveLength(1);
      expect(screen.getByTestId('workbench-font-imported-notice')).toBeTruthy();
      expect(getWorkbenchState().cssSnippets.some((s) => s.id === 'wb-font-sans')).toBe(true);
    });

    fireEvent.change(sansSelect, { target: { value: '__custom__' } });
    const customInput = (await screen.findByTestId(
      'workbench-font-input-sans',
    )) as HTMLInputElement;
    expect(customInput.value).toBe('"LXGW-WenKai", sans-serif');
    fireEvent.change(customInput, { target: { value: '"MyCustomFont", sans-serif' } });

    fireEvent.click(screen.getByTestId('workbench-import-font-sans'));
    await waitFor(() => {
      expect(fake.inputs('workbench.pickMedia')).toHaveLength(2);
      expect((screen.getByTestId('workbench-font-input-sans') as HTMLInputElement).value).toBe(
        '"LXGW-WenKai", sans-serif',
      );
    });
  });

  it('toggles only hideSidebar when clicking workbench-toggle-hide-sidebar without affecting hideTitlebar', async () => {
    const Harness: React.FC = () => {
      const wb = React.useSyncExternalStore(subscribeWorkbench, getWorkbenchState);
      return <LayoutTab wb={wb} />;
    };
    render(<Harness />);

    fireEvent.click(screen.getByTestId('workbench-toggle-hide-sidebar'));

    await waitFor(() => {
      const active = getWorkbenchState().layout.presets[0]!;
      expect(active.hideSidebar).toBe(true);
      expect(active.hideTitlebar).toBe(false);
    });
  });
});
