import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

import { NomiPresenter } from '../components/NomiPresenter';
import { SubtitleBar } from '../components/SubtitleBar';
import { BUILTIN_CLIS } from '../data/brandIcons';
import type { SceneNarration } from '../data/narration';
import { BRAND, FONT_MONO, FONT_SANS } from '../theme';

interface SceneProps {
  narration: SceneNarration;
}

export const Scene2AgentsAndModes: React.FC<SceneProps> = ({ narration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerEnter = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  // 演示双模式切换（前半段 Agents 模式，后半段高亮切换到 CLI 模式）
  const isCliModeActive = frame > 310;
  const modeSwitch = spring({
    frame: Math.max(0, frame - 310),
    fps,
    config: { damping: 16, stiffness: 130 },
  });

  // 演示主对话里轮流点亮底座
  const activeRuntimeIdx = Math.floor(frame / 52) % 4;
  const runtimeChoices = ['Nomi 默认', 'Claude Code', 'Codex', 'Antigravity CLI'];

  return (
    <AbsoluteFill style={{ fontFamily: FONT_SANS }}>
      <NomiPresenter
        bubble={narration.bubble}
        side="left"
        scale={0.9}
        bottomOffset={84}
        audioFile={narration.audioFile}
        audioStartFrame={narration.audioStartFrame}
        audioFrames={narration.audioFrames}
      />

      {/* 右侧核心内容区：x = 735..1860 */}
      <div
        style={{
          position: 'absolute',
          left: 735,
          right: 56,
          top: 108,
          display: 'flex',
          flexDirection: 'column',
          gap: 22,
        }}
      >
        {/* 标题行 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            opacity: headerEnter,
            transform: `translateY(${interpolate(headerEnter, [0, 1], [20, 0])}px)`,
          }}
        >
          <div>
            <div
              style={{
                color: BRAND.orange,
                fontSize: 15,
                fontWeight: 700,
                fontFamily: FONT_MONO,
                letterSpacing: '0.06em',
                marginBottom: 6,
              }}
            >
              8 BUILT-IN CLI AGENTS · ACP EXTENSIBLE
            </div>
            <div style={{ color: BRAND.cream, fontSize: 44, fontWeight: 800 }}>
              8 大内置 CLI，多会话并行调度
            </div>
          </div>

          <div
            style={{
              padding: '8px 16px',
              borderRadius: 999,
              backgroundColor: 'rgba(251, 148, 102, 0.14)',
              border: `1px solid ${BRAND.borderAccent}`,
              color: BRAND.peachLight,
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            + 外部 ACP 协议扩展
          </div>
        </div>

        {/* 4x2 CLI 徽章网格 */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: 16,
          }}
        >
          {BUILTIN_CLIS.map((cli, idx) => {
            const enter = spring({
              frame: Math.max(0, frame - (16 + idx * 8)),
              fps,
              config: { damping: 15, stiffness: 130 },
            });
            const pulseIndex = Math.floor((frame - 40) / 36) % BUILTIN_CLIS.length;
            const isHighlighted = frame > 40 && pulseIndex === idx;

            return (
              <div
                key={cli.id}
                style={{
                  padding: '18px 18px',
                  borderRadius: 16,
                  backgroundColor: isHighlighted ? 'rgba(46, 36, 30, 0.94)' : BRAND.bgCard,
                  border: `1px solid ${isHighlighted ? BRAND.orange : BRAND.borderSubtle}`,
                  boxShadow: isHighlighted
                    ? '0 12px 28px rgba(251, 148, 102, 0.20)'
                    : '0 10px 24px rgba(0, 0, 0, 0.28)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  opacity: enter,
                  transform: `translateY(${interpolate(enter, [0, 1], [22, 0])}px) scale(${isHighlighted ? 1.02 : 1})`,
                }}
              >
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    backgroundColor: 'rgba(252, 239, 225, 0.08)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <div
                    style={{ width: 26, height: 26, display: 'flex' }}
                    dangerouslySetInnerHTML={{ __html: cli.svg }}
                  />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      color: BRAND.cream,
                      fontSize: 18,
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {cli.name}
                  </div>
                  <div
                    style={{
                      color: BRAND.warmGray,
                      fontSize: 13,
                      fontFamily: FONT_MONO,
                      marginTop: 2,
                    }}
                  >
                    {cli.tag}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 下半区两张特性卡：主对话直选底座 + 双模式一键切换 */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 20,
            marginTop: 8,
          }}
        >
          {/* 左卡：主对话直选官方 CLI 底座 */}
          <div
            style={{
              padding: '24px 26px',
              borderRadius: 20,
              backgroundColor: BRAND.bgCard,
              border: `1px solid ${BRAND.borderSubtle}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              opacity: spring({ frame: Math.max(0, frame - 90), fps }),
            }}
          >
            <div
              style={{ color: BRAND.orange, fontSize: 14, fontWeight: 700, fontFamily: FONT_MONO }}
            >
              DIRECT RUNTIME IN CHAT
            </div>
            <div style={{ color: BRAND.cream, fontSize: 25, fontWeight: 700 }}>
              主对话直选执行底座
            </div>
            <div style={{ color: BRAND.warmGray, fontSize: 16, lineHeight: 1.5 }}>
              按会话直接选用本机官方 CLI，无需先配供应商，同会话切换并在切回时自动续接增量。
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
              {runtimeChoices.map((label, i) => {
                const active = i === activeRuntimeIdx;
                return (
                  <div
                    key={label}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 10,
                      fontSize: 14,
                      fontWeight: 600,
                      backgroundColor: active ? BRAND.orange : 'rgba(252, 239, 225, 0.06)',
                      color: active ? BRAND.ink : BRAND.cream,
                      border: `1px solid ${active ? BRAND.orange : BRAND.borderSubtle}`,
                    }}
                  >
                    {label}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 右卡：右上角 Agents / CLI 双模式一键切换 */}
          <div
            style={{
              padding: '24px 26px',
              borderRadius: 20,
              backgroundColor: BRAND.bgCard,
              border: `1px solid ${isCliModeActive ? BRAND.borderAccent : BRAND.borderSubtle}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              opacity: spring({ frame: Math.max(0, frame - 108), fps }),
            }}
          >
            <div
              style={{ color: BRAND.orange, fontSize: 14, fontWeight: 700, fontFamily: FONT_MONO }}
            >
              DUAL WORKBENCH MODES
            </div>
            <div style={{ color: BRAND.cream, fontSize: 25, fontWeight: 700 }}>
              Agents 模式 ⇄ CLI 模式
            </div>
            <div style={{ color: BRAND.warmGray, fontSize: 16, lineHeight: 1.5 }}>
              Agents 模式专注 Nomi 调度与记忆；切到 CLI 模式立刻展开完整多标签开发工作台。
            </div>

            {/* 模拟右上角模式切换器 */}
            <div
              style={{
                marginTop: 4,
                padding: 6,
                borderRadius: 14,
                backgroundColor: '#14100E',
                border: `1px solid ${BRAND.borderSubtle}`,
                display: 'flex',
                position: 'relative',
                width: 340,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: 6,
                  bottom: 6,
                  left: interpolate(modeSwitch, [0, 1], [6, 172]),
                  width: 162,
                  borderRadius: 10,
                  backgroundColor: BRAND.orange,
                }}
              />
              <div
                style={{
                  flex: 1,
                  textAlign: 'center',
                  padding: '8px 0',
                  fontSize: 15,
                  fontWeight: 700,
                  zIndex: 1,
                  color: !isCliModeActive ? BRAND.ink : BRAND.warmGray,
                }}
              >
                Agents 模式
              </div>
              <div
                style={{
                  flex: 1,
                  textAlign: 'center',
                  padding: '8px 0',
                  fontSize: 15,
                  fontWeight: 700,
                  zIndex: 1,
                  color: isCliModeActive ? BRAND.ink : BRAND.warmGray,
                }}
              >
                CLI 模式
              </div>
            </div>
          </div>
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
