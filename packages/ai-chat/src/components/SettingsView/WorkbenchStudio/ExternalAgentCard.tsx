import { Badge, Button, Icon, IconButton, Input, Select, SettingRow, Switch, t } from '@nomi-ai/ui';
import { IconCheck, IconPlayerPlay, IconRotate2, IconTrash } from '@tabler/icons-react';
import React, { useState } from 'react';

import type {
  ExternalAgentDriver,
  ExternalAgentProbeResult,
  ExternalAgentProtocol,
} from '../../../services/extAgents';

import styles from './WorkbenchStudioSection.module.css';

interface ExternalAgentCardProps {
  rawDriver: ExternalAgentDriver;
  driver: ExternalAgentDriver;
  isDirty: boolean;
  probe?: ExternalAgentProbeResult;
  onPatch: (id: string, base: ExternalAgentDriver, patch: Partial<ExternalAgentDriver>) => void;
  onSave: (driver: ExternalAgentDriver) => void;
  onDiscard: (id: string) => void;
  onToggleEnabled: (raw: ExternalAgentDriver, enabled: boolean) => void;
  onDelete: (raw: ExternalAgentDriver) => void;
  onProbe: (driver: ExternalAgentDriver) => void;
}

export const ExternalAgentCard: React.FC<ExternalAgentCardProps> = ({
  rawDriver,
  driver,
  isDirty,
  probe,
  onPatch,
  onSave,
  onDiscard,
  onToggleEnabled,
  onDelete,
  onProbe,
}) => {
  const isPlugin = rawDriver.source.startsWith('plugin:');
  const isHttp = driver.protocol === 'http-openai' || driver.protocol === 'http-sse';

  const rawArgsText = (rawDriver.args ?? []).join(', ');
  const [prevRawArgs, setPrevRawArgs] = useState(rawArgsText);
  const [argsText, setArgsText] = useState(rawArgsText);

  if (rawArgsText !== prevRawArgs) {
    setPrevRawArgs(rawArgsText);
    setArgsText((driver.args ?? []).join(', '));
  }

  const handleArgsChange = (nextRaw: string) => {
    setArgsText(nextRaw);
    const parsed = nextRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onPatch(driver.id, rawDriver, { args: parsed });
  };

  const handleDiscard = () => {
    setArgsText(rawArgsText);
    onDiscard(driver.id);
  };

  return (
    <div className={styles.card} data-testid={`ext-driver-card-${driver.id}`}>
      <div className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <span>{driver.name}</span>
          <Badge tone="neutral">{driver.protocol}</Badge>
          {isPlugin && <Badge tone="accent">{rawDriver.source}</Badge>}
          {isDirty && (
            <Badge tone="warning" data-testid={`ext-driver-dirty-${driver.id}`}>
              {t('ui.session-workspace.unsaved')}
            </Badge>
          )}
        </div>
        <div className={styles.rowGroup}>
          <Switch
            checked={driver.enabled}
            onChange={(enabled) => onToggleEnabled(rawDriver, enabled)}
            aria-label={driver.name}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onProbe(driver)}
            data-testid={`ext-driver-probe-${driver.id}`}
          >
            <Icon icon={IconPlayerPlay} size={14} />
            {t('ui.chat-settings.ext-agent-probe')}
          </Button>
          {!isPlugin && (
            <>
              {isDirty && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleDiscard}
                  data-testid={`ext-driver-discard-${driver.id}`}
                >
                  <Icon icon={IconRotate2} size={14} />
                  {t('ui.workbench.discard-changes')}
                </Button>
              )}
              <Button
                size="sm"
                variant={isDirty ? 'primary' : 'secondary'}
                disabled={!isDirty}
                onClick={() => onSave(driver)}
                data-testid={`ext-driver-save-${driver.id}`}
              >
                <Icon icon={IconCheck} size={14} />
                {t('ui.chat-settings.agent-save-action')}
              </Button>
              <IconButton
                icon={<Icon icon={IconTrash} size={14} />}
                label={t('ui.chat-settings.ext-agent-delete-confirm', driver.name)}
                size="sm"
                onClick={() => onDelete(rawDriver)}
              />
            </>
          )}
        </div>
      </div>

      <div className={styles.grid2}>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.chat-settings.ext-agent-name')}</span>
          <Input
            size="sm"
            value={driver.name}
            disabled={isPlugin}
            onChange={(e) => onPatch(driver.id, rawDriver, { name: e.target.value })}
          />
        </div>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.chat-settings.ext-agent-protocol')}</span>
          <Select
            size="sm"
            value={driver.protocol}
            disabled={isPlugin}
            onChange={(e) =>
              onPatch(driver.id, rawDriver, {
                protocol: e.target.value as ExternalAgentProtocol,
              })
            }
            options={[
              { value: 'acp', label: t('ui.chat-settings.ext-agent-protocol-acp') },
              {
                value: 'stream-json',
                label: t('ui.chat-settings.ext-agent-protocol-stream-json'),
              },
              { value: 'exec', label: t('ui.chat-settings.ext-agent-protocol-exec') },
              {
                value: 'http-openai',
                label: t('ui.chat-settings.ext-agent-protocol-http-openai'),
              },
              { value: 'http-sse', label: t('ui.chat-settings.ext-agent-protocol-http-sse') },
            ]}
          />
        </div>
      </div>

      {isHttp ? (
        <>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('ui.chat-settings.ext-agent-endpoint')}</span>
            <Input
              size="sm"
              value={driver.endpoint ?? ''}
              disabled={isPlugin}
              onChange={(e) => onPatch(driver.id, rawDriver, { endpoint: e.target.value })}
            />
          </div>
          <SettingRow title={t('ui.chat-settings.ext-agent-allow-loopback')}>
            <Switch
              checked={driver.allowLoopback}
              disabled={isPlugin}
              onChange={(allowLoopback) => onPatch(driver.id, rawDriver, { allowLoopback })}
              aria-label={t('ui.chat-settings.ext-agent-allow-loopback')}
            />
          </SettingRow>
        </>
      ) : (
        <div className={styles.grid2}>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('ui.chat-settings.ext-agent-command')}</span>
            <Input
              size="sm"
              value={driver.command ?? ''}
              disabled={isPlugin}
              onChange={(e) => onPatch(driver.id, rawDriver, { command: e.target.value })}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('ui.chat-settings.ext-agent-args')}</span>
            <Input
              size="sm"
              value={argsText}
              disabled={isPlugin}
              data-testid={`ext-driver-args-${driver.id}`}
              onChange={(e) => handleArgsChange(e.target.value)}
            />
          </div>
        </div>
      )}

      {probe && (
        <div className={probe.available ? styles.cardSub : styles.errorText}>
          {probe.available
            ? t('ui.chat-settings.ext-agent-probe-ok', String(probe.latencyMs))
            : t(
                'ui.chat-settings.ext-agent-probe-fail',
                probe.error ?? t('ui.voice-mascot.unknown-error'),
              )}
        </div>
      )}
    </div>
  );
};
