import { Button, Icon, Notice, t } from '@nomi-ai/ui';
import {
  IconArrowsMaximize,
  IconCheck,
  IconLayoutSidebarRight,
  IconRotate2,
} from '@tabler/icons-react';
import React, { useMemo, useSyncExternalStore } from 'react';

import { getWorkbenchState, subscribeWorkbench } from '../../../services/workbench';
import { SectionPage } from '../SectionPage';
import { SECTION_TABS, type SettingsSection, type SettingsTab, type StudioTab } from '../sections';
import { useSettingsDock } from '../SettingsDockContext';

import { BackgroundTab } from './BackgroundTab';
import { CssSnippetsTab } from './CssSnippetsTab';
import { LayoutTab } from './LayoutTab';
import { PluginsTab } from './PluginsTab';
import { useStudioDrafts } from './useStudioDrafts';
import styles from './WorkbenchStudioSection.module.css';

interface Props {
  tab: StudioTab;
  onTab: (tab: StudioTab) => void;
  go?: (section: SettingsSection, tab?: SettingsTab) => void;
}

export const WorkbenchStudioSection: React.FC<Props> = ({ tab, onTab, go }) => {
  const wb = useSyncExternalStore(subscribeWorkbench, getWorkbenchState);
  const dock = useSettingsDock();
  const drafts = useStudioDrafts(wb);

  const tabsWithDirty = useMemo(
    () =>
      SECTION_TABS.studio.map((item) => ({
        ...item,
        dirty: item.id === 'css' ? drafts.dirtyByTab.css : false,
      })),
    [drafts.dirtyByTab.css],
  );

  const dockAction = dock.canDock ? (
    <Button
      size="sm"
      variant={dock.docked ? 'primary' : 'secondary'}
      onClick={dock.toggleDocked}
      data-testid="workbench-dock-preview-btn"
    >
      <Icon icon={dock.docked ? IconArrowsMaximize : IconLayoutSidebarRight} size={14} />
      {dock.docked ? t('ui.workbench.exit-dock-preview') : t('ui.workbench.dock-preview')}
    </Button>
  ) : undefined;

  return (
    <SectionPage
      testId="workbench-studio-section"
      tabsLabel="ui.chat-settings.workbench-studio"
      tabs={tabsWithDirty}
      value={tab}
      onChange={onTab}
      actions={dockAction}
    >
      {(drafts.dirtyCssCount > 0 || drafts.saveAllError) && (
        <div className={styles.studioChrome}>
          {drafts.dirtyCssCount > 0 && (
            <Notice
              tone="warning"
              className={styles.unsavedBar}
              data-testid="workbench-unsaved-bar"
            >
              <span>{t('ui.workbench.unsaved-changes', String(drafts.dirtyCssCount))}</span>
              <div className={styles.rowGroup}>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={drafts.discardCssDrafts}
                  disabled={drafts.savingAll}
                  data-testid="workbench-discard-all-btn"
                >
                  <Icon icon={IconRotate2} size={14} />
                  {t('ui.workbench.discard-all')}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void drafts.saveCssDrafts()}
                  disabled={drafts.savingAll}
                  data-testid="workbench-save-all-btn"
                >
                  <Icon icon={IconCheck} size={14} />
                  {t('ui.workbench.save-all')}
                </Button>
              </div>
            </Notice>
          )}

          {drafts.saveAllError && <p className={styles.errorText}>{drafts.saveAllError}</p>}
        </div>
      )}

      {tab === 'layout' && <LayoutTab wb={wb} onSwitchTab={onTab} go={go} />}
      {tab === 'backgrounds' && <BackgroundTab wb={wb} />}
      {tab === 'css' && <CssSnippetsTab wb={wb} drafts={drafts} />}
      {tab === 'plugins' && <PluginsTab wb={wb} go={go} />}
    </SectionPage>
  );
};
