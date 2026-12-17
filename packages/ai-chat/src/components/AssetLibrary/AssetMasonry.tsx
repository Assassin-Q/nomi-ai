import { t } from '@nomi-ai/ui';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { hostAssetUrl } from '../../services/api';

import { CATEGORY_LABEL } from './categories';
import { SourceBadge, type AssetItem } from './ImageViewer';
import styles from './index.module.css';
import { layoutMasonry, ratioOf } from './masonry';

/** 图片间距（px），与 --cd-space-3 一致 */
const GAP = 12;
const VIRTUALIZE_MIN_ITEMS = 40;
const VIRTUALIZE_OVERSCAN_PX = 400;

/**
 * 图片瀑布流（用于「图片」专属标签页）：每张图按真实分辨率的宽高比显示，
 * 左上角分类标签，底部渐变层显示来源与分辨率。
 */
export const AssetMasonry: React.FC<{ items: AssetItem[]; onOpen: (x: AssetItem) => void }> = ({
  items,
  onOpen,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({});
  const pendingSizesRef = useRef<Record<string, { w: number; h: number }>>({});
  const loadRafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scrollEl = el.parentElement;
    const measure = () => {
      setWidth(el.clientWidth);
      setViewportH(scrollEl?.clientHeight ?? 0);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    if (scrollEl && scrollEl !== el) ro?.observe(scrollEl);
    let scrollRaf: number | null = null;
    const onScroll = () => {
      if (scrollRaf !== null) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        if (scrollEl) setScrollTop(scrollEl.scrollTop);
      });
    };
    scrollEl?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro?.disconnect();
      scrollEl?.removeEventListener('scroll', onScroll);
      if (scrollRaf !== null) cancelAnimationFrame(scrollRaf);
    };
  }, []);

  useEffect(
    () => () => {
      if (loadRafRef.current !== null) cancelAnimationFrame(loadRafRef.current);
      loadRafRef.current = null;
      pendingSizesRef.current = {};
    },
    [],
  );

  const sizeOf = useCallback(
    (x: AssetItem) => (x.width && x.height ? { w: x.width, h: x.height } : sizes[x.file]),
    [sizes],
  );
  const ratios = useMemo(
    () =>
      items.map((x) => {
        const s = sizeOf(x);
        return s ? s.w / s.h : (ratioOf(x.aspect) ?? 1);
      }),
    [items, sizeOf],
  );
  const layout = useMemo(() => layoutMasonry(ratios, width, GAP, 0), [ratios, width]);

  const onLoad = (file: string, img: HTMLImageElement) => {
    const { naturalWidth: w, naturalHeight: h } = img;
    if (w <= 0 || h <= 0) return;
    const queued = pendingSizesRef.current[file];
    if (queued && queued.w === w && queued.h === h) return;
    pendingSizesRef.current[file] = { w, h };
    if (loadRafRef.current !== null) return;
    loadRafRef.current = requestAnimationFrame(() => {
      loadRafRef.current = null;
      const batch = pendingSizesRef.current;
      pendingSizesRef.current = {};
      const entries = Object.entries(batch);
      if (entries.length === 0) return;
      setSizes((prev) => {
        let changed = false;
        let next = prev;
        for (const [k, v] of entries) {
          if (prev[k]?.w === v.w && prev[k]?.h === v.h) continue;
          if (!changed) {
            next = { ...prev };
            changed = true;
          }
          next[k] = v;
        }
        return changed ? next : prev;
      });
    });
  };

  const virtualize = viewportH > 0 && items.length > VIRTUALIZE_MIN_ITEMS;
  const minY = scrollTop - VIRTUALIZE_OVERSCAN_PX;
  const maxY = scrollTop + viewportH + VIRTUALIZE_OVERSCAN_PX;

  return (
    <div
      ref={ref}
      className={styles.masonry}
      style={{ height: layout.height }}
      data-testid="asset-grid"
    >
      {items.map((x, i) => {
        const pos = layout.items[i]!;
        if (virtualize && (pos.top + pos.height < minY || pos.top > maxY)) {
          return null;
        }
        const size = sizeOf(x);
        const label = x.prompt ?? x.file;
        return (
          <button
            key={x.file}
            type="button"
            className={styles.tile}
            style={{ left: pos.left, top: pos.top, width: pos.width, height: pos.height }}
            onClick={() => onOpen(x)}
            aria-label={label}
            data-testid={`asset-${x.file}`}
          >
            <span className={styles.frame}>
              <img
                src={hostAssetUrl(x.url)}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onLoad={(e) => onLoad(x.file, e.currentTarget)}
              />
              {x.category && (
                <span className={styles.catChip}>{t(CATEGORY_LABEL[x.category])}</span>
              )}
              <span className={styles.overlay}>
                <span className={styles.overlayMeta}>
                  <SourceBadge source={x.source} />
                  <span className={styles.res} data-testid="asset-resolution">
                    {size ? `${size.w} × ${size.h}` : (x.aspect ?? '')}
                  </span>
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
};
