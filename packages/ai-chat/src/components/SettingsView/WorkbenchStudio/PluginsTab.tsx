import { t, useLocale } from '@nomi-ai/ui';
import React, { useMemo, useState, useSyncExternalStore } from 'react';

import { LIBRARY_ID } from '../../../contexts/ArtifactLibrary';
import {
  getInstalledPlugins,
  grantPlugin,
  reloadPlugin,
  setPluginEnabled,
  subscribePlugins,
  uninstallPlugin,
  type InstalledPlugin,
} from '../../../services/plugins';
import type { WorkbenchState } from '../../../services/workbench';
import { confirmDialog } from '../../ConfirmDialog';
import type { SettingsSection, SettingsTab } from '../sections';

import { InstalledPluginCard } from './InstalledPluginCard';
import { PluginExportGroup } from './PluginExportGroup';
import { WorkbenchMarketplaceGroup } from './WorkbenchMarketplaceGroup';
import styles from './WorkbenchStudioSection.module.css';

interface Props {
  wb: WorkbenchState;
  go?: (section: SettingsSection, tab?: SettingsTab) => void;
}

function formatPluginError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (code === 'PERMISSION_REQUIRED' || msg.includes('PERMISSION_REQUIRED')) {
    return t('ui.chat-settings.plugin-error-permission-required');
  }
  if (code === 'BAD_INPUT' || msg.includes('BAD_INPUT')) {
    return t('ui.chat-settings.plugin-error-bad-input');
  }
  if (code === 'NOT_FOUND' || msg.includes('NOT_FOUND')) {
    return t('ui.chat-settings.plugin-error-not-found');
  }
  if (code === 'UNAVAILABLE' || msg.includes('UNAVAILABLE')) {
    return t('ui.chat-settings.plugin-error-unavailable');
  }
  return t('ui.chat-settings.plugin-error-generic', msg);
}

function tierLabel(tier: InstalledPlugin['tier']): string {
  if (tier === 'native') return t('ui.chat-settings.plugin-tier-native');
  if (tier === 'sandboxed') return t('ui.chat-settings.plugin-tier-sandboxed');
  return t('ui.chat-settings.plugin-tier-safe');
}

function needsPermissionGrant(p: InstalledPlugin): boolean {
  if (p.tier === 'safe') return false;
  if (!p.grantedAt || p.grantedAt <= 0) return true;
  const granted = new Set(p.grantedPermissions ?? []);
  return (p.manifest.permissions ?? []).some((perm) => !granted.has(perm));
}

export const PluginsTab: React.FC<Props> = ({ wb, go }) => {
  const plugins = useSyncExternalStore(subscribePlugins, getInstalledPlugins);
  const locale = useLocale();
  const [errorMsg, setErrorMsg] = useState('');

  const installed = useMemo(() => new Map(plugins.map((p) => [p.id, p])), [plugins]);

  const localizedName = (p: InstalledPlugin) => {
    const lang = locale.startsWith('zh') ? 'zh' : 'en';
    return p.manifest.name[lang] || p.manifest.name.en || p.manifest.name.zh || p.id;
  };

  const handleReload = async (id: string) => {
    setErrorMsg('');
    try {
      await reloadPlugin(id);
    } catch (e) {
      setErrorMsg(formatPluginError(e));
    }
  };

  const handleToggleEnabled = async (p: InstalledPlugin, enabled: boolean) => {
    setErrorMsg('');
    try {
      if (enabled && needsPermissionGrant(p)) {
        const declared = p.manifest.permissions ?? [];
        const permsSummary =
          declared.length > 0
            ? declared.join(', ')
            : t('ui.chat-settings.plugin-no-declared-permissions');
        const confirmed = await confirmDialog({
          title: t('ui.chat-settings.plugin-grant-confirm-title'),
          message: t(
            'ui.chat-settings.plugin-grant-confirm-body',
            localizedName(p),
            tierLabel(p.tier),
            permsSummary,
          ),
          danger: p.tier === 'native',
        });
        if (!confirmed) return;
        await grantPlugin(p.id, declared);
      }
      await setPluginEnabled(p.id, enabled);
    } catch (e) {
      setErrorMsg(formatPluginError(e));
    }
  };

  const handleUninstall = async (p: InstalledPlugin) => {
    const ok = await confirmDialog({
      message: t('ui.chat-settings.plugin-uninstall-confirm', localizedName(p)),
      danger: true,
    });
    if (ok) await uninstallPlugin(p.id);
  };

  return (
    <div className={styles.cardList}>
      {errorMsg ? <p className={styles.errorText}>{errorMsg}</p> : null}

      {plugins
        .filter((p) => !p.builtin || p.id !== LIBRARY_ID)
        .map((p) => (
          <InstalledPluginCard
            key={p.id}
            plugin={p}
            name={localizedName(p)}
            tierText={tierLabel(p.tier)}
            onReload={(id) => void handleReload(id)}
            onToggleEnabled={(item, en) => void handleToggleEnabled(item, en)}
            onUninstall={(item) => void handleUninstall(item)}
          />
        ))}

      <WorkbenchMarketplaceGroup
        locale={locale}
        installed={installed}
        onError={setErrorMsg}
        formatError={formatPluginError}
        go={go}
      />
      <PluginExportGroup wb={wb} onError={setErrorMsg} formatError={formatPluginError} />
    </div>
  );
};
