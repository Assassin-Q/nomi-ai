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

const PROTOCOLS = ['Anthropic Messages', 'OpenAI Responses', 'Chat Completions', 'Gemini API'];

const SAFETY_PILLS = [
  '五档权限控制（计划 → 完全放开）',
  '系统沙箱隔离 .ssh / .env / 密钥库',
  '命令风险分级审核 · 提示注入防护',
  '本地优先 · 不强制绑定云账号',
];

export const Scene5GatewayAndSafety: React.FC<SceneProps> = ({ narration }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // 前半段聚焦统一网关，后半段（frame >= 290）聚焦安全沙箱与权限模式
  const safetyFocus = frame >= 290;
  const focusAnim = spring({
    frame: Math.max(0, frame - 290),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  const activeProtoIdx = Math.floor(frame / 32) % PROTOCOLS.length;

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
          top: 98,
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        {/* 顶部：统一协议流光互转条 */}
        <div
          style={{
            padding: '16px 22px',
            borderRadius: 16,
            backgroundColor: BRAND.bgCard,
            border: `1px solid ${!safetyFocus ? BRAND.borderAccent : BRAND.borderSubtle}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div
              style={{ color: BRAND.orange, fontSize: 12, fontWeight: 700, fontFamily: FONT_MONO }}
            >
              UNIFIED LOCAL GATEWAY
            </div>
            <div style={{ color: BRAND.cream, fontSize: 21, fontWeight: 700, marginTop: 2 }}>
              模型只接一次 · 四种协议自动互转
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {PROTOCOLS.map((proto, idx) => {
              const active = idx === activeProtoIdx;
              return (
                <React.Fragment key={proto}>
                  <div
                    style={{
                      padding: '8px 12px',
                      borderRadius: 10,
                      fontSize: 13,
                      fontWeight: 600,
                      fontFamily: FONT_MONO,
                      backgroundColor: active ? BRAND.orange : 'rgba(252, 239, 225, 0.06)',
                      color: active ? BRAND.ink : BRAND.cream,
                      border: `1px solid ${active ? BRAND.orange : BRAND.borderSubtle}`,
                    }}
                  >
                    {proto}
                  </div>
                  {idx < PROTOCOLS.length - 1 ? (
                    <span style={{ color: BRAND.warmMuted, fontSize: 14 }}>⇄</span>
                  ) : null}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* 中部：双高清界面对比（统一网关 + 权限模式） */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 20,
          }}
        >
          <div
            style={{
              transform: `scale(${interpolate(focusAnim, [0, 1], [1.015, 0.985])})`,
              opacity: interpolate(focusAnim, [0, 1], [1, 0.82]),
            }}
          >
            <ScreenshotFrame
              src="screenshots/models-gateway.png"
              title="统一网关 — 官方 / 三方 / 本地模型"
              width={558}
              height={435}
              zoomFrom={1.0}
              zoomTo={1.03}
            />
          </div>

          <div
            style={{
              transform: `scale(${interpolate(focusAnim, [0, 1], [0.985, 1.015])})`,
              opacity: interpolate(focusAnim, [0, 1], [0.84, 1]),
            }}
          >
            <ScreenshotFrame
              src="screenshots/permission-modes.png"
              title="五档权限与系统沙箱保护"
              width={558}
              height={435}
              zoomFrom={1.0}
              zoomTo={1.03}
            />
          </div>
        </div>

        {/* 底部：安全与本地优先边界标签 */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, 1fr)',
            gap: 12,
          }}
        >
          {SAFETY_PILLS.map((pill, idx) => {
            const enter = spring({
              frame: Math.max(0, frame - (295 + idx * 14)),
              fps,
              config: { damping: 16, stiffness: 125 },
            });
            return (
              <div
                key={pill}
                style={{
                  padding: '12px 16px',
                  borderRadius: 12,
                  backgroundColor: safetyFocus ? 'rgba(42, 33, 27, 0.94)' : BRAND.bgCard,
                  border: `1px solid ${safetyFocus ? BRAND.borderAccent : BRAND.borderSubtle}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  opacity: Math.max(0.45, enter),
                }}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    backgroundColor: BRAND.orange,
                    flexShrink: 0,
                  }}
                />
                <span style={{ color: BRAND.cream, fontSize: 15, fontWeight: 600 }}>{pill}</span>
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
