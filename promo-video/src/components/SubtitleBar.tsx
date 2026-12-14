import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

import { BRAND, FONT_SANS } from '../theme';

interface SubtitleBarProps {
  text: string;
  audioStartFrame: number;
  audioFrames: number;
}

export const SubtitleBar: React.FC<SubtitleBarProps> = ({ text, audioStartFrame, audioFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const isSpeaking = frame >= audioStartFrame && frame < audioStartFrame + audioFrames;
  const enter = spring({
    frame: Math.max(0, frame - Math.max(0, audioStartFrame - 6)),
    fps,
    config: { damping: 18, stiffness: 140, mass: 0.8 },
  });

  const bars = [0.45, 0.85, 1.0, 0.65, 0.9];

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 24,
        left: '50%',
        transform: `translate(-50%, ${interpolate(enter, [0, 1], [16, 0])}px)`,
        opacity: enter,
        zIndex: 35,
        maxWidth: 1360,
        padding: '13px 26px',
        borderRadius: 16,
        backgroundColor: 'rgba(18, 15, 13, 0.86)',
        border: `1px solid ${BRAND.borderSubtle}`,
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.5)',
        display: 'flex',
        alignItems: 'center',
        gap: 16,
      }}
    >
      {/* 语音波形小指示 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          height: 20,
          flexShrink: 0,
        }}
      >
        {bars.map((amp, idx) => {
          const h = isSpeaking ? 5 + Math.abs(Math.sin(frame * 0.36 + idx * 1.15)) * 14 * amp : 4;
          return (
            <span
              key={idx}
              style={{
                width: 3,
                height: h,
                borderRadius: 99,
                backgroundColor: isSpeaking ? BRAND.orange : BRAND.warmMuted,
              }}
            />
          );
        })}
      </div>

      <span
        style={{
          color: BRAND.cream,
          fontSize: 22,
          lineHeight: 1.45,
          fontWeight: 500,
          fontFamily: FONT_SANS,
          letterSpacing: '0.01em',
          textAlign: 'center',
        }}
      >
        {text}
      </span>
    </div>
  );
};
