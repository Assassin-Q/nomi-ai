import React from 'react';

import { tr } from '../locales';
import type { StudioAnnotation, StudioItem, StudioPage } from '../types';

export type OutlineFilter = 'all' | 'changed' | 'commented';

export const OutlineDrawer: React.FC<{
  locale: string;
  pages: StudioPage[];
  activePageId: string;
  items: StudioItem[];
  annotations: StudioAnnotation[];
  selectedIds: ReadonlySet<string>;
  filter: OutlineFilter;
  search: string;
  onFilterChange: (f: OutlineFilter) => void;
  onSearchChange: (q: string) => void;
  onSelectPage: (pageId: string) => void;
  onNewPage: () => void;
  onFocusItem: (item: StudioItem) => void;
  onAcceptAllChanged: () => void;
}> = ({
  locale,
  pages,
  activePageId,
  items,
  annotations,
  selectedIds,
  filter,
  search,
  onFilterChange,
  onSearchChange,
  onSelectPage,
  onNewPage,
  onFocusItem,
  onAcceptAllChanged,
}) => {
  const openByItem = new Map<string, number>();
  for (const a of annotations) {
    if (a.status === 'open') openByItem.set(a.itemId, (openByItem.get(a.itemId) ?? 0) + 1);
  }
  const changedCount = items.filter((it) => it.changed).length;
  const q = search.trim().toLowerCase();
  const filtered = items.filter((it) => {
    if (filter === 'changed' && !it.changed) return false;
    if (filter === 'commented' && !(openByItem.get(it.id) ?? 0)) return false;
    if (q && !it.title.toLowerCase().includes(q) && !it.id.toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <aside className="floating-drawer floating-drawer--left" data-testid="outline-drawer">
      <div className="drawer-head">
        <span>{tr(locale, 'outline.pages')}</span>
        <button type="button" className="tb-btn" data-testid="btn-new-page" onClick={onNewPage}>
          + {tr(locale, 'action.newPage')}
        </button>
      </div>
      <div className="drawer-body">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {pages.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`list-item ${p.id === activePageId ? 'list-item--active' : ''}`}
              data-testid={`outline-page-${p.id}`}
              onClick={() => onSelectPage(p.id)}
            >
              <span>{p.title}</span>
            </button>
          ))}
        </div>

        <input
          type="search"
          className="input"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={tr(locale, 'outline.search')}
          aria-label={tr(locale, 'outline.search')}
          data-testid="outline-search"
        />

        <div className="filter-row" role="group" aria-label={tr(locale, 'action.outline')}>
          {(['all', 'changed', 'commented'] as const).map((f) => (
            <button
              key={f}
              type="button"
              className="chip"
              aria-pressed={filter === f}
              data-testid={`outline-filter-${f}`}
              onClick={() => onFilterChange(f)}
            >
              {tr(locale, `filter.${f}`)}
            </button>
          ))}
        </div>

        {changedCount > 0 && (
          <button
            type="button"
            className="tb-btn"
            data-testid="btn-accept-all"
            onClick={onAcceptAllChanged}
          >
            {tr(locale, 'action.acceptAll')} ({changedCount})
          </button>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {filtered.length === 0 ? (
            <span style={{ fontSize: 12, opacity: 0.65 }}>{tr(locale, 'outline.empty')}</span>
          ) : (
            filtered.map((it) => {
              const pins = openByItem.get(it.id) ?? 0;
              return (
                <button
                  key={it.id}
                  type="button"
                  className={`list-item ${selectedIds.has(it.id) ? 'list-item--active' : ''}`}
                  data-testid={`outline-item-${it.id}`}
                  onClick={() => onFocusItem(it)}
                >
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {it.title || it.id}
                  </span>
                  <span style={{ fontSize: 11, opacity: 0.7 }}>
                    {it.changed ? '●' : ''}
                    {pins > 0 ? ` 💬${pins}` : ''}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
};
