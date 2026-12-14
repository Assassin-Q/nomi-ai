// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DirectoryDocument } from '../src/components/ResourcePreview/DirectoryDocument';
import { resourcePreviewClient } from '../src/services/resourcePreviewClient';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DirectoryDocument', () => {
  it('browses an opened folder and opens selected files in the session preview', async () => {
    const root = '/work/generated/reports';
    const child = root + '/batch-00';
    const list = vi
      .spyOn(resourcePreviewClient, 'listDirectory')
      .mockImplementation(async (_url, path) =>
        path === root
          ? {
              ok: true,
              entries: [
                { name: 'batch-00', path: child, kind: 'dir' },
                { name: 'report.html', path: root + '/report.html', kind: 'file' },
              ],
            }
          : {
              ok: true,
              entries: [{ name: 'form.html', path: child + '/form.html', kind: 'file' }],
            },
      );
    const onOpen = vi.fn();

    render(
      <DirectoryDocument
        path={root}
        url="/__nomi/preview/directory"
        scope={{ id: 'codex:test', cwd: '/work' }}
        onOpen={onOpen}
      />,
    );

    await screen.findByRole('button', { name: 'batch-00' });
    expect(screen.getByText('reports').getAttribute('aria-current')).toBe('location');
    expect(screen.getByText('generated').closest('button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'batch-00' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith('/__nomi/preview/directory', child));
    await screen.findByRole('button', { name: 'form.html' });
    fireEvent.click(screen.getByRole('button', { name: 'form.html' }));

    expect(onOpen).toHaveBeenCalledWith(child + '/form.html', { id: 'codex:test', cwd: '/work' });
    fireEvent.click(screen.getByRole('button', { name: 'reports' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith('/__nomi/preview/directory', root));
  });

  it('keeps a Windows drive root absolute when navigating to the parent folder', async () => {
    const root = 'D:\\';
    const child = 'D:\\xy';
    const list = vi
      .spyOn(resourcePreviewClient, 'listDirectory')
      .mockImplementation(async (_url, path) =>
        path === root
          ? { ok: true, entries: [{ name: 'xy', path: child, kind: 'dir' }] }
          : { ok: true, entries: [] },
      );

    render(
      <DirectoryDocument
        path={root}
        url="/__nomi/preview/directory"
        scope={{ id: 'codex:test', cwd: 'D:\\' }}
        onOpen={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'xy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'D:' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith('/__nomi/preview/directory', 'D:/'));
  });
});
