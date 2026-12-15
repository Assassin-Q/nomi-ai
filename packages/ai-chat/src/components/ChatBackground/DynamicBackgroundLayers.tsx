import React, { useEffect, useRef, useSyncExternalStore } from 'react';

import { hostAssetUrl } from '../../services/api';
import { getInstalledPlugins, subscribePlugins, withPluginRevision } from '../../services/plugins';
import type { WorkbenchBackgroundLayer } from '../../services/workbench';

import styles from './DynamicBackgroundLayers.module.css';
import { ShaderCanvas } from './ShaderCanvas';

const VideoLayer: React.FC<{ layer: WorkbenchBackgroundLayer }> = ({ layer }) => {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.playbackRate = layer.playbackRate || 1;
    const onVis = () => {
      if (document.hidden) v.pause();
      else void v.play().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [layer.playbackRate]);

  if (!layer.src) return null;
  return (
    <video
      ref={ref}
      className={styles.media}
      src={hostAssetUrl(layer.src)}
      autoPlay
      loop
      muted
      playsInline
    />
  );
};

const HtmlLayer: React.FC<{ layer: WorkbenchBackgroundLayer; inline?: boolean }> = ({
  layer,
  inline = false,
}) => {
  const ref = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => {
    const frame = ref.current;
    if (!frame?.contentWindow) return;
    frame.contentWindow.postMessage(
      {
        type: 'nomi:bg-state',
        hour: new Date().getHours(),
      },
      '*',
    );
  }, [layer.htmlCode]);

  const doc = layer.htmlCode?.trim();
  const src = layer.src ? hostAssetUrl(layer.src) : undefined;
  if (!doc && !src) return null;

  return (
    <iframe
      ref={ref}
      title={layer.name || 'Workbench Background'}
      className={`${styles.media} ${layer.interactive && !inline ? styles.interactive : ''}`}
      sandbox="allow-scripts"
      srcDoc={doc || undefined}
      src={!doc ? src : undefined}
    />
  );
};

export interface DynamicBackgroundLayersProps {
  layers: WorkbenchBackgroundLayer[];
  inline?: boolean;
}

export const DynamicBackgroundLayers: React.FC<DynamicBackgroundLayersProps> = ({
  layers,
  inline = false,
}) => {
  const plugins = useSyncExternalStore(subscribePlugins, getInstalledPlugins);
  const active = layers.filter((l) => l.enabled);
  if (active.length === 0) return null;

  return (
    <div
      className={inline ? styles.rootInline : styles.root}
      data-testid={inline ? 'workbench-bg-layers-inline' : 'workbench-bg-layers'}
      aria-hidden="true"
    >
      {active.map((layer) => {
        const pluginId = layer.src?.match(/^plugin:\/\/([^/]+)\//)?.[1];
        const revision = pluginId
          ? plugins.find((p) => p.id === pluginId)?.runtimeRevision
          : undefined;
        const revisedLayer =
          revision && layer.src
            ? { ...layer, src: withPluginRevision(layer.src, revision) }
            : layer;
        const layerStyle: React.CSSProperties = {
          opacity: layer.opacity,
          filter: layer.blur > 0 ? `blur(${layer.blur}px)` : undefined,
          mixBlendMode: (layer.blendMode || 'normal') as React.CSSProperties['mixBlendMode'],
          transform: layer.blur > 0 ? 'scale(1.04)' : undefined,
        };
        return (
          <div
            key={revision ? `${layer.id}:${revision}` : layer.id}
            className={styles.layer}
            style={layerStyle}
            data-bg-kind={layer.kind}
          >
            {revisedLayer.kind === 'image' && revisedLayer.src ? (
              <img className={styles.media} src={hostAssetUrl(revisedLayer.src)} alt="" />
            ) : null}
            {revisedLayer.kind === 'gradient' && revisedLayer.gradient ? (
              <div className={styles.media} style={{ background: revisedLayer.gradient }} />
            ) : null}
            {revisedLayer.kind === 'video' ? <VideoLayer layer={revisedLayer} /> : null}
            {revisedLayer.kind === 'shader' ? (
              <ShaderCanvas
                className={styles.media}
                preset={revisedLayer.shaderPreset}
                customCode={revisedLayer.shaderCode}
                speed={revisedLayer.speed}
              />
            ) : null}
            {revisedLayer.kind === 'html' ? (
              <HtmlLayer layer={revisedLayer} inline={inline} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
};
