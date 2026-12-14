import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

import { PrismBackground } from './components/PrismBackground';
import { SCENE_NARRATIONS, TRANSITION_FRAMES, type SceneNarration } from './data/narration';
import { Scene1Intro } from './scenes/Scene1Intro';
import { Scene2AgentsAndModes } from './scenes/Scene2AgentsAndModes';
import { Scene3AgentBoard } from './scenes/Scene3AgentBoard';
import { Scene4Workspace } from './scenes/Scene4Workspace';
import { Scene5GatewayAndSafety } from './scenes/Scene5GatewayAndSafety';
import { Scene6Outro } from './scenes/Scene6Outro';
import { SceneOpticalThemes } from './scenes/SceneOpticalThemes';

const SCENE_COMPONENTS: Record<string, React.FC<{ narration: SceneNarration }>> = {
  intro: Scene1Intro,
  'agents-modes': Scene2AgentsAndModes,
  'agent-board': Scene3AgentBoard,
  workspace: Scene4Workspace,
  'optical-themes': SceneOpticalThemes,
  'gateway-safety': Scene5GatewayAndSafety,
  outro: Scene6Outro,
};

function resolveCurrentSceneMeta(frame: number): { index: number; label: string } {
  let cursor = 0;
  for (let i = 0; i < SCENE_NARRATIONS.length; i += 1) {
    const s = SCENE_NARRATIONS[i];
    const end = cursor + s.durationInFrames;
    if (frame < end || i === SCENE_NARRATIONS.length - 1) {
      return { index: i + 1, label: s.title };
    }
    cursor = end - TRANSITION_FRAMES;
  }
  return { index: 1, label: SCENE_NARRATIONS[0].title };
}

export const NomiAgentsPromo: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const { index, label } = resolveCurrentSceneMeta(frame);

  return (
    <AbsoluteFill>
      {/* 全局背景与进度指示 */}
      <PrismBackground
        sceneIndex={index}
        sceneLabel={label}
        progress={frame / Math.max(1, durationInFrames - 1)}
      />

      {/* 柔和环境 BGM（低音量避免盖过人声，头尾淡入淡出） */}
      <Audio
        src={staticFile('audio/bgm.mp3')}
        volume={(f) =>
          interpolate(f, [0, 45, durationInFrames - 75, durationInFrames], [0, 0.14, 0.14, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          })
        }
      />

      {/* 6 幕无缝转场串联 */}
      <TransitionSeries>
        {SCENE_NARRATIONS.map((narration, idx) => {
          const SceneComp = SCENE_COMPONENTS[narration.key] ?? Scene1Intro;
          const presentation = idx % 2 === 0 ? fade() : slide({ direction: 'from-right' });

          return (
            <React.Fragment key={narration.id}>
              <TransitionSeries.Sequence durationInFrames={narration.durationInFrames}>
                <AbsoluteFill>
                  <SceneComp narration={narration} />

                  {/* Nomi·诺米配音音轨 */}
                  <Sequence
                    from={narration.audioStartFrame}
                    durationInFrames={narration.audioFrames + 15}
                  >
                    <Audio src={staticFile(narration.audioFile)} volume={0.96} />
                  </Sequence>

                  {/* 关键节点轻微提示音点缀 */}
                  {idx === 0 ? (
                    <Sequence from={4} durationInFrames={60}>
                      <Audio src={staticFile('audio/chime.mp3')} volume={0.22} />
                    </Sequence>
                  ) : null}
                  {idx === SCENE_NARRATIONS.length - 1 ? (
                    <Sequence from={6} durationInFrames={60}>
                      <Audio src={staticFile('audio/great-job.mp3')} volume={0.24} />
                    </Sequence>
                  ) : null}
                </AbsoluteFill>
              </TransitionSeries.Sequence>

              {idx < SCENE_NARRATIONS.length - 1 ? (
                <TransitionSeries.Transition
                  presentation={presentation as never}
                  timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
                />
              ) : null}
            </React.Fragment>
          );
        })}
      </TransitionSeries>
    </AbsoluteFill>
  );
};
