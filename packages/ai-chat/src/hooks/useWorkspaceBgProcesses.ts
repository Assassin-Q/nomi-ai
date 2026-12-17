/**
 * 工作区/会话后台进程共享订阅池：
 * 多个视图组件（会话顶栏、会话详情、内置终端、工作区标签栏）共享同一份轮询定时器与进程快照，
 * 避免重复扫描内核进程表，并在回合结束或停止进程后立即刷新。
 */
import { t } from '@nomi-ai/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { confirmDialog } from '../components/ConfirmDialog';
import { projectById } from '../services/projects';
import {
  sideTerminalHost,
  type SideTerminalBgProcess,
  type SideTerminalListProcessesInput,
} from '../services/sideTerminal';
import type { WorkspacePage } from '../utils/sideTabs';

const POLL_INTERVAL_MS = 4000;

interface PollBucket {
  key: string;
  input: SideTerminalListProcessesInput;
  processes: SideTerminalBgProcess[];
  resolvedCwd?: string;
  listeners: Set<() => void>;
  timer: number | null;
  inFlight: Promise<void> | null;
  lastFetchedAt: number;
}

const buckets = new Map<string, PollBucket>();
const followUpTimers = new Set<number>();
let visibilityHooked = false;

function ensureVisibilityListener(): void {
  if (visibilityHooked || typeof document === 'undefined') return;
  visibilityHooked = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    for (const bucket of buckets.values()) {
      if (bucket.listeners.size > 0) {
        void fetchBucket(bucket, true);
      }
    }
  });
}

function normalizeScopeDir(dir?: string | null): string {
  let s = (dir ?? '').trim();
  if (!s) return '';
  if (s.length > 1 && !/^[A-Za-z]:[\\/]$/.test(s)) {
    s = s.replace(/[\\/]+$/, '');
  }
  if (/^[A-Za-z]:/.test(s)) {
    s = s.toLowerCase();
  }
  return s;
}

function makeKey(input: SideTerminalListProcessesInput): string {
  const tabId = input.tabId ?? '';
  if (input.explicitCwd) {
    return `explicit\0${normalizeScopeDir(input.cwd)}\0${tabId}`;
  }
  const projectPrimary = input.projectId ? projectById(input.projectId)?.primary : undefined;
  const canonDir = normalizeScopeDir(projectPrimary || input.cwd);
  if (canonDir) {
    return `ws\0${canonDir}\0${tabId}`;
  }
  return `proj\0${input.projectId ?? ''}\0${tabId}`;
}

function notifyBucket(bucket: PollBucket): void {
  for (const listener of [...bucket.listeners]) {
    listener();
  }
}

function sameProcessList(
  a: readonly SideTerminalBgProcess[],
  b: readonly SideTerminalBgProcess[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.pid !== y.pid ||
      x.cmd !== y.cmd ||
      x.source !== y.source ||
      x.logPath !== y.logPath ||
      Math.round(x.rssBytes / (1024 * 1024)) !== Math.round(y.rssBytes / (1024 * 1024)) ||
      x.ports.length !== y.ports.length ||
      x.children.length !== y.children.length
    ) {
      return false;
    }
    for (let j = 0; j < x.ports.length; j += 1) {
      if (x.ports[j] !== y.ports[j]) return false;
    }
  }
  return true;
}

async function fetchBucket(bucket: PollBucket, force = false): Promise<void> {
  if (!sideTerminalHost.available() || typeof sideTerminalHost.listProcesses !== 'function') {
    return;
  }
  if (typeof document !== 'undefined' && document.hidden && !force) return;
  if (bucket.inFlight) {
    if (force) await bucket.inFlight;
    return;
  }
  async function execute(): Promise<void> {
    const res = await sideTerminalHost.listProcesses(bucket.input);
    if (buckets.get(bucket.key) !== bucket) return;
    bucket.lastFetchedAt = Date.now();
    const nextList = Array.isArray(res.processes) ? res.processes : [];
    const changed = bucket.resolvedCwd !== res.cwd || !sameProcessList(bucket.processes, nextList);
    bucket.resolvedCwd = res.cwd;
    bucket.processes = nextList;
    if (changed) notifyBucket(bucket);
  }
  const run = execute()
    .catch(() => undefined)
    .finally(() => {
      if (bucket.inFlight === run) {
        bucket.inFlight = null;
      }
    });
  bucket.inFlight = run;
  await run;
}

