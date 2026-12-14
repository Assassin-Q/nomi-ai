import React from 'react';
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

import { NomiPresenter } from '../components/NomiPresenter';
import { SubtitleBar } from '../components/SubtitleBar';
import type { SceneNarration } from '../data/narration';
import { BRAND, FONT_MONO, FONT_SANS } from '../theme';

interface SceneProps {
  narration: SceneNarration;
}

const PILLARS = [
  { tag: '01', title: '统一看板并行', desc: '多会话同屏调度，状态与负载一眼看清' },
  { tag: '02', title: '模型只接一次', desc: '本机网关互转四协议，官方/三方/本地通用' },
  { tag: '03', title: '边界在你手里', desc: '系统沙箱与五档权限，数据只留在本机' },
];

export const Scene1Intro: React.FC<SceneProps> = ({ narration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const logoEnter = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 14, stiffness: 120 },
  });

  const titleEnter = spring({
    frame: Math.max(0, frame - 12),
    fps,
    config: { damping: 15, stiffness: 110 },
  });

  const sloganEnter = spring({
    frame: Math.max(0, frame - 24),
    fps,
    config: { damping: 16, stiffness: 115 },
  });

  const sparkleRot = interpolate(frame, [0, 300], [0, 45]);

  return (
    <AbsoluteFill style={{ fontFamily: FONT_SANS }}>
      {/* Nomi 角色开场介绍 */}
      <NomiPresenter
        bubble={narration.bubble}
        side="left"
        scale={0.96}
        bottomOffset={76}
        audioFile={narration.audioFile}
        audioStartFrame={narration.audioStartFrame}
        audioFrames={narration.audioFrames}
      />

      {/* 右侧主视觉与 Slogan */}
      <div
        style={{
          position: 'absolute',
          left: 745,
          right: 68,
          top: 130,
          display: 'flex',
          flexDirection: 'column',
          gap: 28,
        }}
      >
        {/* 应用图标 + 品牌标签 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 20,
            opacity: logoEnter,
            transform: `translateY(${interpolate(logoEnter, [0, 1], [24, 0])}px)`,
          }}
        >
          <div
            style={{
              width: 82,
              height: 82,
              borderRadius: 22,
              overflow: 'hidden',
              boxShadow: '0 14px 36px rgba(251, 148, 102, 0.25)',
              border: `1px solid ${BRAND.borderAccent}`,
              backgroundColor: BRAND.cream,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Img src={staticFile('assets/nomi-app-icon.svg')} style={{ width: 82, height: 82 }} />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                style={{
                  color: BRAND.orange,
                  fontSize: 15,
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  fontFamily: FONT_MONO,
                }}
              >
                LOCAL-FIRST AGENT WORKBENCH
              </span>
              <span
                style={{
                  display: 'inline-block',
                  color: BRAND.orange,
                  fontSize: 18,
                  transform: `rotate(${sparkleRot}deg)`,
                }}
              >
                ✦
              </span>
            </div>
            <span style={{ color: BRAND.warmGray, fontSize: 18 }}>
              macOS · Windows · Linux · Go 内核
            </span>
          </div>
        </div>

        {/* 主标题 */}
        <div
          style={{
            opacity: titleEnter,
            transform: `translateY(${interpolate(titleEnter, [0, 1], [30, 0])}px)`,
          }}
        >
          <div
            style={{
              fontSize: 82,
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: '-0.03em',
              background: `linear-gradient(125deg, ${BRAND.cream} 15%, ${BRAND.peachLight} 62%, ${BRAND.orange} 100%)`,
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            Nomi Agents
          </div>
          <div
            style={{
              marginTop: 18,
              fontSize: 38,
              fontWeight: 700,
              color: BRAND.cream,
              opacity: sloganEnter,
              transform: `translateY(${interpolate(sloganEnter, [0, 1], [18, 0])}px)`,
            }}
          >
            让每一种 AI 能力，都为你所用。
          </div>
        </div>

        {/* 三大核心支柱卡片 */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 18,
            marginTop: 14,
          }}
        >
          {PILLARS.map((item, idx) => {
            const cardEnter = spring({
              frame: Math.max(0, frame - (38 + idx * 12)),
              fps,
              config: { damping: 16, stiffness: 120 },
            });
            return (
              <div
                key={item.tag}
                style={{
                  padding: '22px 22px',
                  borderRadius: 18,
                  backgroundColor: BRAND.bgCard,
                  border: `1px solid ${BRAND.borderSubtle}`,
                  boxShadow: '0 16px 36px rgba(0, 0, 0, 0.34)',
                  opacity: cardEnter,
                  transform: `translateY(${interpolate(cardEnter, [0, 1], [28, 0])}px)`,
                }}
              >
                <div
                  style={{
                    color: BRAND.orange,
                    fontSize: 13,
                    fontWeight: 700,
                    fontFamily: FONT_MONO,
                    marginBottom: 8,
                  }}
                >
                  {item.tag}
                </div>
                <div
                  style={{
                    color: BRAND.cream,
                    fontSize: 22,
                    fontWeight: 700,
                    marginBottom: 8,
                  }}
                >
                  {item.title}
                </div>
                <div
                  style={{
                    color: BRAND.warmGray,
                    fontSize: 16,
                    lineHeight: 1.5,
                  }}
                >
                  {item.desc}
                </div>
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
