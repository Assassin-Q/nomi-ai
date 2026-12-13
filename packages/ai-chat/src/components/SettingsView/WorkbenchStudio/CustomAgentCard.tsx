import { Badge, Button, Icon, IconButton, Input, Select, Switch, t } from '@nomi-ai/ui';
import { IconCheck, IconPlayerPlay, IconRotate2, IconTrash } from '@tabler/icons-react';
import React from 'react';

import type { CustomAgent, CustomAgentOutputStyle } from '../../../services/customAgents';

import { CodeEditorBox } from './CodeEditorBox';
import styles from './WorkbenchStudioSection.module.css';

interface CustomAgentCardProps {
  rawAgent: CustomAgent;
  agent: CustomAgent;
  isDirty: boolean;
  preview?: string;
  onPatch: (id: string, base: CustomAgent, patch: Partial<CustomAgent>) => void;
  onSave: (agent: CustomAgent) => void;
  onDiscard: (id: string) => void;
  onToggleEnabled: (raw: CustomAgent, enabled: boolean) => void;
  onDelete: (raw: CustomAgent) => void;
  onPreview: (agent: CustomAgent) => void;
}

export const CustomAgentCard: React.FC<CustomAgentCardProps> = ({
  rawAgent,
  agent,
  isDirty,
  preview,
  onPatch,
  onSave,
  onDiscard,
  onToggleEnabled,
  onDelete,
  onPreview,
}) => {
  const isPlugin = rawAgent.source.startsWith('plugin:');
  return (
    <div className={styles.card} data-testid={`custom-agent-card-${agent.id}`}>
      <div className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <span>{agent.name}</span>
          <Badge tone="neutral">{agent.id}</Badge>
          {isPlugin && <Badge tone="accent">{rawAgent.source}</Badge>}
          {isDirty && (
            <Badge tone="warning" data-testid={`custom-agent-dirty-${agent.id}`}>
              {t('ui.session-workspace.unsaved')}
            </Badge>
          )}
        </div>
        <div className={styles.rowGroup}>
          <Switch
            checked={agent.enabled}
            onChange={(enabled) => onToggleEnabled(rawAgent, enabled)}
            aria-label={agent.name}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onPreview(agent)}
            data-testid={`custom-agent-preview-${agent.id}`}
          >
            <Icon icon={IconPlayerPlay} size={14} />
            {t('ui.chat-settings.custom-agent-preview-prompt')}
          </Button>
          {!isPlugin && (
            <>
              {isDirty && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onDiscard(agent.id)}
                  data-testid={`custom-agent-discard-${agent.id}`}
                >
                  <Icon icon={IconRotate2} size={14} />
                  {t('ui.workbench.discard-changes')}
                </Button>
              )}
              <Button
                size="sm"
                variant={isDirty ? 'primary' : 'secondary'}
                disabled={!isDirty}
                onClick={() => onSave(agent)}
                data-testid={`custom-agent-save-${agent.id}`}
              >
                <Icon icon={IconCheck} size={14} />
                {t('ui.chat-settings.agent-save-action')}
              </Button>
              <IconButton
                icon={<Icon icon={IconTrash} size={14} />}
                label={t('ui.chat-settings.custom-agent-delete-confirm', agent.name)}
                size="sm"
                onClick={() => onDelete(rawAgent)}
              />
            </>
          )}
        </div>
      </div>

      <div className={styles.grid2}>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.chat-settings.custom-agent-name')}</span>
          <Input
            size="sm"
            value={agent.name}
            disabled={isPlugin}
            onChange={(e) => onPatch(agent.id, rawAgent, { name: e.target.value })}
          />
        </div>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('ui.chat-settings.custom-agent-prefix')}</span>
          <Input
            size="sm"
            value={agent.triggerPrefix ?? ''}
            disabled={isPlugin}
            onChange={(e) => onPatch(agent.id, rawAgent, { triggerPrefix: e.target.value })}
          />
        </div>
      </div>

      <div className={styles.grid2}>
        <div className={styles.field}>
          <span className={styles.fieldLabel}>
            {t('ui.chat-settings.custom-agent-output-style')}
          </span>
          <Select
            size="sm"
            value={agent.outputStyle}
            disabled={isPlugin}
            onChange={(e) =>
              onPatch(agent.id, rawAgent, {
                outputStyle: e.target.value as CustomAgentOutputStyle,
              })
            }
            options={[
              { value: 'concise', label: t('ui.chat-settings.custom-agent-style-concise') },
              { value: 'balanced', label: t('ui.chat-settings.custom-agent-style-balanced') },
              { value: 'detailed', label: t('ui.chat-settings.custom-agent-style-detailed') },
            ]}
          />
        </div>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>{t('ui.chat-settings.custom-agent-prompt')}</span>
        <CodeEditorBox
          syntax="prompt"
          value={agent.systemPrompt}
          disabled={isPlugin}
          ariaLabel={t('ui.chat-settings.custom-agent-prompt')}
          onChange={(systemPrompt) => onPatch(agent.id, rawAgent, { systemPrompt })}
        />
      </div>

      {preview && <pre className={styles.codeArea}>{preview}</pre>}
    </div>
  );
};
