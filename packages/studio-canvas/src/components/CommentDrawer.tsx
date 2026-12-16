import React, { useState } from 'react';

import { tr } from '../locales';
import type { StudioAnnotation, StudioItem } from '../types';

export const CommentDrawer: React.FC<{
  locale: string;
  items: StudioItem[];
  selectedItemId: string | null;
  annotations: StudioAnnotation[];
  onAddComment: (itemId: string, body: string) => void;
  onReplyComment: (annotationId: string, body: string) => void;
  onResolveComment: (annotationId: string) => void;
  onClose: () => void;
}> = ({
  locale,
  items,
  selectedItemId,
  annotations,
  onAddComment,
  onReplyComment,
  onResolveComment,
  onClose,
}) => {
  const [draft, setDraft] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const targetItemId = selectedItemId ?? items[0]?.id ?? '';
  const shown = selectedItemId
    ? annotations.filter((a) => a.itemId === selectedItemId)
    : annotations;

  return (
    <aside className="floating-drawer floating-drawer--right" data-testid="comment-drawer">
      <div className="drawer-head">
        <span>{tr(locale, 'comments.title')}</span>
        <button type="button" className="tb-btn" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="drawer-body">
        {targetItemId && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <textarea
              className="textarea"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={tr(locale, 'comments.placeholder')}
              data-testid="comment-draft-input"
            />
            <button
              type="button"
              className="tb-btn tb-btn--primary"
              disabled={!draft.trim()}
              data-testid="comment-submit-btn"
              onClick={() => {
                const body = draft.trim();
                if (!body) return;
                onAddComment(targetItemId, body);
                setDraft('');
              }}
            >
              {tr(locale, 'comments.submit')}
            </button>
          </div>
        )}

        {shown.length === 0 ? (
          <p style={{ margin: 0, fontSize: 12, opacity: 0.7 }}>{tr(locale, 'comments.empty')}</p>
        ) : (
          shown.map((ann) => (
            <div key={ann.id} className="comment-card" data-testid={`comment-card-${ann.id}`}>
              <div
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <strong>{ann.author}</strong>
                {ann.status === 'open' ? (
                  <button
                    type="button"
                    className="tb-btn"
                    data-testid={`comment-resolve-${ann.id}`}
                    onClick={() => onResolveComment(ann.id)}
                  >
                    {tr(locale, 'comments.resolve')}
                  </button>
                ) : (
                  <span style={{ opacity: 0.65 }}>{tr(locale, 'comments.resolved')}</span>
                )}
              </div>
              <div>{ann.body}</div>
              {ann.replies.map((r) => (
                <div key={r.id} style={{ paddingLeft: 8, borderLeft: '2px solid #cbd5e1' }}>
                  <strong>{r.author}:</strong> {r.body}
                </div>
              ))}
              {ann.status === 'open' && (
                <div style={{ display: 'flex', gap: 4 }}>
                  <input
                    className="input"
                    value={replyDrafts[ann.id] ?? ''}
                    onChange={(e) =>
                      setReplyDrafts((prev) => ({ ...prev, [ann.id]: e.target.value }))
                    }
                    placeholder={tr(locale, 'comments.replyPlaceholder')}
                  />
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() => {
                      const body = (replyDrafts[ann.id] ?? '').trim();
                      if (!body) return;
                      onReplyComment(ann.id, body);
                      setReplyDrafts((prev) => ({ ...prev, [ann.id]: '' }));
                    }}
                  >
                    {tr(locale, 'comments.reply')}
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
