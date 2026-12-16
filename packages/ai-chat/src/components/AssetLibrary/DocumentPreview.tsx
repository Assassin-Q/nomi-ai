import { Button, Select, t } from '@nomi-ai/ui';
import React, { useEffect, useMemo, useState } from 'react';

import { useLibrary } from '../../contexts/ArtifactLibrary';
import { api } from '../../services/api';
import {
  acceptStudioRevision,
  listStudioRevisions,
  subscribeStudioDocChanged,
  type StudioDocView,
} from '../../services/studio';
import { diffStrings } from '../../utils/lineDiff';
import { DiffView } from '../Conversation/DiffView';
import { Markdown } from '../Conversation/Markdown';

import styles from './Documents.module.css';

type Snapshot = {
  current: StudioDocView;
  prior?: StudioDocView | null;
  latest: number;
  versions: number[];
};

export function DocumentPreview({
  docId,
  version,
  fromVersion,
  onBack,
}: {
  docId: string;
  version?: number;
  fromVersion?: number;
  onBack: () => void;
}) {
  const library = useLibrary();
  const [chosen, setChosen] = useState(version);
  const [compare, setCompare] = useState(fromVersion);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let seq = 0;
    async function load() {
      const request = ++seq;
      const read = (v?: number) =>
        api.studio.getDoc({ docId, includePayloads: true, ...(v ? { version: v } : {}) });
      try {
        const [head, revisions] = await Promise.all([read(), listStudioRevisions(docId)]);
        const latest = head.document.contentVersion ?? 1;
        const versions = Array.from(
          new Set([
            latest,
            ...revisions.map((r) => r.contentVersion).filter((v): v is number => !!v),
          ]),
        ).sort((a, b) => b - a);
        const current = chosen && chosen !== latest ? await read(chosen) : head;
        const prior = compare ? await read(compare).catch(() => null) : undefined;
        if (request !== seq) return;
        setSnapshot({ latest, current, prior, versions });
        setError('');
        setMissing(false);
      } catch {
        if (request !== seq) return;
        setSnapshot(undefined);
        setMissing(!!chosen);
        setError(t(chosen ? 'ui.media.artifact-expired' : 'ui.media.artifact-load-failed'));
      }
    }
    void load();
    const off = subscribeStudioDocChanged((ev) => {
      if (ev.docId === docId) void load();
    });
    return () => {
      seq++;
      off();
    };
  }, [docId, chosen, compare, retry]);
  const doc = snapshot?.current.document;
  const body = snapshot?.current.payloads?.body;
  const before = snapshot?.prior?.payloads?.body;
  const diff = useMemo(
    () => (before !== undefined && body !== undefined ? diffStrings(before, body) : null),
    [before, body],
  );
  const current = doc?.contentVersion;
  const latest = !!snapshot && current === snapshot.latest;
  const select = (value?: number) => {
    setChosen(value);
    setCompare(undefined);
    setSnapshot(undefined);
    setError('');
  };
  return (
    <section className={styles.preview} data-testid="document-preview">
      <header className={styles.row}>
        <Button size="sm" variant="ghost" onClick={onBack}>
          {t('ui.session-workspace.artifacts-back')}
        </Button>
        <strong className={styles.title} title={doc?.title}>
          {doc?.title}
        </strong>
        {snapshot && (
          <Select
            size="sm"
            value={String(current)}
            aria-label={t('ui.session-workspace.artifacts-revisions')}
            options={snapshot.versions.map((v) => ({ value: String(v), label: 'v' + v }))}
            onChange={(e) => select(Number(e.target.value))}
          />
        )}
        {((snapshot && !latest) || missing) && (
          <Button size="sm" onClick={() => select()}>
            {t('ui.media.artifact-latest')}
          </Button>
        )}
      </header>
      {error && (
        <div role="alert">
          {error}{' '}
          <Button size="sm" onClick={() => setRetry((r) => r + 1)}>
            {t('ui.mascot-theme.retry')}
          </Button>
        </div>
      )}
      {doc && current && snapshot && (
        <>
          <div className={styles.row}>
            {library?.enabled && (
              <>
                <Button size="sm" onClick={() => library.attach(doc, 'reference')}>
                  {t('ui.media.artifact-reference')}
                </Button>
                {latest && (
                  <Button size="sm" variant="primary" onClick={() => library.attach(doc, 'edit')}>
                    {t('ui.chat-settings.keep-editing')}
                  </Button>
                )}
                <Button size="sm" onClick={() => library.attach(doc, 'derive')}>
                  {t('ui.media.artifact-derive')}
                </Button>
              </>
            )}
            {current > 1 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setCompare(compare ? undefined : current - 1)}
              >
                {t(compare ? 'ui.media.artifact-body' : 'ui.media.artifact-changes')}
              </Button>
            )}
            {compare && (
              <Select
                size="sm"
                aria-label={t('ui.media.artifact-compare')}
                value={String(compare)}
                options={snapshot.versions
                  .filter((v) => v < current)
                  .map((v) => ({ label: 'v' + v, value: String(v) }))}
                onChange={(e) => setCompare(Number(e.target.value))}
              />
            )}
            {latest && library?.enabled && doc.items.body?.changed && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void acceptStudioRevision(docId)
                    .then(() => setRetry((r) => r + 1))
                    .catch(() => setError(t('ui.media.artifact-load-failed')))
                }
              >
                {t('ui.session-workspace.artifacts-accept-changes')}
              </Button>
            )}
          </div>
          <div className={styles.body}>
            {compare && snapshot.prior === null && (
              <p role="status">{t('ui.media.artifact-expired')}</p>
            )}
            {compare && diff ? (
              <DiffView
                diff={{ file: doc.title + ' · v' + compare + ' → v' + current, diff }}
                fill
                split="auto"
              />
            ) : (
              <Markdown text={body ?? ''} settled />
            )}
          </div>
        </>
      )}
    </section>
  );
}
