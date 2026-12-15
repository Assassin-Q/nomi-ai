/**
 * 内置终端顶部的「工作区/会话后台进程」面板：
 * 展示当前工作区或会话起在后台的脚本、预览服务与监听端口，支持一键跟踪日志、查看详情或停止进程。
 */
import { Icon, IconButton, t, Tooltip } from '@nomi-ai/ui';
import {
  IconFileText as FileText,
  IconPlayerStop as StopIcon,
  IconTerminal2 as TerminalIcon,
} from '@tabler/icons-react';
import React from 'react';

import { formatBgProcessMemory, summarizeBgProcessCmd } from '../../hooks/useWorkspaceBgProcesses';
import type { SideTerminalBgProcess } from '../../services/sideTerminal';

import styles from './TerminalTab.module.css';

export interface TerminalBgProcessesBarProps {
  processes: readonly SideTerminalBgProcess[];
  open: boolean;
  onInspect: (proc: SideTerminalBgProcess) => void;
  onStop: (proc: SideTerminalBgProcess) => void;
  onOpenPort: (port: number) => void;
}

export const TerminalBgProcessesBar: React.FC<TerminalBgProcessesBarProps> = ({
  processes,
  open,
  onInspect,
  onStop,
  onOpenPort,
}) => {
  if (processes.length === 0 || !open) return null;
  return (
    <div
      className={styles.bgPanel}
      role="region"
      aria-label={t('ui.session-workspace.terminal-bg-processes')}
      data-testid="terminal-bg-processes"
    >
      {processes.map((proc) => {
        const summary = summarizeBgProcessCmd(proc);
        const mem = formatBgProcessMemory(proc.rssBytes);
        const inspectLabel = proc.logPath
          ? t('ui.session-workspace.terminal-bg-follow-log')
          : t('ui.session-workspace.terminal-bg-inspect-pid');
        return (
          <div
            key={proc.pid}
            className={styles.bgRow}
            data-testid="terminal-bg-process-row"
            data-pid={proc.pid}
          >
            <div className={styles.bgRowMain}>
              <span className={styles.statusDot} data-state="running" aria-hidden="true" />
              <span className={styles.bgCmd} title={proc.cmd}>
                {summary}
              </span>
              {proc.ports.map((port) => {
                const portLabel = t('ui.session-workspace.terminal-bg-open-port', String(port));
                return (
                  <Tooltip key={port} placement="bottom" content={portLabel}>
                    <button
                      type="button"
                      className={styles.bgPortBtn}
                      aria-label={portLabel}
                      data-testid="terminal-bg-port"
                      onClick={() => onOpenPort(port)}
                    >
                      :{port}
                    </button>
                  </Tooltip>
                );
              })}
              <span className={styles.bgMeta}>
                {mem ? `PID ${proc.pid} · ${mem}` : `PID ${proc.pid}`}
              </span>
            </div>
            <div className={styles.bgRowActions}>
              <IconButton
                size="sm"
                label={inspectLabel}
                icon={<Icon icon={proc.logPath ? FileText : TerminalIcon} size={14} />}
                onClick={() => onInspect(proc)}
                data-testid="terminal-bg-inspect"
              />
              <IconButton
                size="sm"
                label={t('ui.session-workspace.terminal-bg-stop-action', String(proc.pid))}
                icon={<Icon icon={StopIcon} size={14} />}
                onClick={() => onStop(proc)}
                data-testid="terminal-bg-stop"
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
