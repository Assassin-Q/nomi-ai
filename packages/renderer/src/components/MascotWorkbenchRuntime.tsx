import type React from 'react';
import { useEffect, useState } from 'react';

import { api, hasTransport, hostAssetUrl } from '../services/api';

type WorkbenchSnippet = Awaited<ReturnType<typeof api.workbench.get>>['cssSnippets'][number];

const SNIPPET_ATTR = 'data-nomi-snippet';

function rewriteCssAssetUrls(css: string): string {
  return css.replace(
    /url\(\s*(['"]?)((?:plugin|workbench-asset):\/\/[^)'"\s]+)\1\s*\)/gi,
    (_m, _q, rawUrl: string) => `url("${hostAssetUrl(rawUrl).replace(/"/g, '\\"')}")`,
  );
}

function clearMascotSnippets(): void {
  if (typeof document === 'undefined') return;
  for (const el of document.head.querySelectorAll(`style[${SNIPPET_ATTR}]`)) {
    el.remove();
  }
}

export const MascotWorkbenchRuntime: React.FC = () => {
  const [safeMode, setSafeMode] = useState(false);
  const [snippets, setSnippets] = useState<WorkbenchSnippet[]>([]);

  useEffect(() => {
    if (!hasTransport()) return;
    let cancelled = false;
    void api.workbench
      .get()
      .then((wb) => {
        if (cancelled) return;
        setSafeMode(wb.safeMode);
        setSnippets(wb.cssSnippets);
      })
      .catch(() => {});
    const off = api.on('workbench.changed', (wb) => {
      if (cancelled) return;
      setSafeMode(wb.safeMode);
      setSnippets(wb.cssSnippets);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  useEffect(() => {
    clearMascotSnippets();
    if (safeMode || typeof document === 'undefined') return;
    const active = snippets
      .filter((s) => s.enabled && (s.scope === 'global' || s.scope === 'mascot') && s.code.trim())
      .sort((a, b) => a.priority - b.priority);
    for (const item of active) {
      const styleEl = document.createElement('style');
      styleEl.setAttribute(SNIPPET_ATTR, `mascot:${item.id}`);
      styleEl.textContent = rewriteCssAssetUrls(item.code);
      document.head.appendChild(styleEl);
    }
    return clearMascotSnippets;
  }, [safeMode, snippets]);

  return null;
};
