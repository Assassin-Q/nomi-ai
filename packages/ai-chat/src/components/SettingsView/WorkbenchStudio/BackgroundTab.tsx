import { Button, Icon, Notice, SettingsGroup, Switch, t } from '@nomi-ai/ui';
import { IconPlus } from '@tabler/icons-react';
import React, { useSyncExternalStore } from 'react';

import { getInstalledPlugins, subscribePlugins } from '../../../services/plugins';
import {
  pickWorkbenchMedia,
  setWorkbenchBackground,
  setWorkbenchBackgroundDebounced,
  type WorkbenchBackgroundKind,
  type WorkbenchBackgroundLayer,
  type WorkbenchState,
} from '../../../services/workbench';
import { DynamicBackgroundLayers } from '../../ChatBackground/DynamicBackgroundLayers';

import {
  ADD_BG_LABELS,
  BackgroundLayerCard,
  createDefaultBackgroundLayer,
} from './BackgroundLayerCard';
import { ScopedBackgroundSection } from './ScopedBackgroundSection';
import styles from './WorkbenchStudioSection.module.css';

interface Props {
  wb: WorkbenchState;
}

const nextId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const BackgroundTab: React.FC<Props> = ({ wb }) => {
  const bg = wb.background;
  const plugins = useSyncExternalStore(subscribePlugins, getInstalledPlugins);
  const pluginHasBackground = plugins.some(
    (p) => p.enabled && !p.error && (p.manifest.contributes?.backgrounds?.length ?? 0) > 0,
  );

  const updateLayersImmediate = (layers: WorkbenchBackgroundLayer[]) => {
    void setWorkbenchBackground({ ...bg, layers });
  };

  const addLayer = (kind: WorkbenchBackgroundKind) => {
    const base = createDefaultBackgroundLayer(kind, bg.layers.length, nextId('bg'));
    void setWorkbenchBackground({ ...bg, enabled: true, layers: [...bg.layers, base] });
  };

  const patchLayerDebounced = (id: string, patch: Partial<WorkbenchBackgroundLayer>) => {
    setWorkbenchBackgroundDebounced({
      ...bg,
      layers: bg.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    });
  };

  const patchLayerImmediate = (id: string, patch: Partial<WorkbenchBackgroundLayer>) => {
    updateLayersImmediate(bg.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const moveLayer = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= bg.layers.length) return;
    const copy = [...bg.layers];
    const [item] = copy.splice(idx, 1);
    if (item) copy.splice(nextIdx, 0, item);
    updateLayersImmediate(copy);
  };

  const removeLayer = (id: string) => {
    updateLayersImmediate(bg.layers.filter((l) => l.id !== id));
  };

  const handlePickMedia = async (layer: WorkbenchBackgroundLayer) => {
    const kind = layer.kind === 'video' ? 'video' : 'image';
    const picked = await pickWorkbenchMedia(kind);
    if (picked) {
      patchLayerImmediate(layer.id, { src: picked.url, name: picked.name || layer.name });
    }
  };

  return (
    <div className={styles.cardList}>
      {pluginHasBackground && (
        <Notice tone="info" data-testid="workbench-plugin-bg-notice">
          {t('ui.workbench.plugin-bg-override-notice')}
        </Notice>
      )}

      <SettingsGroup
        title={t('ui.chat-settings.workbench-bg-compositor')}
        description={t('ui.chat-settings.workbench-bg-enable-desc')}
        actions={
          <Switch
            checked={bg.enabled}
            onChange={(enabled) => void setWorkbenchBackground({ ...bg, enabled })}
            aria-label={t('ui.chat-settings.workbench-bg-enable')}
          />
        }
      >
        <div className={styles.formStack}>
          {bg.layers.length > 0 && (
            <div className={styles.bgPreviewStage} data-testid="workbench-bg-live-preview">
              <span className={styles.bgPreviewBadge}>{t('ui.workbench.bg-live-preview')}</span>
              <DynamicBackgroundLayers layers={bg.layers} inline />
            </div>
          )}

          <div className={styles.rowGroup}>
            {(['image', 'video', 'shader', 'gradient', 'html'] as WorkbenchBackgroundKind[]).map(
              (kind) => (
                <Button key={kind} size="sm" variant="secondary" onClick={() => addLayer(kind)}>
                  <Icon icon={IconPlus} size={14} />
                  {t(ADD_BG_LABELS[kind])}
                </Button>
              ),
            )}
          </div>
        </div>
      </SettingsGroup>

      {bg.layers.map((layer, idx) => (
        <BackgroundLayerCard
          key={layer.id}
          layer={layer}
          idx={idx}
          total={bg.layers.length}
          onPatch={patchLayerDebounced}
          onPatchImmediate={patchLayerImmediate}
          onMove={moveLayer}
          onRemove={removeLayer}
          onPickMedia={(l) => void handlePickMedia(l)}
        />
      ))}

      <ScopedBackgroundSection bg={bg} nextId={nextId} />
    </div>
  );
};
