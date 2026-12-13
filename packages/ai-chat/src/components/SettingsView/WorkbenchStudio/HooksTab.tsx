import { Badge, Button, Icon, Input, Notice, Select, SettingsGroup, t } from '@nomi-ai/ui';
import { IconCheck, IconPlayerPlay, IconPlus, IconRotate2 } from '@tabler/icons-react';
import React, { useState } from 'react';

import {
  HOOK_EVENTS,
  deleteHookRule,
  dispatchHookDryRun,
  saveHookRule,
  type HookDispatchTrace,
  type HookEventName,
  type HookRule,
} from '../../../services/hooks';
import { confirmDialog } from '../../ConfirmDialog';

import { HookRuleCard } from './HookRuleCard';
import { useStudioDrafts, type StudioDraftsController } from './useStudioDrafts';
import styles from './WorkbenchStudioSection.module.css';

interface Props {
  drafts?: StudioDraftsController;
}

function stepTone(status: string): 'success' | 'neutral' | 'danger' | 'warning' {
  if (status === 'applied') return 'success';
  if (status === 'blocked') return 'warning';
  if (status === 'error') return 'danger';
  return 'neutral';
}

const HooksTabInner: React.FC<{ drafts: StudioDraftsController }> = ({ drafts }) => {
  const { hooks: rules } = drafts;
  const [errorMsg, setErrorMsg] = useState('');
  const [testEvent, setTestEvent] = useState<HookEventName>('prompt:beforeBuild');
  const [testText, setTestText] = useState(() => t('ui.chat-settings.hook-dryrun-default-input'));
  const [trace, setTrace] = useState<HookDispatchTrace | null>(null);

  const handleSave = async (rule: HookRule) => {
    setErrorMsg('');
    try {
      await drafts.saveHook(rule);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleToggleEnabled = async (raw: HookRule, enabled: boolean) => {
    setErrorMsg('');
    const dirty = drafts.isHookDirty(raw.id);
    const cur = drafts.getHook(raw);
    try {
      await saveHookRule({ ...raw, enabled });
      if (dirty) {
        drafts.patchHook(raw.id, { ...raw, enabled }, { ...cur, enabled });
      }
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleCreate = async () => {
    const suffix = Date.now().toString(36).slice(-4);
    await handleSave({
      id: `hook-${suffix}`,
      name: t('ui.chat-settings.hook-default-name', suffix),
      source: 'user',
      enabled: true,
      event: 'prompt:beforeBuild',
      runtime: 'declarative',
      priority: 50,
      timeoutMs: 3000,
      allowLoopback: false,
      action: 'prepend',
      value: '[HOOK] ',
      updatedAt: 0,
    });
  };

  const handleDelete = async (rule: HookRule) => {
    const ok = await confirmDialog({
      message: t('ui.chat-settings.hook-delete-confirm', rule.name),
      danger: true,
    });
    if (!ok) return;
    setErrorMsg('');
    try {
      await deleteHookRule(rule.id);
      drafts.discardHook(rule.id);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleDryRun = async () => {
    setErrorMsg('');
    try {
      await drafts.saveDirtyHooks();
      const res = await dispatchHookDryRun(testEvent, { text: testText });
      setTrace(res);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  return (
    <div className={styles.root} data-testid="ext-hooks-tab">
      {drafts.dirtyHookCount > 0 && (
        <Notice tone="warning" className={styles.unsavedBar} data-testid="workbench-unsaved-bar">
          <span>{t('ui.workbench.unsaved-changes', String(drafts.dirtyHookCount))}</span>
          <div className={styles.rowGroup}>
            <Button
              size="sm"
              variant="ghost"
              onClick={drafts.discardHookDrafts}
              disabled={drafts.savingAll}
              data-testid="workbench-discard-all-btn"
            >
              <Icon icon={IconRotate2} size={14} />
              {t('ui.workbench.discard-all')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => void drafts.saveDirtyHooks().catch(() => undefined)}
              disabled={drafts.savingAll}
              data-testid="workbench-save-all-btn"
            >
              <Icon icon={IconCheck} size={14} />
              {t('ui.workbench.save-all')}
            </Button>
          </div>
        </Notice>
      )}

      {(errorMsg || drafts.saveAllError) && (
        <div className={styles.errorText}>{errorMsg || drafts.saveAllError}</div>
      )}

      <SettingsGroup
        title={t('ui.chat-settings.hooks-rules-title')}
        description={t('ui.chat-settings.hooks-rules-desc')}
        actions={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void handleCreate()}
            data-testid="hook-add-btn"
          >
            <Icon icon={IconPlus} size={14} />
            {t('ui.chat-settings.hook-add')}
          </Button>
        }
      >
        <div className={styles.cardList}>
          {rules.length === 0 && (
            <div className={styles.cardSub}>{t('ui.chat-settings.hook-empty')}</div>
          )}
          {rules.map((raw) => (
            <HookRuleCard
              key={raw.id}
              raw={raw}
              rule={drafts.getHook(raw)}
              isDirty={drafts.isHookDirty(raw.id)}
              onPatch={drafts.patchHook}
              onSave={(rule) => void handleSave(rule)}
              onDiscard={drafts.discardHook}
              onToggleEnabled={(r, en) => void handleToggleEnabled(r, en)}
              onDelete={(rule) => void handleDelete(rule)}
            />
          ))}
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t('ui.chat-settings.hook-dryrun-title')}
        description={t('ui.chat-settings.hook-dryrun-desc')}
        actions={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void handleDryRun()}
            data-testid="hook-dryrun-btn"
          >
            <Icon icon={IconPlayerPlay} size={14} />
            {t('ui.chat-settings.hook-dryrun-run')}
          </Button>
        }
      >
        <div className={styles.grid2}>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('ui.chat-settings.hook-event')}</span>
            <Select
              size="sm"
              value={testEvent}
              onChange={(e) => setTestEvent(e.target.value as HookEventName)}
              options={HOOK_EVENTS.map((ev) => ({ value: ev, label: ev }))}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('ui.chat-settings.hook-dryrun-input')}</span>
            <Input size="sm" value={testText} onChange={(e) => setTestText(e.target.value)} />
          </div>
        </div>
        {trace && (
          <div className={styles.card} data-testid="hook-dryrun-trace">
            {trace.blocked && (
              <div className={styles.errorText}>
                {t('ui.chat-settings.hook-dryrun-blocked', trace.blockReason ?? '')}
              </div>
            )}
            <div className={styles.field}>
              <span className={styles.fieldLabel}>{t('ui.workbench.hook-dryrun-steps-title')}</span>
              {trace.steps.length === 0 ? (
                <span className={styles.cardSub}>{t('ui.workbench.hook-dryrun-no-match')}</span>
              ) : (
                <div className={styles.stepList}>
                  {trace.steps.map((st, idx) => (
                    <div key={`${st.hookId}-${idx}`} className={styles.stepRow}>
                      <strong>{st.hookName}</strong>
                      <Badge tone={stepTone(st.status)}>{st.status}</Badge>
                      <span className={styles.cardSub}>{st.durationMs}ms</span>
                      {st.error && <span className={styles.errorText}>{st.error}</span>}
                    </div>
                  ))}
                </div>
              )}
              {typeof trace.payload?.text === 'string' && (
                <div className={styles.cardSub}>
                  {t('ui.workbench.hook-dryrun-final-output', trace.payload.text)}
                </div>
              )}
            </div>
            <pre className={styles.codeArea}>{JSON.stringify(trace, null, 2)}</pre>
          </div>
        )}
      </SettingsGroup>
    </div>
  );
};

const StandaloneHooksTab: React.FC = () => {
  const drafts = useStudioDrafts();
  return <HooksTabInner drafts={drafts} />;
};

export const HooksTab: React.FC<Props> = ({ drafts }) =>
  drafts ? <HooksTabInner drafts={drafts} /> : <StandaloneHooksTab />;
