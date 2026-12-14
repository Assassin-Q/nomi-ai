import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

import { NomiPresenter } from '../components/NomiPresenter';
import { ScreenshotFrame } from '../components/ScreenshotFrame';
import { SubtitleBar } from '../components/SubtitleBar';
import type { SceneNarration } from '../data/narration';
import { BRAND, FONT_MONO, FONT_SANS } from '../theme';

interface SceneProps {
  narration: SceneNarration;
}

const CALLOUTS = [
  {
    start: 28,
    badge: 'PARALLEL',
    title: '多会话并行同屏管理',
    desc: 'Gemini、Claude Code、Codex 状态实时更新，待审批与待验收自动置顶',
  },
  {
    start: 160,
    badge: 'TELEMETRY',
    title: 'CPU 与内存实时监控',
    desc: '每张卡片独立显示当前 CPU、内存占用与最近活动动态',
  },
  {
    start: 295,
    badge: 'MEMORY GUARD',
    title: '内存守护 · 自动暂停与恢复',
    desc: '系统内存紧张时自动暂停派生任务，压力缓解后从暂停处继续跑',
  },
];

export const Scene3AgentBoard: React.FC<SceneProps> = ({ narration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <AbsoluteFill style={{ fontFamily: FONT_SANS }}>
      <NomiPresenter
        bubble={narration.bubble}
        side="left"
        scale={0.88}
        bottomOffset={92}
        audioFile={narration.audioFile}
        audioStartFrame={narration.audioStartFrame}
        audioFrames={narration.audioFrames}
      />

      {/* 右侧：Agent 看板高清截图 + 底部悬浮解读条 */}
      <div
        style={{
          position: 'absolute',
          left: 730,
          right: 48,
          top: 98,
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          alignItems: 'center',
        }}
      >
        <ScreenshotFrame
          src="screenshots/agent-board.png"
          title="Nomi — Agent 看板（实时并发与内存守护）"
          width={880}
          height={685}
          zoomFrom={1.0}
          zoomTo={1.01}
        >
          {/* 顶部内存守护开关高亮框 */}
          {frame > 275 ? (
            <div
              style={{
                position: 'absolute',
                top: '7.3%',
                left: '82.8%',
                width: '15.8%',
                height: '5.3%',
                borderRadius: 999,
                border: `2.5px solid ${BRAND.orange}`,
                boxShadow: '0 0 24px rgba(251, 148, 102, 0.55)',
                opacity: spring({ frame: Math.max(0, frame - 275), fps }),
              }}
            />
          ) : null}
        </ScreenshotFrame>

        {/* 三张紧凑亮点指示卡 */}
        <div
          style={{
            width: 880,
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 14,
          }}
        >
          {CALLOUTS.map((c, idx) => {
            const enter = spring({
              frame: Math.max(0, frame - c.start),
              fps,
              config: { damping: 16, stiffness: 120 },
            });
            const isNextActive =
              idx < CALLOUTS.length - 1 ? frame >= CALLOUTS[idx + 1].start : false;
            const active = frame >= c.start && !isNextActive;

            return (
              <div
                key={c.badge}
                style={{
                  padding: '14px 16px',
                  borderRadius: 14,
                  backgroundColor: active ? 'rgba(44, 34, 28, 0.94)' : BRAND.bgCard,
                  border: `1px solid ${active ? BRAND.orange : BRAND.borderSubtle}`,
                  opacity: enter,
                  transform: `translateY(${interpolate(enter, [0, 1], [18, 0])}px)`,
                }}
              >
                <div
                  style={{
                    color: BRAND.orange,
                    fontSize: 11,
                    fontWeight: 700,
                    fontFamily: FONT_MONO,
                    marginBottom: 4,
                  }}
                >
                  {c.badge}
                </div>
                <div style={{ color: BRAND.cream, fontSize: 17, fontWeight: 700, marginBottom: 4 }}>
                  {c.title}
                </div>
                <div style={{ color: BRAND.warmGray, fontSize: 13, lineHeight: 1.4 }}>{c.desc}</div>
              </div>
            );
          })}
        </div>
      </div>

      <SubtitleBar
        text={narration.subtitle}
        audioStartFrame={narration.audioStartFrame}
        audioFrames={narration.audioFrames}
      />
    </AbsoluteFill>
  );
};
