import { Badge, Button, Icon, IconButton, Input, Select, Switch, t } from '@nomi-ai/ui';
import { IconCheck, IconPlus, IconRotate2, IconTrash } from '@tabler/icons-react';
import React, { useRef } from 'react';

import {
  deleteCssSnippet,
  saveCssSnippet,
  type WorkbenchCssScope,
  type WorkbenchCssSnippet,
  type WorkbenchState,
} from '../../../services/workbench';

import { CodeEditorBox, type CodeEditorBoxHandle } from './CodeEditorBox';
import { useStudioDrafts, type StudioDraftsController } from './useStudioDrafts';
import styles from './WorkbenchStudioSection.module.css';

interface Props {
  wb: WorkbenchState;
  drafts?: StudioDraftsController;
}

const SEMANTIC_SELECTORS = [
  '[data-nomi-part="workbench"]',
  '[data-nomi-part="sidebar"]',
  '[data-nomi-part="titlebar"]',
  '[data-nomi-part="workspace-card"]',
  '[data-nomi-part="panes"]',
  '[data-nomi-part="composer"]',
  '[data-nomi-part="side-workspace"]',
  '[data-nomi-part="message-user"]',
  '[data-nomi-part="user-bubble"]',
  '[data-nomi-part="message-assistant"]',
];

const CssSnippetsTabInner: React.FC<{ wb: WorkbenchState; drafts: StudioDraftsController }> = ({
  wb,
  drafts,
}) => {
  const editorRefs = useRef<Record<string, CodeEditorBoxHandle | null>>({});

  const handleAdd = () => {
    void saveCssSnippet({
      id: `css-${Date.now().toString(36)}`,
      name: `Custom Snippet ${wb.cssSnippets.length + 1}`,
      enabled: true,
      scope: 'chat',
      priority: (wb.cssSnippets.length + 1) * 10,
      code: `[data-nomi-part="workspace-card"] {\n  /* Your unrestricted CSS */\n}`,
    });
  };

  const handleToggleEnabled = async (item: WorkbenchCssSnippet, enabled: boolean) => {
    const dirty = drafts.isCssDirty(item.id);
    const cur = drafts.getCss(item);
    await saveCssSnippet({ ...item, enabled });
    if (dirty) {
      drafts.patchCss({ ...item, enabled }, { ...cur, enabled });
    }
  };

  return (
    <div className={styles.cardList}>
      <div className={styles.toolbar}>
        <span className={styles.cardSub}>{t('ui.chat-settings.workbench-css-hint')}</span>
        <Button size="sm" variant="primary" onClick={handleAdd} data-testid="workbench-css-add-btn">
          <Icon icon={IconPlus} size={14} />
          {t('ui.chat-settings.workbench-css-add')}
        </Button>
      </div>

      {wb.cssSnippets.map((item) => {
        const cur = drafts.getCss(item);
        const dirty = drafts.isCssDirty(item.id);
        return (
          <div key={item.id} className={styles.card} data-testid={`workbench-css-${item.id}`}>
            <div className={styles.cardHeader}>
              <div className={styles.rowGroup}>
                <Input
                  size="sm"
                  className={styles.compactNameInput}
                  value={cur.name}
                  aria-label={t('ui.chat-settings.workbench-css-name')}
                  onChange={(e) => drafts.patchCss(item, { name: e.target.value })}
                />
                <Select
                  size="sm"
                  className={styles.compactSelect}
                  aria-label={t('ui.chat-settings.workbench-css-scope')}
                  value={cur.scope}
                  options={[
                    { value: 'chat', label: 'chat' },
                    { value: 'global', label: 'global' },
                    { value: 'mascot', label: 'mascot' },
                  ]}
                  onChange={(e) =>
                    drafts.patchCss(item, { scope: e.target.value as WorkbenchCssScope })
                  }
                />
                {dirty && (
                  <Badge tone="warning" data-testid={`workbench-css-dirty-${item.id}`}>
                    {t('ui.session-workspace.unsaved')}
                  </Badge>
                )}
              </div>
              <div className={styles.rowGroup}>
                <Switch
                  checked={cur.enabled}
                  onChange={(enabled) => void handleToggleEnabled(item, enabled)}
                  aria-label={t('ui.chat-settings.workbench-css-enable')}
                />
                {dirty && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => drafts.discardCss(item.id)}
                    data-testid={`workbench-css-discard-${item.id}`}
                  >
                    <Icon icon={IconRotate2} size={14} />
                    {t('ui.workbench.discard-changes')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={dirty ? 'primary' : 'secondary'}
                  disabled={!dirty}
                  onClick={() => void drafts.saveCss(cur)}
                  data-testid={`workbench-css-save-${item.id}`}
                >
                  <Icon icon={IconCheck} size={14} />
                  {t('ui.foundation.save')}
                </Button>
                <IconButton
                  icon={<Icon icon={IconTrash} size={14} />}
                  label={t('ui.foundation.delete')}
                  size="sm"
                  onClick={() => void deleteCssSnippet(item.id)}
                />
              </div>
            </div>

            <div className={styles.chipRow}>
              {SEMANTIC_SELECTORS.map((sel) => (
                <button
                  key={sel}
                  type="button"
                  className={styles.chip}
                  onClick={() => editorRefs.current[item.id]?.insertAtCursor(`${sel} {\n  \n}`)}
                >
                  {sel}
                </button>
              ))}
            </div>

            <CodeEditorBox
              ref={(handle) => {
                editorRefs.current[item.id] = handle;
              }}
              syntax="css"
              value={cur.code}
              ariaLabel={t('ui.chat-settings.workbench-css-code')}
              testId={`workbench-css-code-${item.id}`}
              onChange={(code) => drafts.patchCss(item, { code })}
            />
          </div>
        );
      })}
    </div>
  );
};

const StandaloneCssSnippetsTab: React.FC<{ wb: WorkbenchState }> = ({ wb }) => {
  const drafts = useStudioDrafts(wb);
  return <CssSnippetsTabInner wb={wb} drafts={drafts} />;
};

export const CssSnippetsTab: React.FC<Props> = ({ wb, drafts }) =>
  drafts ? <CssSnippetsTabInner wb={wb} drafts={drafts} /> : <StandaloneCssSnippetsTab wb={wb} />;
