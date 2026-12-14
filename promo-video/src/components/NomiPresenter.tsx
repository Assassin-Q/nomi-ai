import { useAudioData, visualizeAudio } from '@remotion/media-utils';
import React from 'react';
import { Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';

import { BRAND, FONT_SANS } from '../theme';

type MouthViseme = 'a' | 'e' | 'i' | 'o' | 'u';

interface VisemeSpec {
  file: string;
  left: string;
  top: string;
  width: string;
  height: string;
}

// 严格对齐 1024×1536 官方母图坐标（rive/nomi-complete/rig/parts.json）
const MOUTH_BLANK_STYLE: React.CSSProperties = {
  position: 'absolute',
  left: '47.4609%',
  top: '12.6953%',
  width: '3.90625%',
  height: '1.30208%',
  pointerEvents: 'none',
};

const VISEME_SPECS: Record<MouthViseme, VisemeSpec> = {
  a: {
    file: 'assets/mouth/mouth-viseme-a.png',
    left: '48.3398%',
    top: '12.8906%',
    width: '2.05078%',
    height: '0.97656%',
  },
  o: {
    file: 'assets/mouth/mouth-viseme-o.png',
    left: '48.4375%',
    top: '12.8906%',
    width: '1.85547%',
    height: '0.97656%',
  },
  e: {
    file: 'assets/mouth/mouth-viseme-e.png',
    left: '48.2422%',
    top: '12.9557%',
    width: '2.24609%',
    height: '0.71615%',
  },
  i: {
    file: 'assets/mouth/mouth-viseme-i.png',
    left: '48.1445%',
    top: '12.9557%',
    width: '2.44141%',
    height: '0.71615%',
  },
  u: {
    file: 'assets/mouth/mouth-viseme-u.png',
    left: '48.6328%',
    top: '12.9557%',
    width: '1.46484%',
    height: '0.84635%',
  },
};

const OPEN_VISEMES: MouthViseme[] = ['a', 'o'];
const MID_VISEMES: MouthViseme[] = ['e', 'i', 'u'];

interface NomiPresenterProps {
  bubble: string;
  side?: 'left' | 'right' | 'center';
  audioFile?: string;
  audioStartFrame: number;
  audioFrames: number;
  scale?: number;
  bottomOffset?: number;
  hideBubble?: boolean;
  bubbleTop?: number;
  bubbleWidth?: number;
  enableMouthAnimation?: boolean;
}

function sampleFrameEnergy(
  audioData: NonNullable<ReturnType<typeof useAudioData>>,
  audioFrame: number,
  fps: number,
): number {
  const safeFrame = Math.max(0, audioFrame);
  const bins = visualizeAudio({
    audioData,
    frame: safeFrame,
    fps,
    numberOfSamples: 32,
    optimizeFor: 'accuracy',
  });
  // 人声基频与泛音主要集中在低中频段（前 14 个 bin）
  let sum = 0;
  const count = Math.min(14, bins.length);
  for (let i = 0; i < count; i += 1) {
    sum += bins[i];
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Nomi·诺米角色主持人组件：
 * 完全静态的官方透明立绘，仅根据配音真实振幅驱动精准口型切换（无任何身体晃动/抖动）。
 */
export const NomiPresenter: React.FC<NomiPresenterProps> = ({
  bubble,
  side = 'left',
  audioFile,
  audioStartFrame,
  audioFrames,
  scale = 1,
  bottomOffset = 46,
  hideBubble = false,
  bubbleTop = 82,
  bubbleWidth = 310,
  enableMouthAnimation = true,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const audioData = useAudioData(audioFile ? staticFile(audioFile) : '');
  const inAudioWindow = frame >= audioStartFrame && frame < audioStartFrame + audioFrames;

  let activeViseme: MouthViseme | null = null;
  let isSpeaking = inAudioWindow;

  if (enableMouthAnimation && audioData && inAudioWindow) {
    const audioFrame = frame - audioStartFrame;
    const prevEnergy = audioFrame > 0 ? sampleFrameEnergy(audioData, audioFrame - 1, fps) : 0;
    const curEnergy = sampleFrameEnergy(audioData, audioFrame, fps);
    const nextEnergy = sampleFrameEnergy(audioData, audioFrame + 1, fps);
    const energy = prevEnergy * 0.25 + curEnergy * 0.5 + nextEnergy * 0.25;

    if (energy >= 0.11) {
      activeViseme = OPEN_VISEMES[Math.floor(audioFrame / 4) % OPEN_VISEMES.length];
    } else if (energy >= 0.035) {
      activeViseme = MID_VISEMES[Math.floor(audioFrame / 3) % MID_VISEMES.length];
    } else {
      isSpeaking = false;
    }
  }

  // 仅保留极轻柔的入场透明度淡入，人物位置与形态 100% 静态固定
  const fadeOpacity = interpolate(frame, [0, 8], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const bubbleOpacity = interpolate(frame, [4, 14], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const charWidth = Math.round(480 * scale);
  const charHeight = Math.round(720 * scale);

  const horizontalStyle: React.CSSProperties =
    side === 'left'
      ? { left: 20 }
      : side === 'right'
        ? { right: 20 }
        : { left: '50%', transform: 'translateX(-50%)' };

  const bubblePosStyle: React.CSSProperties =
    side === 'right'
      ? { right: charWidth - 74, top: bubbleTop, textAlign: 'left' }
      : { left: charWidth - 74, top: bubbleTop, textAlign: 'left' };

  const visemeSpec = activeViseme ? VISEME_SPECS[activeViseme] : null;

  return (
    <div
      style={{
        position: 'absolute',
        bottom: bottomOffset,
        width: charWidth,
        height: charHeight,
        zIndex: 25,
        pointerEvents: 'none',
        ...horizontalStyle,
      }}
    >
      {/* 角色背后的柔和静态暖橙光晕 */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '36%',
          width: 340 * scale,
          height: 340 * scale,
          transform: 'translate(-50%, -50%)',
          borderRadius: '50%',
          background:
            'radial-gradient(circle, rgba(251, 148, 102, 0.24) 0%, rgba(247, 166, 124, 0.07) 52%, transparent 75%)',
          filter: 'blur(20px)',
          opacity: fadeOpacity,
        }}
      />

      {/* Nomi·诺米 官方静态透明立绘 + 精准百分比口型覆层（底部柔和渐隐） */}
      <div
        style={{
          position: 'relative',
          width: charWidth,
          height: charHeight,
          opacity: fadeOpacity,
          maskImage: 'linear-gradient(to bottom, black 0%, black 70%, transparent 96%)',
          WebkitMaskImage: 'linear-gradient(to bottom, black 0%, black 70%, transparent 96%)',
        }}
      >
        <Img
          src={staticFile('assets/nomi-character.png')}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            filter: 'drop-shadow(0 18px 36px rgba(0, 0, 0, 0.45))',
          }}
        />

        {visemeSpec ? (
          <>
            <Img src={staticFile('assets/mouth/mouth-blank.png')} style={MOUTH_BLANK_STYLE} />
            <Img
              src={staticFile(visemeSpec.file)}
              style={{
                position: 'absolute',
                left: visemeSpec.left,
                top: visemeSpec.top,
                width: visemeSpec.width,
                height: visemeSpec.height,
                pointerEvents: 'none',
              }}
            />
          </>
        ) : null}
      </div>

      {/* 玻璃态对话气泡（静态位置 + 淡入） */}
      {!hideBubble && bubble ? (
        <div
          style={{
            position: 'absolute',
            ...bubblePosStyle,
            width: bubbleWidth,
            padding: '14px 18px',
            borderRadius: 18,
            backgroundColor: 'rgba(30, 24, 20, 0.88)',
            border: `1px solid ${isSpeaking ? BRAND.borderAccent : BRAND.borderSubtle}`,
            boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45)',
            backdropFilter: 'blur(12px)',
            opacity: bubbleOpacity,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 6,
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                backgroundColor: isSpeaking ? BRAND.orange : BRAND.peach,
                boxShadow: isSpeaking ? `0 0 10px ${BRAND.orange}` : 'none',
              }}
            />
            <span
              style={{
                color: BRAND.orange,
                fontSize: 13,
                fontWeight: 700,
                fontFamily: FONT_SANS,
                letterSpacing: '0.02em',
              }}
            >
              Nomi·诺米
            </span>
          </div>
          <div
            style={{
              color: BRAND.cream,
              fontSize: 17,
              lineHeight: 1.5,
              fontWeight: 500,
              fontFamily: FONT_SANS,
              whiteSpace: 'pre-line',
            }}
          >
            {bubble}
          </div>
        </div>
      ) : null}
    </div>
  );
};
