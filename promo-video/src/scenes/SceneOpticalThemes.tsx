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

const THEMES = [
  {
    id: 'alabaster',
    name: '暖雪花白',
    sub: '默认 · 米纸暖白 × 赤陶微光',
    bg: '#F5F4EF',
    accent: '#C45C3C',
    file: 'screenshots/theme-alabaster.png',
    start: 0,
  },
  {
    id: 'crystal',
    name: '日光晶白',
    sub: '清透石英 × 钴蓝微光',
    bg: '#F6F7F9',
    accent: '#2563EB',
    file: 'screenshots/theme-crystal.png',
    start: 180,
  },
  {
    id: 'charcoal',
    name: '温润炭黑',
    sub: '柔润炭灰 × 陶橙微光',
    bg: '#191816',
    accent: '#D9875E',
    file: 'screenshots/theme-charcoal.png',
    start: 360,
  },
  {
    id: 'obsidian',
    name: '黑曜深黑',
    sub: '纯粹黑曜 × 鸢尾蓝紫光',
    bg: '#09090B',
    accent: '#8B5CF6',
    file: 'screenshots/theme-obsidian.png',
    start: 540,
  },
] as const;

const ACCENT_TONES = [
  { name: '钴蓝', color: '#3B82F6' },
  { name: '鸢尾紫', color: '#8B5CF6' },
  { name: '琥珀金', color: '#F59E0B' },
  { name: '石墨单色', color: '#C4CBD6' },
  { name: '跟随模型', color: '#FB9466' },
];

const MODEL_CAMPS = [
  { name: 'Claude', color: '#F09266' },
  { name: 'OpenAI', color: '#4AD4AE' },
  { name: 'Gemini', color: '#68A2FF' },
  { name: 'DeepSeek', color: '#A78BFA' },
];

