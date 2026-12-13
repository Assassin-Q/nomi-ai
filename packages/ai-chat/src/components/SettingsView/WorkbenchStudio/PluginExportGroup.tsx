import {
  Button,
  Checkbox,
  Icon,
  Input,
  Notice,
  SettingRow,
  SettingsGroup,
  customThemeName,
  getLocale,
  t,
  type CustomThemeDef,
} from '@nomi-ai/ui';
import { IconPackageExport } from '@tabler/icons-react';
import React, { useEffect, useState } from 'react';

import { listCustomThemes } from '../../../services/customThemes';
import { exportPluginBundle } from '../../../services/plugins';
import type { WorkbenchState } from '../../../services/workbench';

import styles from './WorkbenchStudioSection.module.css';

interface PluginExportGroupProps {
  wb: WorkbenchState;
  onError: (msg: string) => void;
  formatError: (err: unknown) => string;
}

const VALID_PLUGIN_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;

export const PluginExportGroup: React.FC<PluginExportGroupProps> = ({
  wb,
  onError,
  formatError,
}) => {
  const locale = getLocale();
  const [exportId, setExportId] = useState('studio.my-workbench');
  const [exportVersion, setExportVersion] = useState('1.0.0');
  const [exportName, setExportName] = useState(() =>
    t('ui.chat-settings.plugin-export-default-name'),
  );
  const [exportAuthor, setExportAuthor] = useState('');
  const [exportSuccess, setExportSuccess] = useState('');
  const [customThemes, setCustomThemes] = useState<CustomThemeDef[]>([]);

  const [selectedLayouts, setSelectedLayouts] = useState<Record<string, boolean>>(() => ({
    [wb.layout.activePresetId]: true,
  }));
  const [selectedSnippets, setSelectedSnippets] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(wb.cssSnippets.filter((s) => s.enabled).map((s) => [s.id, true])),
  );
  const [includeBg, setIncludeBg] = useState(
    () => wb.background.enabled && wb.background.layers.length > 0,
  );
  const [selectedThemes, setSelectedThemes] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let cancelled = false;
    void listCustomThemes()
      .then((list) => {
        if (!cancelled) setCustomThemes(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const trimmedId = exportId.trim();
  const idValid = VALID_PLUGIN_ID.test(trimmedId);

  const toggleRecord = (
    setter: React.Dispatch<React.SetStateAction<Record<string, boolean>>>,
    id: string,
    checked: boolean,
  ) => {
    setter((prev) => ({ ...prev, [id]: checked }));
  };

  const handleExport = async () => {
    if (!idValid) return;
    onError('');
    setExportSuccess('');
    const includeLayoutPresetIds = wb.layout.presets
      .filter((p) => Boolean(selectedLayouts[p.id]))
      .map((p) => p.id);
    const includeCssSnippetIds = wb.cssSnippets
      .filter((s) => Boolean(selectedSnippets[s.id]))
      .map((s) => s.id);
    const includeCustomThemeIds = customThemes
      .filter((th) => Boolean(selectedThemes[th.id]))
      .map((th) => th.id);

    try {
      const saved = await exportPluginBundle({
        id: trimmedId,
        version: exportVersion.trim() || '1.0.0',
        name: { zh: exportName.trim(), en: exportName.trim() },
        ...(exportAuthor.trim() ? { author: exportAuthor.trim() } : {}),
        includeCssSnippetIds,
        includeBackground: includeBg,
        includeLayoutPresetIds,
        ...(includeCustomThemeIds.length > 0 ? { includeCustomThemeIds } : {}),
      });
      if (saved) setExportSuccess(saved);
    } catch (e) {
      onError(formatError(e));
    }
  };

  return (
    <SettingsGroup title={t('ui.chat-settings.plugin-export-bundle')}>
      <div className={styles.compactGrid2}>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.chat-settings.plugin-export-id')}</span>
          <Input
            size="sm"
            value={exportId}
            aria-label={t('ui.chat-settings.plugin-export-id')}
            data-testid="plugin-export-id-input"
            onChange={(e) => setExportId(e.target.value)}
          />
          {!idValid && (
            <span className={styles.errorText}>{t('ui.workbench.export-id-invalid')}</span>
          )}
        </div>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.workbench.export-version')}</span>
          <Input
            size="sm"
            value={exportVersion}
            aria-label={t('ui.workbench.export-version')}
            data-testid="plugin-export-version-input"
            onChange={(e) => setExportVersion(e.target.value)}
          />
        </div>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.chat-settings.plugin-export-name')}</span>
          <Input
            size="sm"
            value={exportName}
            aria-label={t('ui.chat-settings.plugin-export-name')}
            onChange={(e) => setExportName(e.target.value)}
          />
        </div>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.chat-settings.plugin-export-author')}</span>
          <Input
            size="sm"
            value={exportAuthor}
            aria-label={t('ui.chat-settings.plugin-export-author')}
            onChange={(e) => setExportAuthor(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.checklistSection} data-testid="plugin-export-checklist">
        <span className={styles.fieldLabel}>{t('ui.workbench.export-contents-title')}</span>

        <div className={styles.field}>
          <span className={styles.cardSub}>{t('ui.workbench.export-layouts-group')}</span>
          <div className={styles.checklistGrid}>
            {wb.layout.presets.map((p) => (
              <label key={p.id} className={styles.rowGroup}>
                <Checkbox
                  checked={Boolean(selectedLayouts[p.id])}
                  onChange={(e) => toggleRecord(setSelectedLayouts, p.id, e.target.checked)}
                  data-testid={`export-check-layout-${p.id}`}
                />
                <span className={styles.cardSub}>{p.name}</span>
              </label>
            ))}
          </div>
        </div>

        <label className={styles.rowGroup}>
          <Checkbox
            checked={includeBg}
            onChange={(e) => setIncludeBg(e.target.checked)}
            data-testid="export-check-bg"
          />
          <span className={styles.cardSub}>
            {t('ui.workbench.export-include-bg', String(wb.background.layers.length))}
          </span>
        </label>

        {wb.cssSnippets.length > 0 && (
          <div className={styles.field}>
            <span className={styles.cardSub}>{t('ui.workbench.export-css-group')}</span>
            <div className={styles.checklistGrid}>
              {wb.cssSnippets.map((s) => (
                <label key={s.id} className={styles.rowGroup}>
                  <Checkbox
                    checked={Boolean(selectedSnippets[s.id])}
                    onChange={(e) => toggleRecord(setSelectedSnippets, s.id, e.target.checked)}
                    data-testid={`export-check-css-${s.id}`}
                  />
                  <span className={styles.cardSub}>{s.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {customThemes.length > 0 && (
          <div className={styles.field}>
            <span className={styles.cardSub}>{t('ui.workbench.export-themes-group')}</span>
            <div className={styles.checklistGrid}>
              {customThemes.map((th) => (
                <label key={th.id} className={styles.rowGroup}>
                  <Checkbox
                    checked={Boolean(selectedThemes[th.id])}
                    onChange={(e) => toggleRecord(setSelectedThemes, th.id, e.target.checked)}
                    data-testid={`export-check-theme-${th.id}`}
                  />
                  <span className={styles.cardSub}>{customThemeName(th, locale)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      <SettingRow
        title={t('ui.chat-settings.plugin-export-action')}
        description={t('ui.chat-settings.plugin-export-desc')}
      >
        <Button
          size="sm"
          variant="primary"
          disabled={!idValid}
          onClick={() => void handleExport()}
          data-testid="plugin-export-submit"
        >
          <Icon icon={IconPackageExport} size={14} />
          {t('ui.chat-settings.plugin-export-button')}
        </Button>
      </SettingRow>

      {exportSuccess && (
        <Notice tone="success" data-testid="plugin-export-success">
          {t('ui.workbench.export-success-path', exportSuccess)}
        </Notice>
      )}
    </SettingsGroup>
  );
};
