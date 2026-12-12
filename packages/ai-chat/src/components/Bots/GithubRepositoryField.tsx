import { Button, FormField, Input, Select, t } from '@nomi-ai/ui';
import React, { useEffect, useState } from 'react';

import { api } from '../../services/api';

import styles from './Bots.module.css';

interface Props {
  source?: { id?: string; host: string; login: string };
  value: string;
  valid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}

export function GithubRepositoryField({ source, value, valid, disabled, onChange }: Props) {
  const { id, host, login } = source ?? {};
  const [manual, setManual] = useState(false);
  const [names, setNames] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'failed' | 'more' | 'done'>('loading');
  useEffect(() => {
    if (!host || !login) return;
    let stale = false;
    async function load() {
      if (!host || !login) return;
      try {
        const result = await api.connections.githubRepos({ id, host, login, page });
        if (stale) return;
        setNames((previous) => Array.from(new Set([...previous, ...result.names])));
        setStatus(result.hasMore ? 'more' : 'done');
      } catch {
        if (!stale) setStatus('failed');
      }
    }
    void load();
    return () => {
      stale = true;
    };
  }, [id, host, login, page, attempt]);
  const showInput = !source || manual || !names.length;
  const label = t('ui.bots.github-repo-placeholder');
  return (
    <div>
      <FormField
        label={label}
        hint={value.trim() && !valid ? t('ui.bots.auth-repo', host ?? 'github.com') : undefined}
      >
        {showInput ? (
          <Input
            size="sm"
            disabled={disabled}
            placeholder={label}
            aria-label={label}
            value={value}
            onChange={(e) => {
              setManual(true);
              onChange(e.target.value);
            }}
          />
        ) : (
          <Select
            size="sm"
            disabled={disabled}
            searchable
            aria-label={label}
            value={value}
            placeholder={t('ui.bots.repo-select')}
            options={names.map((name) => ({ value: name, label: name }))}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </FormField>
      {source && (
        <div className={styles.row}>
          {names.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              type="button"
              disabled={disabled}
              onClick={() => {
                if (manual && !names.includes(value)) onChange('');
                setManual(!manual);
              }}
            >
              {manual ? t('ui.bots.repo-select') : t('ui.bots.repo-other')}
            </Button>
          )}
          {status === 'loading' && (
            <span role="status" className={styles.muted}>
              {t('ui.bots.repo-loading')}
            </span>
          )}
          {status === 'failed' && (
            <span role="status" className={styles.muted}>
              {t('ui.bots.repo-error')}
            </span>
          )}
          {status === 'done' && !names.length && (
            <span role="status" className={styles.muted}>
              {t('ui.bots.repo-empty')}
            </span>
          )}
          {(status === 'more' || status === 'failed') && (
            <Button
              size="sm"
              variant="ghost"
              type="button"
              disabled={disabled}
              onClick={() => {
                setStatus('loading');
                if (status === 'failed') setAttempt((x) => x + 1);
                else setPage((p) => p + 1);
              }}
            >
              {status === 'failed' ? t('ui.models.detect-again') : t('ui.bots.repo-more')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