export const SceneOpticalThemes: React.FC<SceneProps> = ({ narration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerEnter = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  let activeIdx = 0;
  for (let i = 0; i < THEMES.length; i += 1) {
    if (frame >= THEMES[i].start) activeIdx = i;
  }
  const activeTheme = THEMES[activeIdx];
  const campIdx = Math.floor(frame / 45) % MODEL_CAMPS.length;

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

      {/* 右侧核心区：x = 735..1872 */}
      <div
        style={{
          position: 'absolute',
          left: 735,
          right: 48,
          top: 94,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        {/* 顶部四款棱镜主题切换条 */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: 12,
            opacity: headerEnter,
            transform: `translateY(${interpolate(headerEnter, [0, 1], [16, 0])}px)`,
          }}
        >
          {THEMES.map((t, idx) => {
            const active = idx === activeIdx;
            return (
              <div
                key={t.id}
                style={{
                  padding: '12px 14px',
                  borderRadius: 14,
                  backgroundColor: active ? 'rgba(42, 34, 28, 0.96)' : BRAND.bgCard,
                  border: `1.5px solid ${active ? t.accent : BRAND.borderSubtle}`,
                  boxShadow: active ? `0 8px 24px ${t.accent}33` : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                {/* 主题双色晶面圆片 */}
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 9,
                    background: `linear-gradient(135deg, ${t.bg} 55%, ${t.accent} 55%)`,
                    border: '1px solid rgba(255,255,255,0.24)',
                    flexShrink: 0,
                  }}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: BRAND.cream, fontSize: 16, fontWeight: 700 }}>{t.name}</div>
                  <div
                    style={{
                      color: BRAND.warmGray,
                      fontSize: 11,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {t.sub}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 主展示行：左侧 2.5.11 主题实拍视窗（800×626） + 右侧光学与流光说明栏 */}
        <div style={{ display: 'flex', gap: 18, alignItems: 'stretch' }}>
          {/* 主题交叉切换视窗 */}
          <div
            style={{
              width: 800,
              height: 626,
              borderRadius: 20,
              overflow: 'hidden',
              backgroundColor: '#191512',
              border: `1.5px solid ${activeTheme.accent}66`,
              boxShadow: `0 28px 72px rgba(0, 0, 0, 0.56), 0 0 42px ${activeTheme.accent}24`,
              display: 'flex',
              flexDirection: 'column',
              flexShrink: 0,
            }}
          >
            {/* 窗口顶栏 */}
            <div
              style={{
                height: 36,
                backgroundColor: '#241E1A',
                borderBottom: '1px solid rgba(252, 239, 225, 0.08)',
                display: 'flex',
                alignItems: 'center',
                padding: '0 16px',
                gap: 8,
                position: 'relative',
              }}
            >
              <span
                style={{ width: 11, height: 11, borderRadius: '50%', backgroundColor: '#FF5F56' }}
              />
              <span
                style={{ width: 11, height: 11, borderRadius: '50%', backgroundColor: '#FFBD2E' }}
              />
              <span
                style={{ width: 11, height: 11, borderRadius: '50%', backgroundColor: '#27C93F' }}
              />
              <span
                style={{
                  position: 'absolute',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  color: BRAND.cream,
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                光学棱镜主题实拍 — {activeTheme.name}
              </span>
            </div>

            {/* 4 张实拍截图叠加平滑交叉淡入 */}
            <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
              {THEMES.map((t, idx) => {
                const opacity =
                  idx === 0
                    ? 1
                    : interpolate(frame, [t.start, t.start + 14], [0, 1], {
                        extrapolateLeft: 'clamp',
                        extrapolateRight: 'clamp',
                      });
                return (
                  <Img
                    key={t.id}
                    src={staticFile(t.file)}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                      opacity,
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* 右侧光学与流光配色专栏 */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            {/* 卡 1：流光强调色 & 跟随模型阵营 */}
            <div
              style={{
                flex: 1,
                padding: '20px 20px',
                borderRadius: 18,
                backgroundColor: BRAND.bgCard,
                border: `1px solid ${BRAND.borderSubtle}`,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div
                  style={{
                    color: BRAND.orange,
                    fontSize: 12,
                    fontWeight: 700,
                    fontFamily: FONT_MONO,
                    marginBottom: 6,
                  }}
                >
                  PRISM ACCENT TONES
                </div>
                <div style={{ color: BRAND.cream, fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
                  流光强调色
                </div>
                <div style={{ color: BRAND.warmGray, fontSize: 14, lineHeight: 1.5 }}>
                  支持 5 种流光色调，也可开启「跟随模型」，界面光晕自动贴合当前模型阵营。
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                {ACCENT_TONES.map((tone) => (
                  <div
                    key={tone.name}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 999,
                      backgroundColor: 'rgba(255, 255, 255, 0.05)',
                      border: `1px solid ${tone.color}55`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: '50%',
                        backgroundColor: tone.color,
                        boxShadow: `0 0 8px ${tone.color}`,
                      }}
                    />
                    <span style={{ color: BRAND.cream, fontSize: 13, fontWeight: 600 }}>
                      {tone.name}
                    </span>
                  </div>
                ))}
              </div>

              {/* 跟随模型阵营实时切换条 */}
              <div
                style={{
                  marginTop: 12,
                  padding: '10px 12px',
                  borderRadius: 12,
                  backgroundColor: 'rgba(18, 15, 13, 0.72)',
                  border: `1px solid ${MODEL_CAMPS[campIdx].color}55`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span style={{ color: BRAND.warmGray, fontSize: 12 }}>模型阵营光感</span>
                <span
                  style={{
                    color: MODEL_CAMPS[campIdx].color,
                    fontSize: 14,
                    fontWeight: 700,
                    fontFamily: FONT_MONO,
                  }}
                >
                  ● {MODEL_CAMPS[campIdx].name}
                </span>
              </div>
            </div>

            {/* 卡 2：光学玻璃与浅水波试管 */}
            <div
              style={{
                flex: 1,
                padding: '20px 20px',
                borderRadius: 18,
                backgroundColor: BRAND.bgCard,
                border: `1px solid ${BRAND.borderSubtle}`,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div
                  style={{
                    color: BRAND.orange,
                    fontSize: 12,
                    fontWeight: 700,
                    fontFamily: FONT_MONO,
                    marginBottom: 6,
                  }}
                >
                  OPTICAL CRAFTSMANSHIP
                </div>
                <div style={{ color: BRAND.cream, fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
                  光学质感与浅水波试管
                </div>
                <div style={{ color: BRAND.warmGray, fontSize: 14, lineHeight: 1.55 }}>
                  发送栏旁内嵌硼硅玻璃浅水波上下文试管，实时显示用量与剩余额度；暗面光学明度阶梯配合毛玻璃浮窗，高对比且低疲劳。
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                {[
                  '硼硅玻璃上下文试管 + 额度仪表盘',
                  '无蓝色脏底的纯净黑曜 / 暖纸色调',
                  '无障碍高对比度校验（≥ 4.5:1）',
                ].map((line) => (
                  <div
                    key={line}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      color: BRAND.cream,
                      fontSize: 13,
                      fontWeight: 500,
                    }}
                  >
                    <span style={{ color: activeTheme.accent }}>✦</span>
                    <span>{line}</span>
                  </div>
                ))}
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
