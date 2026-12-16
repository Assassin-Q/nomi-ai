/** 素材库页主体（瀑布流、筛选、查看器）：首次打开素材库时才加载（见 index.tsx 的 useAssetLibraryHost） */
import { Badge, Icon, Select, t } from '@nomi-ai/ui';
import {
  IconDatabase as Database,
  IconFileText as FileText,
  IconLayoutBoard as LayoutBoard,
  IconLibraryPhoto as Images,
  IconPhoto as Photo,
  IconPresentation as Presentation,
  IconSearch as Search,
  IconStack2 as Stack2,
  IconTable as TableIcon,
  IconWorld as World,
} from '@tabler/icons-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { hostAssetUrl } from '../../services/api';
import {
  ARTIFACT_KINDS,
  artifactKindLabelKey,
  studioTypeToArtifactKind,
  useSessionArtifacts,
  type ArtifactKind,
} from '../../services/artifacts';
import type { StudioDocIndexEntry } from '../../services/studio';

import { ASSET_CATEGORIES, CATEGORY_LABEL, formatBytes, type AssetCategory } from './categories';
import { DocumentPreview } from './DocumentPreview';
import { ImageViewer, SourceBadge, sourceName, type AssetItem } from './ImageViewer';
import styles from './index.module.css';
import { layoutMasonry, ratioOf } from './masonry';
import { useAssets } from './useAssets';

/** 图片间距（px），与 --cd-space-3 一致 */
const GAP = 12;
const VIRTUALIZE_MIN_ITEMS = 40;
const VIRTUALIZE_OVERSCAN_PX = 400;

/**
 * 瀑布流：每张图按真实分辨率的宽高比显示（内核读过文件头就直接用，没有时用加载后的、再没有用画幅占位）。
 * 信息收在图片里：左上分类，底部渐变里是来源与分辨率（提示词在查看器里看）
 */
