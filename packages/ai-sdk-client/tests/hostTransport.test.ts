/**
 * 视图窗口契约传输：Go 宿主回环 WS 的判定与 surface 传递。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const installed = vi.fn();

vi.mock('../src/sharedTransport', () => ({
  installSharedTransport: (t: unknown) => installed(t),
}));

const fakeTransports: unknown[] = [];
vi.mock('@nomi-ai/contract', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...(actual as Record<string, unknown>),
    createWebSocketClientTransport: (options: {
      url: string;
      token: string;
      surface: string;
      onStatus?: (status: string) => void;
    }) => {
      const t = { __ws: true, ...options };
      fakeTransports.push(t);
      return t;
    },
  };
});

import {
  ensureGoHostTransport,
  installGoHostTransport,
  onGoHostTransportReconnect,
  waitGoHostTransportOpen,
} from '../src/hostTransport';

const TOKEN = 'tok_aaaaaaaaaaaaaaaa'; // 16+ 字符，满足 token 格式
const WS_URL = 'ws://127.0.0.1:9999';

function setHash(hash: string): void {
  window.location.hash = hash;
}

beforeEach(() => {
  installed.mockClear();
  fakeTransports.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  setHash('');
});

describe('installGoHostTransport', () => {
  it('片段里有回环地址与 token：装 WebSocket，surface 用窗口界面', () => {
    setHash(`#ws=${WS_URL}&token=${TOKEN}`);
    expect(installGoHostTransport('mascot')).toBe(true);
    expect(installed).toHaveBeenCalledTimes(1);
    expect(fakeTransports[0]).toMatchObject({
      __ws: true,
      url: WS_URL,
      token: TOKEN,
      surface: 'mascot',
    });
  });

  it('非回环地址 / token 不合法 / 无片段：返回 false，不装传输', () => {
    setHash('#ws=ws://10.0.0.1:9&token=' + TOKEN);
    expect(installGoHostTransport('chat')).toBe(false);
    setHash(`#ws=${WS_URL}&token=bad`);
    expect(installGoHostTransport('chat')).toBe(false);
    setHash('');
    expect(installGoHostTransport('chat')).toBe(false);
    expect(installed).not.toHaveBeenCalled();
  });

  it('没有 window（Node / SSR）：返回 false，不抛异常', () => {
    vi.stubGlobal('window', undefined);
    expect(installGoHostTransport('chat')).toBe(false);
    expect(installed).not.toHaveBeenCalled();
  });

  it('连接已 closed 时 ensureGoHostTransport 重建传输并等待就绪', async () => {
    setHash(`#ws=${WS_URL}&token=${TOKEN}`);
    expect(installGoHostTransport('chat')).toBe(true);
    const first = fakeTransports[0] as { status: string };
    first.status = 'closed';
    expect(ensureGoHostTransport()).toBe(true);
    expect(fakeTransports).toHaveLength(2);
    expect(installed).toHaveBeenCalledTimes(2);
    const second = fakeTransports[1] as {
      status: string;
      waitOpen: (ms?: number) => Promise<boolean>;
    };
    second.status = 'connecting';
    second.waitOpen = async () => true;
    await expect(waitGoHostTransportOpen(500)).resolves.toBe(true);
  });

  it('onGoHostTransportReconnect 仅在断线重连后再次 open 时触发且隔离回调异常', () => {
    setHash(`#ws=${WS_URL}&token=${TOKEN}`);
    const okListener = vi.fn();
    const badListener = vi.fn(() => {
      throw new Error('boom');
    });
    const removedListener = vi.fn();

    const offOk = onGoHostTransportReconnect(okListener);
    const offBad = onGoHostTransportReconnect(badListener);
    const offRemoved = onGoHostTransportReconnect(removedListener);
    offRemoved();

    expect(installGoHostTransport('chat')).toBe(true);
    const first = fakeTransports[0] as {
      status: string;
      onStatus?: (status: string) => void;
    };

    // 首次建连 open 不应触发重连监听
    first.onStatus?.('open');
    expect(okListener).not.toHaveBeenCalled();

    // 经历 reconnecting 后恢复 open，触发监听并隔离单个监听报错
    first.onStatus?.('reconnecting');
    first.onStatus?.('open');
    expect(okListener).toHaveBeenCalledTimes(1);
    expect(badListener).toHaveBeenCalledTimes(1);
    expect(removedListener).not.toHaveBeenCalled();

    // closed 后重建连接并再次 open，应再次触发重连监听
    first.onStatus?.('closed');
    first.status = 'closed';
    expect(ensureGoHostTransport()).toBe(true);
    const second = fakeTransports[1] as { onStatus?: (status: string) => void };
    second.onStatus?.('open');
    expect(okListener).toHaveBeenCalledTimes(2);

    offOk();
    offBad();
  });

  it('ensureGoHostTransport 与 waitGoHostTransportOpen 边界条件', async () => {
    // 无 hash 或无 window 时返回 false
    setHash('');
    expect(ensureGoHostTransport('chat')).toBe(false);
    await expect(waitGoHostTransportOpen()).resolves.toBe(false);

    vi.stubGlobal('window', undefined);
    expect(ensureGoHostTransport('chat')).toBe(false);
    vi.unstubAllGlobals();

    // 已 open 时直接返回 true；connecting 且无 waitOpen 时返回 false
    setHash(`#ws=${WS_URL}&token=${TOKEN}`);
    expect(installGoHostTransport('chat')).toBe(true);
    const t = fakeTransports[0] as { status: string };
    t.status = 'open';
    await expect(waitGoHostTransportOpen()).resolves.toBe(true);

    t.status = 'connecting';
    await expect(waitGoHostTransportOpen()).resolves.toBe(false);
  });
});
