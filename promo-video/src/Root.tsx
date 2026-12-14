import React from 'react';
import { Composition } from 'remotion';

import { TOTAL_DURATION_FRAMES, VIDEO_FPS } from './data/narration';
import { NomiAgentsPromo } from './NomiAgentsPromo';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="NomiAgentsPromo"
      component={NomiAgentsPromo}
      durationInFrames={TOTAL_DURATION_FRAMES}
      fps={VIDEO_FPS}
      width={1920}
      height={1080}
    />
  );
};
