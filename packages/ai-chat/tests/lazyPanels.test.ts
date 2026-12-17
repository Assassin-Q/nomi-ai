import { describe, expect, it, vi } from 'vitest';

describe('lazyPanels selective prefetch', () => {
  it('does not prefetch default lazy components during prefetchPanels(), only idle ones', async () => {
    vi.resetModules();
    vi.doMock('../src/components/Conversation/markdownHighlight', () => ({
      loadHighlighter: vi.fn(async () => undefined),
    }));
    const { lazyComponent, prefetchPanels } = await import('../src/components/lazyPanels');

    const defaultLoader = vi.fn(async () => () => null);
    const idleLoader = vi.fn(async () => () => null);

    lazyComponent(defaultLoader);
    lazyComponent(idleLoader, { prefetch: 'idle' });

    prefetchPanels();
    await Promise.resolve();

    expect(defaultLoader).not.toHaveBeenCalled();
    expect(idleLoader).toHaveBeenCalledTimes(1);
  });
});
