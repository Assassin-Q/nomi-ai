import React from 'react';

import { tr, type LocaleKey } from '../locales';
import { CANVAS_PALETTE, type CanvasPaletteSwatch, type CanvasTool } from '../types';

const TOOLS: Array<{ id: CanvasTool; labelKey: LocaleKey; testId: string }> = [
  { id: 'select', labelKey: 'tool.select', testId: 'tool-select' },
  { id: 'pan', labelKey: 'tool.pan', testId: 'tool-pan' },
  { id: 'sticky', labelKey: 'tool.sticky', testId: 'tool-sticky' },
  { id: 'rect', labelKey: 'tool.rect', testId: 'tool-rect' },
  { id: 'ellipse', labelKey: 'tool.ellipse', testId: 'tool-ellipse' },
  { id: 'diamond', labelKey: 'tool.diamond', testId: 'tool-diamond' },
  { id: 'text', labelKey: 'tool.text', testId: 'tool-text' },
  { id: 'freehand', labelKey: 'tool.freehand', testId: 'tool-freehand' },
  { id: 'connect', labelKey: 'tool.connect', testId: 'tool-connect' },
  { id: 'comment', labelKey: 'tool.comment', testId: 'tool-comment' },
];

export const Toolbar: React.FC<{
  locale: string;
  tool: CanvasTool;
  swatch: CanvasPaletteSwatch;
  selectedCount: number;
  openCommentCount: number;
  outlineOpen: boolean;
  commentsOpen: boolean;
  onSelectTool: (tool: CanvasTool) => void;
  onSelectSwatch: (swatch: CanvasPaletteSwatch) => void;
  onToggleOutline: () => void;
  onToggleComments: () => void;
  onArrange: () => void;
  onAttachToChat: () => void;
  onAskAiComments: () => void;
  onDeleteSelected: () => void;
  onToggleExportMenu: () => void;
}> = ({
  locale,
  tool,
  swatch,
  selectedCount,
  openCommentCount,
  outlineOpen,
  commentsOpen,
  onSelectTool,
  onSelectSwatch,
  onToggleOutline,
  onToggleComments,
  onArrange,
  onAttachToChat,
  onAskAiComments,
  onDeleteSelected,
  onToggleExportMenu,
}) => (
  <div className="canvas-toolbar" role="toolbar" aria-label="Canvas tools">
    <button
      type="button"
      className="tb-btn"
      aria-pressed={outlineOpen}
      data-testid="toggle-outline"
      onClick={onToggleOutline}
    >
      {tr(locale, 'action.outline')}
    </button>
    <span className="tb-sep" />
    {TOOLS.map((item) => (
      <button
        key={item.id}
        type="button"
        className="tb-btn"
        aria-pressed={tool === item.id}
        data-testid={item.testId}
        onClick={() => onSelectTool(item.id)}
      >
        {tr(locale, item.labelKey)}
      </button>
    ))}
    <span className="tb-sep" />
    <div className="swatch-row">
      {CANVAS_PALETTE.map((sw) => (
        <button
          key={sw.id}
          type="button"
          className="swatch-btn"
          aria-label={sw.id}
          aria-pressed={swatch.id === sw.id}
          style={{ background: sw.fill, borderColor: sw.stroke }}
          onClick={() => onSelectSwatch(sw)}
        />
      ))}
    </div>
    <span className="tb-sep" />
    <button type="button" className="tb-btn" data-testid="btn-arrange" onClick={onArrange}>
      {tr(locale, 'action.arrange')}
    </button>
    <button
      type="button"
      className="tb-btn"
      disabled={selectedCount === 0}
      data-testid="btn-attach-chat"
      onClick={onAttachToChat}
    >
      {tr(locale, 'action.attach')}
    </button>
    {openCommentCount > 0 && (
      <button
        type="button"
        className="tb-btn tb-btn--primary"
        data-testid="btn-ask-ai-comments"
        onClick={onAskAiComments}
      >
        {tr(locale, 'action.askAiComments')} ({openCommentCount})
      </button>
    )}
    {selectedCount > 0 && (
      <button
        type="button"
        className="tb-btn"
        data-testid="btn-delete-selected"
        onClick={onDeleteSelected}
      >
        {tr(locale, 'action.delete')}
      </button>
    )}
    <button
      type="button"
      className="tb-btn"
      aria-pressed={commentsOpen}
      data-testid="toggle-comments"
      onClick={onToggleComments}
    >
      {tr(locale, 'action.comments')}
      {openCommentCount > 0 ? ` (${openCommentCount})` : ''}
    </button>
    <button
      type="button"
      className="tb-btn"
      data-testid="btn-export-menu"
      onClick={onToggleExportMenu}
    >
      {tr(locale, 'action.export')}
    </button>
  </div>
);
