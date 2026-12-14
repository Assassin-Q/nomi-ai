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

const WORKSPACE_TABS = [
  { start: 20, key: 'Diff & Git', desc: '行级审查、暂存、提交与一键撤销' },
  { start: 115, key: '项目文件 @path', desc: '文件树浏览、源码定位与引用' },
  { start: 210, key: '分屏交互式终端', desc: '随时运行脚本，不切出窗口' },
  { start: 305, key: '运行轨迹与审计', desc: '图谱、时间线、思考与模型审计' },
  { start: 400, key: '原生内嵌浏览器', desc: '本地页面调试与实时交互' },
];

export const Scene4Workspace: React.FC<SceneProps> = ({ narration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const exportEnter = spring({
    frame: Math.max(0, frame - 465),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_SANS }}>
      {/* 右侧角色：与前三幕左右交替，保持画面节奏 */}
      <NomiPresenter
        bubble={narration.bubble}
        side="right"
        scale={0.86}
        bottomOffset={92}
        bubbleTop={-36}
        bubbleWidth={286}
        audioFile={narration.audioFile}
        audioStartFrame={narration.audioStartFrame}
        audioFrames={narration.audioFrames}
      />

      {/* 左侧主工作区截图 */}
      <div
        style={{
          position: 'absolute',
          left: 48,
          top: 98,
        }}
      >
        <ScreenshotFrame
          src="screenshots/workspace.png"
          title="Nomi — 统一多标签侧边工作区"
          width={870}
          height={678}
          zoomFrom={1.0}
          zoomTo={1.035}
          panX={-10}
        />
      </div>

      {/* 中栏能力列表：x = 946..1202，与右侧角色气泡完全错开 */}
      <div
        style={{
          position: 'absolute',
          left: 946,
          top: 102,
          width: 256,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div
          style={{
            color: BRAND.orange,
            fontSize: 13,
            fontWeight: 700,
            fontFamily: FONT_MONO,
            letterSpacing: '0.06em',
            marginBottom: 2,
          }}
        >
          SIDE WORKSPACE TABS
        </div>

        {WORKSPACE_TABS.map((tab, idx) => {
          const enter = spring({
            frame: Math.max(0, frame - tab.start),
            fps,
            config: { damping: 16, stiffness: 130 },
          });
          const nextStart = idx < WORKSPACE_TABS.length - 1 ? WORKSPACE_TABS[idx + 1].start : 465;
          const active = frame >= tab.start && frame < nextStart;

          return (
            <div
              key={tab.key}
              style={{
                padding: '13px 15px',
                borderRadius: 14,
                backgroundColor: active ? 'rgba(46, 35, 29, 0.96)' : BRAND.bgCard,
                border: `1px solid ${active ? BRAND.orange : BRAND.borderSubtle}`,
                boxShadow: active ? '0 10px 26px rgba(251, 148, 102, 0.22)' : 'none',
                opacity: enter,
                transform: `translateX(${interpolate(enter, [0, 1], [-18, 0])}px)`,
              }}
            >
              <div
                style={{
                  color: active ? BRAND.orange : BRAND.cream,
                  fontSize: 16,
                  fontWeight: 700,
                  marginBottom: 4,
                }}
              >
                {tab.key}
              </div>
              <div style={{ color: BRAND.warmGray, fontSize: 13, lineHeight: 1.4 }}>{tab.desc}</div>
            </div>
          );
        })}

        {/* 会话导出卡片 */}
        <div
          style={{
            marginTop: 4,
            padding: '13px 15px',
            borderRadius: 14,
            backgroundColor: 'rgba(251, 148, 102, 0.14)',
            border: `1px solid ${BRAND.borderAccent}`,
            opacity: exportEnter,
            transform: `translateY(${interpolate(exportEnter, [0, 1], [16, 0])}px)`,
          }}
        >
          <div style={{ color: BRAND.peachLight, fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
            会话一键导出
          </div>
          <div style={{ color: BRAND.cream, fontSize: 13, fontFamily: FONT_MONO }}>
            Markdown / JSON · 轨迹可选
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