const AssetMasonry: React.FC<{ items: AssetItem[]; onOpen: (x: AssetItem) => void }> = ({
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

type CategoryFilter = AssetCategory | 'all';
type VaultKindFilter = ArtifactKind | 'all';

function studioKindIcon(kind: ArtifactKind) {
  switch (kind) {
    case 'canvas':
      return LayoutBoard;
    case 'slides':
      return Presentation;
    case 'doc':
      return FileText;
    case 'web':
      return World;
    case 'sheet':
      return TableIcon;
    case 'image':
      return Photo;
    default:
      return Stack2;
  }
}

/** 主区整页 */
export const AssetLibraryPage: React.FC<{
  active: boolean;
  onBack: () => void;
  /** 以此修改 / 作为参考：回到对话并把这句话填进输入框 */
  onCompose?: (text: string) => void;
  /** 从产物库点击某份 Studio 文档：回到对话并在右侧工作区打开 */
  onOpenStudioDoc?: (doc: StudioDocIndexEntry) => void;
  /** 从搜索打开某张图（nonce 变了就再打开一次） */
  focus?: { file: string; nonce: number } | null;
}> = ({ active, onBack, onCompose, onOpenStudioDoc, focus }) => {
  const { items, reload } = useAssets(active);
  const { studioDocs } = useSessionArtifacts({ scopeMode: 'all', active, includeImages: false });
  const [vaultKind, setVaultKind] = useState<VaultKindFilter>('all');
  const [source, setSource] = useState<string>('all');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<AssetItem | null>(null);
  const [preview, setPreview] = useState<string>();
  // 从搜索打开某张图：列表到了之后在查看器里打开它
  const [focusSeen, setFocusSeen] = useState<number | undefined>(undefined);
  const focused = focus && items?.find((x) => x.file === focus.file);
  if (focus && focused && focus.nonce !== focusSeen) {
    setFocusSeen(focus.nonce);
    setPreview(undefined);
    setCurrent(focused);
  }
  const all = useMemo(() => items ?? [], [items]);
  const sources = useMemo(() => [...new Set(all.map((x) => x.source))], [all]);
  // 来源与搜索先筛，分类标签上的数字按筛过的算
  const base = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter(
      (x) =>
        (source === 'all' || x.source === source) &&
        (!q ||
          [x.prompt ?? '', x.file, x.model ?? '', ...(x.tags ?? [])]
            .join('\n')
            .toLowerCase()
            .includes(q)),
    );
  }, [all, source, query]);
  const counts = useMemo(() => {
    const m = new Map<CategoryFilter, number>([['all', base.length]]);
    for (const x of base) if (x.category) m.set(x.category, (m.get(x.category) ?? 0) + 1);
    return m;
  }, [base]);
  const shown = category === 'all' ? base : base.filter((x) => x.category === category);
  const usedBytes = useMemo(() => all.reduce((n, x) => n + (x.bytes || 0), 0), [all]);
  const queryStudioDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return studioDocs.filter((doc) => {
      if (!q) return true;
      return doc.title.toLowerCase().includes(q) || doc.studioType.toLowerCase().includes(q);
    });
  }, [studioDocs, query]);
  const filteredStudioDocs = useMemo(() => {
    if (vaultKind === 'all') return queryStudioDocs;
    return queryStudioDocs.filter((doc) => studioTypeToArtifactKind(doc.studioType) === vaultKind);
  }, [queryStudioDocs, vaultKind]);
  const vaultKindCounts = useMemo(() => {
    const m = new Map<VaultKindFilter, number>([['all', queryStudioDocs.length + base.length]]);
    for (const k of ARTIFACT_KINDS) m.set(k, k === 'image' ? base.length : 0);
    for (const doc of queryStudioDocs) {
      const k = studioTypeToArtifactKind(doc.studioType);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [queryStudioDocs, base.length]);
  const showStudioSection =
    studioDocs.length > 0 && vaultKind !== 'image' && filteredStudioDocs.length > 0;
  const showImageSection = vaultKind === 'all' || vaultKind === 'image';
  // 回对话：导航栏的「对话」，或者没开查看器时按 Esc
  useEffect(() => {
    if (!active || current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (preview) setPreview(undefined);
        else onBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, current, onBack, preview]);
  return (
    <section
      className={styles.page}
      aria-label={t('ui.media.asset-library')}
      data-testid="asset-library"
    >
      {preview && active && (
        <DocumentPreview key={preview} docId={preview} onBack={() => setPreview(undefined)} />
      )}
      <div style={{ display: preview ? 'none' : 'contents' }}>
        <header className={styles.pageHead}>
          <span className={styles.headIcon} aria-hidden>
            <Icon icon={Images} size={22} />
          </span>
          <div className={styles.headText}>
            <h2 className={styles.pageTitle}>{t('ui.media.asset-library')}</h2>
            <p className={styles.subtitle}>{t('ui.media.asset-library-subtitle')}</p>
          </div>
          <span className={styles.spacer} />
          <label className={styles.search}>
            <Icon icon={Search} size={15} />
            <input
              className={styles.searchInput}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('ui.media.search-assets')}
              aria-label={t('ui.media.search-assets')}
              data-testid="asset-search"
            />
          </label>
          {showImageSection && sources.length > 1 && (
            <Select
              size="sm"
              className={styles.sourceSelect}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label={t('ui.usage-tools.filter-by-source')}
              options={[
                { value: 'all', label: t('ui.usage-tools.all-sources') },
                ...sources.map((s) => ({ value: s, label: sourceName(s) })),
              ]}
              data-testid="asset-source-filter"
            />
          )}
        </header>
        {studioDocs.length > 0 && (
          <div className={styles.toolbar} data-testid="vault-kind-bar">
            <div
              className={styles.chips}
              role="group"
              aria-label={t('ui.session-workspace.artifacts-kinds')}
            >
              {(['all', ...ARTIFACT_KINDS] as VaultKindFilter[]).map((k) => {
                const count = vaultKindCounts.get(k) ?? 0;
                if (k !== 'all' && count === 0) return null;
                return (
                  <button
                    key={k}
                    type="button"
                    className={styles.chip}
                    aria-pressed={vaultKind === k}
                    onClick={() => setVaultKind(k)}
                    data-testid={`vault-kind-${k}`}
                  >
                    {k === 'all' ? t('ui.providers-schedule.all') : t(artifactKindLabelKey(k))}
                    <span className={styles.chipCount}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {showImageSection && (vaultKind === 'image' || !studioDocs.length) && (
          <div className={styles.toolbar}>
            <div className={styles.chips} role="group" aria-label={t('ui.media.category')}>
              {(['all', ...ASSET_CATEGORIES] as CategoryFilter[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  className={styles.chip}
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  data-testid={`asset-category-${c}`}
                >
                  {c === 'all' ? t('ui.providers-schedule.all') : t(CATEGORY_LABEL[c])}
                  <span className={styles.chipCount}>{counts.get(c) ?? 0}</span>
                </button>
              ))}
            </div>
            <span className={styles.spacer} />
            {items && (
              <span className={styles.usage} data-testid="asset-usage">
                <Icon icon={Database} size={15} />
                {t('ui.media.used-space')}
                <strong className={styles.usageValue}>{formatBytes(usedBytes)}</strong>
              </span>
            )}
          </div>
        )}
        <div className={styles.pageBody}>
          <div className={styles.gridWrap}>
            {showStudioSection && (
              <div className={styles.studioSection} data-testid="vault-studio-section">
                <h3 className={styles.studioSectionTitle}>
                  {t('ui.session-workspace.artifacts-tab')} ({filteredStudioDocs.length})
                </h3>
                <div className={styles.studioGrid}>
                  {filteredStudioDocs.map((doc) => {
                    const k = studioTypeToArtifactKind(doc.studioType);
                    const IconComp = studioKindIcon(k);
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        className={styles.studioCard}
                        data-testid={`vault-studio-${doc.id}`}
                        onClick={() =>
                          doc.studioType === 'markdown'
                            ? setPreview(doc.id)
                            : onOpenStudioDoc?.(doc)
                        }
                      >
                        <div className={styles.studioCardHead}>
                          <span className={styles.studioCardIcon} aria-hidden>
                            <Icon icon={IconComp} size={16} />
                          </span>
                          <span className={styles.studioCardTitle}>{doc.title}</span>
                        </div>
                        <div className={styles.studioCardMeta}>
                          <Badge tone="neutral">{t(artifactKindLabelKey(k))}</Badge>
                          <span>v{doc.contentVersion ?? doc.headRevision}</span>
                          <span>
                            {t('ui.session-workspace.artifacts-items-count', doc.itemCount)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {showImageSection ? (
              items !== null && !shown.length ? (
                showStudioSection ? null : (
                  <p className={styles.empty} data-testid="asset-empty">
                    {all.length ? t('ui.media.no-matching-images') : t('ui.media.no-images-yet')}
                  </p>
                )
              ) : (
                <AssetMasonry items={shown} onOpen={setCurrent} />
              )
            ) : !showStudioSection ? (
              <p className={styles.empty} data-testid="asset-empty">
                {t('ui.session-workspace.artifacts-empty')}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      {current && (
        <ImageViewer
          item={current}
          items={shown}
          onNavigate={setCurrent}
          onShowCategory={(c) => {
            setCurrent(null);
            setCategory(c);
          }}
          onClose={() => setCurrent(null)}
          onChange={(next) => {
            setCurrent(next);
            reload();
          }}
          {...(onCompose
            ? {
                onCompose: (text: string) => {
                  setCurrent(null);
                  onCompose(text);
                },
              }
            : {})}
        />
      )}
    </section>
  );
};
