import { Icon, t } from '@nomi-ai/ui';
import {
  IconChevronUp as ChevronUp,
  IconFile as File,
  IconFolder as Folder,
} from '@tabler/icons-react';
import React, { useEffect, useState } from 'react';

import type { ResourceContextValue, ResourceScope } from '../../contexts/ResourceContext';
import {
  resourcePreviewClient,
  type PreviewDirectoryResult,
} from '../../services/resourcePreviewClient';
import { workspaceFileHref } from '../../utils/resourceLinks';

import styles from './DirectoryDocument.module.css';

function parentDirectory(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const withoutTrailingSlash = normalized.replace(/\/+$/, '');
  const separator = withoutTrailingSlash.lastIndexOf('/');
  if (separator < 0) return path;
  const parent = withoutTrailingSlash.slice(0, separator) || '/';
  // Keep Windows drive roots absolute. `D:` is drive-relative in Win32 APIs.
  return /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent;
}

export function DirectoryDocument({
  path,
  url,
  scope,
  onOpen,
}: {
  path: string;
  url?: string;
  scope: ResourceScope;
  onOpen: ResourceContextValue['open'];
}) {
  const [directory, setDirectory] = useState(path);
  const [loaded, setLoaded] = useState<{ key: string; result: PreviewDirectoryResult }>();
  const queryKey = (url ?? '') + '\u0000' + directory;
  const result = !url
    ? { ok: false, code: 'unavailable' }
    : loaded?.key === queryKey
      ? loaded.result
      : null;

  useEffect(() => {
    if (!url) return;
    let current = true;
    void resourcePreviewClient.listDirectory(url, directory).then(
      (next) => {
        if (current) setLoaded({ key: queryKey, result: next });
      },
      () => {
        if (current) setLoaded({ key: queryKey, result: { ok: false, code: 'read' } });
      },
    );
    return () => {
      current = false;
    };
  }, [url, directory, queryKey]);

  const atRoot = directory.replace(/\\/g, '/') === path.replace(/\\/g, '/');
  const parent = parentDirectory(directory);

  return (
    <section
      className={styles.directory}
      aria-label={t('ui.session-workspace.preview-directory-title')}
    >
      <header className={styles.header}>
        <strong>{t('ui.session-workspace.preview-directory-title')}</strong>
        <code className={styles.path}>{directory}</code>
        {!atRoot && (
          <button className={styles.up} type="button" onClick={() => setDirectory(parent)}>
            <Icon icon={ChevronUp} size={16} />
            <span>{t('ui.session-workspace.preview-directory-up')}</span>
          </button>
        )}
      </header>
      {!result ? (
        <p className={styles.notice} role="status">
          {t('ui.session-workspace.preview-files-loading')}
        </p>
      ) : !result.ok ? (
        <p className={styles.notice} role="alert">
          {t('ui.session-workspace.preview-files-error')}
        </p>
      ) : result.entries?.length ? (
        <ul
          className={styles.entries}
          aria-label={t('ui.session-workspace.preview-directory-title')}
        >
          {result.entries.map((entry) => {
            const folder = entry.kind === 'dir';
            return (
              <li key={entry.path}>
                <button
                  className={styles.entry}
                  type="button"
                  onClick={() =>
                    folder
                      ? setDirectory(entry.path)
                      : onOpen(workspaceFileHref('', entry.path), { ...scope })
                  }
                >
                  <Icon icon={folder ? Folder : File} size={18} />
                  <span>{entry.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.notice} role="status">
          {t('ui.session-workspace.preview-files-empty')}
        </p>
      )}
      {result?.truncated && (
        <p className={styles.notice} role="status">
          {t('ui.session-workspace.preview-directory-truncated')}
        </p>
      )}
    </section>
  );
}
