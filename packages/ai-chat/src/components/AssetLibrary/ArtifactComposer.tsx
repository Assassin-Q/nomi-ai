import { Button, Icon, Input, Modal, t } from '@nomi-ai/ui';
import { IconFileText, IconX } from '@tabler/icons-react';
import React, { useState } from 'react';

import { useLibrary, type DraftArtifact } from '../../contexts/ArtifactLibrary';
import { useSubagentPane } from '../../contexts/SubagentPaneContext';
import { useSessionArtifacts } from '../../services/artifacts';

import styles from './Documents.module.css';

export function ArtifactComposer({
  open,
  close,
  recent,
}: {
  open: boolean;
  close: () => void;
  recent: boolean;
}) {
  const library = useLibrary();
  const pane = useSubagentPane();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<DraftArtifact[]>([]);
  const { studioDocs, loading } = useSessionArtifacts({
    scopeMode: 'all',
    includeImages: false,
    active: !!library?.enabled && (open || recent),
  });
  if (!library) return null;
  const { refs, enabled, projectId, setRefs } = library;
  const docs = studioDocs.filter(
    (doc) =>
      doc.studioType === 'markdown' &&
      doc.contentVersion &&
      (doc.projectId ?? '') === (projectId ?? ''),
  );
  const visible = docs.filter((doc) =>
    doc.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const cancel = () => {
    setQuery('');
    setPicked([]);
    close();
  };
  return (
    <>
      {refs.length > 0 && (
        <div className={styles.row}>
          {refs.map((ref) => (
            <button
              type="button"
              className={styles.chip}
              key={ref.docId}
              onClick={() => setRefs(refs.filter((x) => x.docId !== ref.docId))}
            >
              <Icon icon={IconFileText} size={14} />
              <span className={styles.title}>
                {t(
                  ref.intent === 'edit'
                    ? 'ui.media.artifact-editing'
                    : ref.intent === 'derive'
                      ? 'ui.media.artifact-deriving'
                      : 'ui.media.artifact-reference',
                )}{' '}
                · {ref.title} v{ref.version}
              </span>
              <Icon icon={IconX} size={14} />
            </button>
          ))}
          {!enabled && (
            <Button size="sm" onClick={library.openMarket}>
              {t('ui.media.artifact-enable')}
            </Button>
          )}
        </div>
      )}
      {enabled && recent && !refs.length && docs.length > 0 && (
        <div className={styles.row}>
          <span className={styles.meta}>{t('ui.media.artifact-recent')}</span>
          {docs.slice(0, 3).map((doc) => (
            <button
              type="button"
              className={styles.chip}
              key={doc.id}
              onClick={() => pane?.openArtifacts({ docId: doc.id })}
            >
              <Icon icon={IconFileText} size={14} />
              <span className={styles.title} title={doc.title}>
                {doc.title}
              </span>
            </button>
          ))}
        </div>
      )}
      {enabled && open && (
        <Modal
          open
          onClose={cancel}
          title={t('ui.media.artifact-pick')}
          footer={
            <>
              <Button onClick={cancel}>{t('ui.foundation.cancel')}</Button>
              <Button
                variant="primary"
                disabled={!picked.length || refs.length + picked.length > 12}
                onClick={() => {
                  setRefs([...refs, ...picked]);
                  cancel();
                }}
              >
                {t('ui.media.artifact-add', picked.length)}
              </Button>
            </>
          }
        >
          <Input
            value={query}
            data-autofocus=""
            aria-label={t('ui.session-workspace.artifacts-search')}
            placeholder={t('ui.session-workspace.artifacts-search')}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className={styles.options}>
            {visible.map((doc) => {
              const selected = picked.some((x) => x.docId === doc.id);
              const attached = refs.some((x) => x.docId === doc.id);
              return (
                <label key={doc.id} className={styles.option}>
                  <input
                    type="checkbox"
                    checked={selected || attached}
                    disabled={attached || (!selected && refs.length + picked.length >= 12)}
                    onChange={() =>
                      setPicked(
                        selected
                          ? picked.filter((x) => x.docId !== doc.id)
                          : [
                              ...picked,
                              {
                                docId: doc.id,
                                version: doc.contentVersion!,
                                title: doc.title,
                                intent: 'reference',
                              },
                            ],
                      )
                    }
                  />
                  <span className={styles.title} title={doc.title}>
                    {doc.title}
                  </span>
                  <span className={styles.meta}>v{doc.contentVersion}</span>
                </label>
              );
            })}
            {!visible.length && !loading && (
              <p className={styles.meta}>{t('ui.media.artifact-empty')}</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
