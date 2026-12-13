// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { restoreChatImages, restoreHarnessImages } from '../src/services/chatImages';

import { installFakeApi, resetFakeApi } from './helpers/fakeApi';

vi.mock('../src/services/api', async () => (await import('./helpers/fakeApi')).fakeApiModule());

const ATT_ID = '0123456789abcdef01234567';
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

afterEach(() => {
  resetFakeApi();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('restoreChatImages', () => {
  it('同会话 scoped attachment 直接复用 conversation-attachment 引用，不发起网络请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const out = await restoreChatImages(
      [
        {
          url: `chat-asset://attachments/c1/${ATT_ID}`,
          thumb: `chat-asset://attachments/c1/${ATT_ID}`,
          width: 100,
          height: 80,
          source: 'paste',
        },
      ],
      'c1',
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      attachmentId: ATT_ID,
      data: `conversation-attachment:${ATT_ID}`,
      url: `chat-asset://attachments/c1/${ATT_ID}`,
      thumb: `chat-asset://attachments/c1/${ATT_ID}`,
      width: 100,
      height: 80,
      source: 'paste',
    });
  });

  it('旧版 chat-asset://images/... 经 fetch 拉取原图并保留 url 与 base64', async () => {
    const rawBytes = Uint8Array.from(atob(TINY_PNG_B64), (c) => c.charCodeAt(0));
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ 'content-type': 'image/png' }),
      arrayBuffer: async () => rawBytes.buffer,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const out = await restoreChatImages(
      [
        {
          url: 'chat-asset://images/user-old.png',
          thumb: `data:image/jpeg;base64,${TINY_PNG_B64}`,
          width: 64,
          height: 64,
          source: 'snip',
        },
      ],
      'c1',
    );

    expect(fetchMock).toHaveBeenCalledWith('chat-asset://images/user-old.png');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      mime: 'image/png',
      data: TINY_PNG_B64,
      url: 'chat-asset://images/user-old.png',
      thumb: `data:image/jpeg;base64,${TINY_PNG_B64}`,
      source: 'snip',
    });
  });

  it('fetch 失败或无 url 时回退解析 data: thumb；全部恢复失败时抛错', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );

    const fallback = await restoreChatImages(
      [
        {
          url: 'chat-asset://images/user-missing.png',
          thumb: `data:image/png;base64,${TINY_PNG_B64}`,
          width: 32,
          height: 32,
        },
      ],
      'c1',
    );
    expect(fallback).toHaveLength(1);
    expect(fallback[0]).toMatchObject({
      mime: 'image/png',
      data: TINY_PNG_B64,
      thumb: `data:image/png;base64,${TINY_PNG_B64}`,
    });

    await expect(
      restoreChatImages(
        [
          {
            url: 'chat-asset://images/user-missing.png',
            thumb: 'chat-asset://images/user-missing.png',
            width: 32,
            height: 32,
          },
        ],
        'c1',
      ),
    ).rejects.toThrow('Failed to restore attached images for resend');
  });
});

describe('restoreHarnessImages', () => {
  it('恢复 scoped attachment、chat-asset://images 原图与 data: thumb，跳过 unavailable 条目', async () => {
    const fake = installFakeApi({
      'conversations.attachmentRead': () => ({
        attachment: { id: ATT_ID, name: 'a.png', mime: 'image/png', size: 68 },
        data: TINY_PNG_B64,
      }),
    });
    const rawBytes = Uint8Array.from(atob(TINY_PNG_B64), (c) => c.charCodeAt(0));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        headers: new Headers({ 'content-type': 'image/png' }),
        arrayBuffer: async () => rawBytes.buffer,
      })),
    );

    const out = await restoreHarnessImages([
      {
        unavailable: true,
        thumb: '',
        width: 10,
        height: 10,
      },
      {
        url: `chat-asset://attachments/c_cli/${ATT_ID}`,
        thumb: `chat-asset://attachments/c_cli/${ATT_ID}`,
        width: 100,
        height: 80,
        source: 'paste',
      },
      {
        url: 'chat-asset://images/user-legacy.png',
        thumb: `data:image/jpeg;base64,${TINY_PNG_B64}`,
        width: 50,
        height: 50,
      },
    ]);

    expect(fake.inputs('conversations.attachmentRead')).toEqual([
      { id: 'c_cli', attachmentId: ATT_ID },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      mime: 'image/png',
      data: TINY_PNG_B64,
      url: `chat-asset://attachments/c_cli/${ATT_ID}`,
      thumb: `data:image/png;base64,${TINY_PNG_B64}`,
      source: 'paste',
    });
    expect(out[1]).toMatchObject({
      mime: 'image/png',
      data: TINY_PNG_B64,
      url: 'chat-asset://images/user-legacy.png',
      thumb: `data:image/jpeg;base64,${TINY_PNG_B64}`,
    });
  });

  it('无 url 时回退解析 data: thumb；全部恢复失败时抛错', async () => {
    const out = await restoreHarnessImages([
      {
        thumb: `data:image/png;base64,${TINY_PNG_B64}`,
        width: 24,
        height: 24,
        source: 'file',
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      mime: 'image/png',
      data: TINY_PNG_B64,
      thumb: `data:image/png;base64,${TINY_PNG_B64}`,
      source: 'file',
    });

    await expect(
      restoreHarnessImages([
        {
          url: 'chat-asset://images/missing.png',
          thumb: 'chat-asset://images/missing.png',
          width: 24,
          height: 24,
        },
      ]),
    ).rejects.toThrow('Failed to restore attached images for resend');
  });
});
