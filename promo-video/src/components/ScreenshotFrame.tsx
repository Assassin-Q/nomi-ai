import React from 'react';
import { Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';

import { BRAND, FONT_SANS } from '../theme';

interface ScreenshotFrameProps {
  src: string;
  title: string;
  width?: number;
  height?: number;
  delay?: number;
  zoomFrom?: number;
  zoomTo?: number;
  panX?: number;
  panY?: number;
  children?: React.ReactNode;
}

export const ScreenshotFrame: React.FC<ScreenshotFrameProps> = ({
  src,
  title,
  width = 1140,
  height = 760,
  delay = 4,
  zoomFrom = 1.0,
  zoomTo = 1.045,
  panX = 0,
  panY = 0,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const enter = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 16, stiffness: 110, mass: 0.9 },
  });

  const translateY = interpolate(enter, [0, 1], [36, 0]);
  const opacity = interpolate(enter, [0, 1], [0, 1]);
  const scale = interpolate(enter, [0, 1], [0.96, 1]);
  const kenBurns = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [zoomFrom, zoomTo], {
    extrapolateRight: 'clamp',
  });
  const shiftX = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, panX], {
    extrapolateRight: 'clamp',
  });
  const shiftY = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, panY], {
    extrapolateRight: 'clamp',
  });

  return (
    <div
      style={{
        width,
        height,
        borderRadius: 20,
        overflow: 'hidden',
        backgroundColor: '#191512',
        border: `1px solid ${BRAND.borderSubtle}`,
        boxShadow: '0 32px 80px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(251, 148, 102, 0.14)',
        transform: `translateY(${translateY}px) scale(${scale})`,
        opacity,
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* macOS 质感窗口顶栏 */}
      <div
        style={{
          height: 36,
          flexShrink: 0,
          backgroundColor: '#241E1A',
          borderBottom: '1px solid rgba(252, 239, 225, 0.08)',
          display: 'flex',
          alignItems: 'center',
          padding: '0 16px',
          gap: 8,
          position: 'relative',
        }}
      >
        <span style={{ width: 11, height: 11, borderRadius: '50%', backgroundColor: '#FF5F56' }} />
        <span style={{ width: 11, height: 11, borderRadius: '50%', backgroundColor: '#FFBD2E' }} />
        <span style={{ width: 11, height: 11, borderRadius: '50%', backgroundColor: '#27C93F' }} />
        <span
          style={{
            position: 'absolute',
            left: '50%',
            transform: 'translateX(-50%)',
            color: BRAND.warmGray,
            fontSize: 13,
            fontFamily: FONT_SANS,
            fontWeight: 500,
          }}
        >
          {title}
        </span>
      </div>

      {/* 截图主体区 */}
      <div
        style={{ flex: 1, position: 'relative', overflow: 'hidden', backgroundColor: '#F5F3F0' }}
      >
        <Img
          src={staticFile(src)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            objectPosition: 'center center',
            transform: `scale(${kenBurns}) translate(${shiftX}px, ${shiftY}px)`,
            transformOrigin: 'center center',
          }}
        />
        {children}
      </div>
    </div>
  );
};
