import { Icon, IconButton, Input, Select, Tooltip, t, type SelectOption } from '@nomi-ai/ui';
import { IconUpload } from '@tabler/icons-react';
import React, { useState } from 'react';

import { pickWorkbenchMedia, saveCssSnippet } from '../../../services/workbench';

import styles from './WorkbenchStudioSection.module.css';

interface FontPresetOption {
  labelKey:
    | 'ui.workbench.font-preset-default'
    | 'ui.workbench.font-preset-inter'
    | 'ui.workbench.font-preset-serif'
    | 'ui.workbench.font-preset-jetbrains'
    | 'ui.workbench.font-preset-fira'
    | 'ui.workbench.font-preset-cascadia';
  value: string;
}

const CUSTOM_FONT_OPTION = '__custom__';
const IMPORT_FONT_OPTION = '__import__';

const SANS_PRESETS: FontPresetOption[] = [
  { labelKey: 'ui.workbench.font-preset-default', value: '' },
  {
    labelKey: 'ui.workbench.font-preset-inter',
    value: 'Inter, "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  {
    labelKey: 'ui.workbench.font-preset-serif',
    value: 'Georgia, "Noto Serif SC", serif',
  },
];

const MONO_PRESETS: FontPresetOption[] = [
  { labelKey: 'ui.workbench.font-preset-default', value: '' },
  { labelKey: 'ui.workbench.font-preset-jetbrains', value: 'JetBrains Mono, monospace' },
  { labelKey: 'ui.workbench.font-preset-fira', value: 'Fira Code, monospace' },
  { labelKey: 'ui.workbench.font-preset-cascadia', value: 'Cascadia Code, monospace' },
];

interface FontSettingFieldProps {
  kind: 'sans' | 'mono';
  title: string;
  value: string;
  placeholder: string;
  className?: string;
  onChange: (next: string) => void;
  onImportedNotice?: (msg: string) => void;
}

function sanitizeFontName(rawName: string): string {
  const base = rawName
    .replace(/\.[^.]+$/, '')
    .replace(/["'\\;{}<>]/g, '')
    .trim();
  return base || 'CustomWorkbenchFont';
}

function formatFontLabel(raw: string): string {
  const first = raw
    .split(',')[0]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  return first || raw;
}

export const FontSettingField: React.FC<FontSettingFieldProps> = ({
  kind,
  title,
  value,
  placeholder,
  className,
  onChange,
  onImportedNotice,
}) => {
  const presets = kind === 'sans' ? SANS_PRESETS : MONO_PRESETS;
  const matchedPreset = presets.some((p) => p.value === value);
  const [customOpen, setCustomOpen] = useState(false);
  const hasUnlistedFont = !matchedPreset && Boolean(value.trim());

  const handleImportFont = async () => {
    const picked = await pickWorkbenchMedia('font');
    if (!picked) return;
    const fontName = sanitizeFontName(picked.name);
    const fallback = kind === 'sans' ? 'sans-serif' : 'monospace';
    const nextFamily = `"${fontName}", ${fallback}`;
    await saveCssSnippet({
      id: `wb-font-${kind}`,
      name: `Font · ${fontName}`,
      enabled: true,
      scope: 'global',
      priority: 5,
      code: `@font-face {\n  font-family: "${fontName}";\n  src: url("${picked.url}");\n  font-display: swap;\n}`,
    });
    onChange(nextFamily);
    onImportedNotice?.(t('ui.workbench.font-imported-notice', fontName));
  };

  const options: SelectOption[] = [
    ...presets.map((p) => ({ value: p.value, label: t(p.labelKey) })),
    ...(hasUnlistedFont && !customOpen ? [{ value, label: formatFontLabel(value) }] : []),
    {
      value: IMPORT_FONT_OPTION,
      label: t('ui.workbench.import-local-font'),
      icon: <Icon icon={IconUpload} size={14} />,
    },
    { value: CUSTOM_FONT_OPTION, label: t('ui.providers-schedule.custom') },
  ];

  return (
    <div className={className ?? styles.propRowStack}>
      <div className={styles.propRowMain}>
        <span className={styles.propLabel}>{title}</span>
        <Select
          size="sm"
          className={styles.propControl}
          aria-label={title}
          data-testid={`workbench-font-select-${kind}`}
          value={customOpen ? CUSTOM_FONT_OPTION : value}
          options={options}
          onChange={(e) => {
            const next = e.target.value;
            if (next === IMPORT_FONT_OPTION) {
              void handleImportFont();
            } else if (next === CUSTOM_FONT_OPTION) {
              setCustomOpen(true);
            } else {
              setCustomOpen(false);
              onChange(next);
            }
          }}
        />
      </div>
      {customOpen && (
        <div className={styles.propRowSub}>
          <div className={styles.propControl}>
            <Input
              size="sm"
              className={styles.flexInput}
              value={value}
              placeholder={placeholder}
              aria-label={title}
              data-testid={`workbench-font-input-${kind}`}
              onChange={(e) => {
                setCustomOpen(true);
                onChange(e.target.value);
              }}
            />
            <Tooltip content={t('ui.workbench.import-local-font')} placement="top-end">
              <IconButton
                size="sm"
                variant="secondary"
                icon={<Icon icon={IconUpload} size={14} />}
                label={t('ui.workbench.import-local-font')}
                onClick={() => void handleImportFont()}
                data-testid={`workbench-import-font-${kind}`}
              />
            </Tooltip>
          </div>
        </div>
      )}
    </div>
  );
};
