import { Icon, t } from '@nomi-ai/ui';
import {
  IconChevronRight as ChevronRight,
  IconCode as Code,
  IconFile as File,
  IconFileText as FileText,
  IconFolder as Folder,
  IconBrandGit as Git,
  IconBraces as Braces,
  IconBrandNodejs as Node,
  IconMarkdown as Markdown,
  IconPhoto as Photo,
} from '@tabler/icons-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { ResourceContextValue, ResourceScope } from '../../contexts/ResourceContext';
import {
  resourcePreviewClient,
  type PreviewDirectoryResult,
} from '../../services/resourcePreviewClient';
import { workspaceFileHref } from '../../utils/resourceLinks';

import styles from './DirectoryDocument.module.css';
import { previewPathCrumbs } from './previewPath';

function entryIcon(name: string, folder: boolean) {
  if (folder) return Folder;
  if (/^package(-lock)?\.json$/i.test(name)) return Node;
  if (/^\.git/i.test(name)) return Git;
  if (/\.mdx?$/i.test(name)) return Markdown;
  if (/\.jsonc?$/i.test(name)) return Braces;
  if (/\.(png|jpe?g|svg|webp|gif)$/i.test(name)) return Photo;
  if (/\.(html?|[cm]?[jt]sx?|css|go|py|rs|vue)$/i.test(name)) return Code;
  return /\.txt$/i.test(name) ? FileText : File;
}

export function DirectoryDocument({
  trailTarget,
  path,
  url,
  scope,
  onOpen,
}: {
  trailTarget?: HTMLDivElement | null;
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

  const crumbs = previewPathCrumbs(directory);
  const rootIndex = previewPathCrumbs(path).length - 1;
  const trail = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (trail.current) trail.current.scrollLeft = trail.current.scrollWidth;
  }, [directory, trailTarget]);

  const navigation = (
    <nav
      ref={trail}
      className={styles.header}
      aria-label={t('ui.session-workspace.preview-directory-title')}
    >
      {rootIndex < 0 && (
        <button data-directory-control type="button" onClick={() => setDirectory(path)}>
          /
        </button>
      )}
      {crumbs.map((crumb, index) => (
        <React.Fragment key={crumb.path}>
          {(index > 0 || rootIndex < 0) && <Icon icon={ChevronRight} size={12} />}
          {index === crumbs.length - 1 ? (
            <span aria-current="location" className={styles.current}>
              <Icon icon={Folder} size={15} />
              {crumb.name}
            </span>
          ) : index >= rootIndex ? (
            <button
              data-directory-control
              type="button"
              onClick={() => setDirectory(crumb.directory)}
            >
              {crumb.name}
            </button>
          ) : (
            <span>{crumb.name}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
  return (
    <section
      className={styles.directory}
      aria-label={t('ui.session-workspace.preview-directory-title')}
    >
      {trailTarget ? createPortal(navigation, trailTarget) : navigation}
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
            const icon = entryIcon(entry.name, folder);
            return (
              <li key={entry.path}>
                <button
                  className={styles.entry}
                  data-directory-control
                  type="button"
                  onClick={() =>
                    folder
                      ? setDirectory(entry.path)
                      : onOpen(workspaceFileHref('', entry.path), { ...scope })
                  }
                >
                  <Icon
                    icon={icon}
                    size={16}
                    className={
                      icon === Node || icon === Photo
                        ? styles.green
                        : icon === Code || icon === Braces
                          ? styles.amber
                          : icon === Markdown
                            ? styles.blue
                            : undefined
                    }
                  />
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