function ensureBucket(
  key: string,
  input: SideTerminalListProcessesInput,
  listener: () => void,
): () => void {
  ensureVisibilityListener();
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = {
      key,
      input,
      processes: [],
      listeners: new Set(),
      timer: null,
      inFlight: null,
      lastFetchedAt: 0,
    };
    buckets.set(key, bucket);
  }
  bucket.input = input;
  bucket.listeners.add(listener);

  if (bucket.timer === null && typeof window !== 'undefined') {
    bucket.timer = window.setInterval(() => {
      void fetchBucket(bucket!, false);
    }, POLL_INTERVAL_MS);
  }

  if (Date.now() - bucket.lastFetchedAt > 1500) {
    void fetchBucket(bucket, true);
  }

  return () => {
    const cur = buckets.get(key);
    if (!cur) return;
    cur.listeners.delete(listener);
    if (cur.listeners.size === 0) {
      if (cur.timer !== null && typeof window !== 'undefined') {
        window.clearInterval(cur.timer);
        cur.timer = null;
      }
      buckets.delete(key);
    }
  };
}

async function refreshAllBuckets(): Promise<void> {
  const targets = [...buckets.values()].filter((b) => b.listeners.size > 0);
  await Promise.all(targets.map((b) => fetchBucket(b, true)));
}

/** 测试辅助：清理轮询池状态 */
export function resetWorkspaceBgProcessesForTests(): void {
  for (const timerId of followUpTimers) {
    if (typeof window !== 'undefined') {
      window.clearTimeout(timerId);
    }
  }
  followUpTimers.clear();
  for (const b of buckets.values()) {
    if (b.timer !== null && typeof window !== 'undefined') {
      window.clearInterval(b.timer);
    }
    b.listeners.clear();
  }
  buckets.clear();
}

function shortenCommandToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const firstSpace = trimmed.search(/\s/);
  const exe = firstSpace < 0 ? trimmed : trimmed.slice(0, firstSpace);
  const rest = firstSpace < 0 ? '' : trimmed.slice(firstSpace);
  const slash = Math.max(exe.lastIndexOf('/'), exe.lastIndexOf('\\'));
  const base = slash >= 0 ? exe.slice(slash + 1) : exe;
  return `${base}${rest}`;
}

/** 提炼干净可读的后台命令摘要（含首个关键子服务） */
export function summarizeBgProcessCmd(proc: SideTerminalBgProcess): string {
  const head = shortenCommandToken(proc.cmd) || proc.name || `PID ${proc.pid}`;
  if (!proc.children.length) return head;
  const firstChild = proc.children[0]!;
  const childCmd = shortenCommandToken(firstChild.cmd) || firstChild.name;
  if (!childCmd || childCmd === head) return head;
  return `${head} → ${childCmd}`;
}

/** 格式化内存占用为人类可读字符串 */
export function formatBgProcessMemory(rssBytes: number): string {
  if (!Number.isFinite(rssBytes) || rssBytes <= 0) return '';
  const mb = rssBytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 1) return `${Math.round(mb)} MB`;
  const kb = Math.max(1, Math.round(rssBytes / 1024));
  return `${kb} KB`;
}

