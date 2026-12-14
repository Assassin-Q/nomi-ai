import React from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';

import { BRAND, FONT_MONO, FONT_SANS } from '../theme';

interface PrismBackgroundProps {
  sceneIndex?: number;
  sceneLabel?: string;
  progress?: number; // 0..1 overall video progress
}

export const PrismBackground: React.FC<PrismBackgroundProps> = ({
  sceneIndex,
  sceneLabel,
  progress = 0,
}) => {
  const frame = useCurrentFrame();

  const orb1X = interpolate(Math.sin(frame * 0.018), [-1, 1], [-80, 120]);
  const orb1Y = interpolate(Math.cos(frame * 0.014), [-1, 1], [-60, 80]);
  const orb2X = interpolate(Math.cos(frame * 0.015), [-1, 1], [-100, 90]);
  const orb2Y = interpolate(Math.sin(frame * 0.02), [-1, 1], [-50, 70]);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: BRAND.bgDeep,
        overflow: 'hidden',
        fontFamily: FONT_SANS,
      }}
    >
      {/* 暖色光学棱镜环境光斑 */}
      <div
        style={{
          position: 'absolute',
          left: -180 + orb1X,
          top: -220 + orb1Y,
          width: 980,
          height: 980,
          borderRadius: '50%',
          background:
            'radial-gradient(circle, rgba(251, 148, 102, 0.20) 0%, rgba(247, 166, 124, 0.07) 42%, transparent 72%)',
          filter: 'blur(40px)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          right: -200 + orb2X,
          bottom: -240 + orb2Y,
          width: 1050,
          height: 1050,
          borderRadius: '50%',
          background:
            'radial-gradient(circle, rgba(253, 186, 148, 0.14) 0%, rgba(96, 165, 250, 0.06) 45%, transparent 74%)',
          filter: 'blur(48px)',
        }}
      />

      {/* 细微工程网格纹理 */}
      <AbsoluteFill
        style={{
          backgroundImage: `
            linear-gradient(rgba(252, 239, 225, 0.032) 1px, transparent 1px),
            linear-gradient(90deg, rgba(252, 239, 225, 0.032) 1px, transparent 1px)
          `,
          backgroundSize: '64px 64px',
          maskImage: 'radial-gradient(ellipse at 50% 45%, black 35%, transparent 88%)',
          WebkitMaskImage: 'radial-gradient(ellipse at 50% 45%, black 35%, transparent 88%)',
        }}
      />

      {/* 棱镜折射斜线 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(118deg, transparent 36%, rgba(251, 148, 102, 0.045) 48%, rgba(252, 239, 225, 0.03) 50%, transparent 62%)',
        }}
      />

      {/* 顶部轻量导航/水印栏 */}
      <div
        style={{
          position: 'absolute',
          top: 28,
          left: 48,
          right: 48,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          zIndex: 30,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <Img src={staticFile('assets/nomi-mark-light.svg')} style={{ width: 32, height: 32 }} />
          <span
            style={{
              color: BRAND.cream,
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: '-0.02em',
            }}
          >
            Nomi·诺米
          </span>
          <span
            style={{
              color: BRAND.warmGray,
              fontSize: 14,
              padding: '3px 10px',
              borderRadius: 999,
              backgroundColor: 'rgba(252, 239, 225, 0.06)',
              border: `1px solid ${BRAND.borderSubtle}`,
              fontFamily: FONT_MONO,
            }}
          >
            v2.5
          </span>
        </div>

        {sceneLabel ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '6px 16px',
              borderRadius: 999,
              backgroundColor: 'rgba(26, 21, 18, 0.72)',
              border: `1px solid ${BRAND.borderSubtle}`,
            }}
          >
            {sceneIndex !== undefined ? (
              <span
                style={{
                  color: BRAND.orange,
                  fontSize: 13,
                  fontWeight: 700,
                  fontFamily: FONT_MONO,
                }}
              >
                0{sceneIndex}
              </span>
            ) : null}
            <span style={{ color: BRAND.cream, fontSize: 15, fontWeight: 500 }}>{sceneLabel}</span>
          </div>
        ) : null}
      </div>

      {/* 底部极细进度线 */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: 3,
          backgroundColor: 'rgba(252, 239, 225, 0.08)',
          zIndex: 40,
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${Math.min(100, Math.max(0, progress * 100))}%`,
            background: `linear-gradient(90deg, ${BRAND.orange}, ${BRAND.peachLight})`,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
