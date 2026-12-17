import { Icon, t } from '@nomi-ai/ui';
import { IconChevronRight, IconGitBranch } from '@tabler/icons-react';
import React, { useEffect, useState } from 'react';

import { GIT_BRANCH_CHANGED_EVENT } from '../../services/gitEvents';
import { harnessClient } from '../../services/harnessClient';
import { onWindowFocus } from '../../utils/focusRefresh';
import { workspaceKey } from '../../utils/workspacePath';

import styles from './index.module.css';

export type Repository = {
  cwd: string;
  root: string;
  branch: string | null;
  unavailable?: boolean;
};

async function probe(cwd: string): Promise<Repository> {
  try {
    const info = await harnessClient.gitBranch(cwd);
    return { cwd, root: info?.gitRoot ?? cwd, branch: info?.branch ?? info?.detached ?? null };
  } catch {
    return { cwd, root: cwd, branch: null, unavailable: true };
  }
}

// The first project folder in a worktree is the authorized cwd. Never pass its
// inferred Git root back to the host: it can be outside the project folders.
export function useRepositories(folders: readonly string[]) {
  const [rows, setRows] = useState<Repository[]>([]);
  useEffect(() => {
    let generation = 0;
    // Only scan non-Git containers, once per project selection. A scan can
    // inspect up to 200 subdirectories; focus changes only refresh branches.
    const scans = new Map<string, Promise<string[]>>();
    async function probeFolder(folder: string): Promise<Repository[]> {
      const direct = await probe(folder);
      if (direct.branch || direct.unavailable) return [direct];
      const scan = scans.get(folder) ?? harnessClient.gitRepos(folder).catch(() => []);
      scans.set(folder, scan);
      const children = await scan;
      return [direct, ...(await Promise.all(children.map(probe)))];
    }
    const load = async () => {
      const request = ++generation;
      const nested = await Promise.all(folders.map(probeFolder));
      const results = nested.flat();
      if (request !== generation) return;
      const seen = new Set<string>();
      setRows(
        results.filter(({ root, branch }) => {
          if (!branch) return true;
          const key = workspaceKey(root);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }),
      );
    };
    void load();
    const off = onWindowFocus(load);
    window.addEventListener(GIT_BRANCH_CHANGED_EVENT, load);
    return () => {
      generation++;
      off();
      window.removeEventListener(GIT_BRANCH_CHANGED_EVENT, load);
    };
  }, [folders]);
  return rows;
}

export const baseName = (path: string) =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() || path;

function ChangeStatus({ cwd }: { cwd: string }) {
  const [modified, setModified] = useState<boolean | null>();
  useEffect(() => {
    let alive = true;
    void harnessClient
      .gitSummary(cwd)
      .then((result) => {
        if (alive) setModified(result.ok ? !!result.status.trim() : null);
      })
      .catch(() => {
        if (alive) setModified(null);
      });
    return () => {
      alive = false;
    };
  }, [cwd]);
  return (
    <span className={styles.status} data-modified={modified ?? undefined}>
      {modified === undefined
        ? '…'
        : modified === null
          ? t('ui.session-workspace.could-not-read-git-status')
          : t(modified ? 'ui.session-workspace.branch-dirty' : 'ui.session-workspace.branch-clean')}
    </span>
  );
}

export function RepositoryList({
  rows,
  select,
}: {
  rows: Repository[];
  select: (cwd: string) => void;
}) {
  const first = rows.find((row) => row.branch);
  return (
    <>
      <div className={styles.group}>{t('ui.session-workspace.branch-repos')}</div>
      <div className={styles.list}>
        {rows.map((row, i) => (
          <button
            key={row.cwd}
            type="button"
            role="menuitem"
            autoFocus={row === first}
            className={`${styles.item} ${styles.repo}`}
            disabled={!row.branch}
            data-testid="branch-repo"
            onClick={() => select(row.cwd)}
          >
            <span className={styles.repoInfo}>
              <span className={styles.repoLine}>
                <strong className={styles.itemName}>{baseName(row.root)}</strong>
                {i === 0 && (
                  <span className={styles.status}>{t('ui.session-workspace.branch-primary')}</span>
                )}
                {row.branch && <ChangeStatus cwd={row.cwd} />}
              </span>
              <span className={styles.repoLine}>
                {row.branch && <Icon icon={IconGitBranch} size={14} />}
                <span className={styles.itemName} title={row.branch ?? undefined}>
                  {row.branch ??
                    t(
                      row.unavailable
                        ? 'ui.session-workspace.could-not-read-git-status'
                        : 'ui.session-workspace.branch-non-git',
                    )}
                </span>
              </span>
              <span className={styles.repoPath} title={row.root}>
                {row.root}
              </span>
            </span>
            {row.branch && <Icon icon={IconChevronRight} size={14} />}
          </button>
        ))}
      </div>
    </>
  );
}