/** 构造在内置终端中安全实时跟踪日志文件的命令 */
export function buildFollowLogCommand(logPath: string, isWin: boolean, shell?: string): string {
  if (isWin) {
    if (shell?.trim().toLowerCase() === 'cmd') {
      const escaped = logPath.replace(/'/g, "''").replace(/"/g, '\\"');
      return `powershell -NoProfile -Command "Get-Content -Tail 80 -Wait -LiteralPath '${escaped}'"\r`;
    }
    const escaped = logPath.replace(/'/g, "''");
    return `Get-Content -Tail 80 -Wait -LiteralPath '${escaped}'\r`;
  }
  const escaped = logPath.replace(/'/g, `'\\''`);
  return `tail -n 80 -f -- '${escaped}'\r`;
}

/** 构造在内置终端中查看指定 PID 详情的只读命令 */
export function buildInspectPidCommand(pid: number, isWin: boolean, shell?: string): string {
  if (isWin) {
    if (shell?.trim().toLowerCase() === 'cmd') {
      return `tasklist /FI "PID eq ${pid}"\r`;
    }
    return `Get-Process -Id ${pid}\r`;
  }
  return `ps -fp ${pid}\r`;
}

export interface BgProcessTerminalHost {
  pages: readonly WorkspacePage[];
  focusTerminal: (pageId: string) => void;
  openTerminal: (opts?: { replace?: string; cwd?: string; title?: string }) => string;
}

/** 优先聚焦当前工作区已打开的内置终端标签，没有时自动在右侧打开一个新的内置终端 */
export function focusOrOpenWorkspaceTerminal(
  pane: BgProcessTerminalHost | null | undefined,
  cwd?: string | null,
): void {
  if (!pane) return;
  const termPages = pane.pages.filter((p) => p.kind === 'terminal');
  if (termPages.length > 0) {
    const matched = cwd
      ? termPages.find((p) => p.cwd && (p.cwd === cwd || cwd.startsWith(p.cwd)))
      : undefined;
    pane.focusTerminal((matched ?? termPages[0]!).id);
    return;
  }
  pane.openTerminal({ cwd: cwd || undefined });
}

export interface UseWorkspaceBgProcessesOptions {
  projectId?: string | null;
  cwd?: string | null;
  explicitCwd?: boolean;
  tabId?: string | null;
  running?: boolean;
  enabled?: boolean;
}

export interface UseWorkspaceBgProcessesResult {
  processes: readonly SideTerminalBgProcess[];
  resolvedCwd?: string;
  refresh: () => Promise<void>;
  stopProcess: (
    proc: SideTerminalBgProcess,
  ) => Promise<{ ok: boolean; cancelled?: boolean; message?: string }>;
}

export function useWorkspaceBgProcesses(
  opts: UseWorkspaceBgProcessesOptions,
): UseWorkspaceBgProcessesResult {
  const { projectId, cwd, explicitCwd, tabId, running = false, enabled = true } = opts;
  const hasScope = Boolean(
    (projectId && projectId.trim()) || (cwd && cwd.trim()) || (tabId && tabId.trim()),
  );
  const active = enabled && hasScope && sideTerminalHost.available();

  const input: SideTerminalListProcessesInput = {
    ...(projectId ? { projectId } : {}),
    ...(cwd ? { cwd } : {}),
    ...(explicitCwd ? { explicitCwd: true } : {}),
    ...(tabId ? { tabId } : {}),
  };
  const key = active ? makeKey(input) : '';
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!key) return undefined;
    return ensureBucket(key, input, () => setVersion((v) => v + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const bucket = key ? buckets.get(key) : undefined;
  const refresh = useCallback(async () => {
    if (!key) return;
    const b = buckets.get(key);
    if (b) await fetchBucket(b, true);
  }, [key]);

  // 会话刚结束一个回合时立即重扫，第一时间捕获刚拉起的后台脚本/服务进程
  const prevRunningRef = useRef(running);
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = running;
    if (wasRunning && !running && key) {
      void refresh();
    }
  }, [running, key, refresh]);

  const stopProcess = useCallback(
    async (
      proc: SideTerminalBgProcess,
    ): Promise<{ ok: boolean; cancelled?: boolean; message?: string }> => {
      const summary = summarizeBgProcessCmd(proc);
      const confirmed = await confirmDialog({
        title: t('ui.session-workspace.terminal-bg-stop-confirm-title'),
        message: t(
          'ui.session-workspace.terminal-bg-stop-confirm-message',
          String(proc.pid),
          summary,
        ),
        confirmLabel: t('ui.session-workspace.terminal-bg-stop'),
        danger: true,
      });
      if (!confirmed) {
        return { ok: false, cancelled: true };
      }
      const res = await sideTerminalHost.stopProcess({
        pid: proc.pid,
        ...(projectId ? { projectId } : {}),
        ...(cwd ? { cwd } : {}),
        ...(explicitCwd ? { explicitCwd: true } : {}),
        ...(tabId ? { tabId } : {}),
      });
      await refreshAllBuckets();
      if (res.ok && key && typeof window !== 'undefined') {
        // 优雅关闭超过内核 250ms 等待期的服务，延迟兜底重扫一次确认离表
        const stillListed = buckets.get(key)?.processes.some((p) => p.pid === proc.pid);
        if (stillListed) {
          const timerId = window.setTimeout(() => {
            followUpTimers.delete(timerId);
            void refreshAllBuckets();
          }, 1200);
          followUpTimers.add(timerId);
        }
      }
      return res;
    },
    [projectId, cwd, explicitCwd, tabId, key],
  );

  return {
    processes: bucket?.processes ?? [],
    resolvedCwd: bucket?.resolvedCwd,
    refresh,
    stopProcess,
  };
}
