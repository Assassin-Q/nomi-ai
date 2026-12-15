// @vitest-environment happy-dom
/**
 * 内置终端中文输入法（IME）防重与音节空格净化测试：
 * 高保真模拟 @xterm/xterm 6.0 CoreBrowserTerminal + CompositionHelper 在 WKWebView 下的事件分发机制，
 * 验证切换英文上屏时不再带 U+2006 / 自动分词空格、不再双倍输入，同时保留英文快速连击与中文正常输出。
 */
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  bindTerminalImeInput,
  sanitizeImeCommittedText,
} from '../src/components/SideWorkspace/terminalIme';

function waitMacrotask(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 模拟 @xterm/xterm 6.0 中与组字与 `_inputEvent` 相关的核心链路：
 * - textarea 上的 `keydown` / `keyup` 控制 `_keyDownSeen`；
 * - textarea 上的 `compositionstart` / `compositionupdate` / `compositionend` 经 setTimeout(0) 吐出 `textarea.value` 增量；
 * - textarea 上的 `input` 事件在 `inputType === 'insertText' && (!ev.composed || !keyDownSeen)` 时直接 `emit(ev.data)`。
 */
function createSimulatedXterm() {
  const container = document.createElement('div');
  const textarea = document.createElement('textarea');
  container.appendChild(textarea);
  document.body.appendChild(container);

  let keyDownSeen = false;
  let composing = false;
  let compStart = 0;
  let compEnd = 0;
  const listeners = new Set<(data: string) => void>();

  const emitData = (data: string) => {
    for (const fn of [...listeners]) fn(data);
  };

  textarea.addEventListener(
    'keydown',
    () => {
      keyDownSeen = true;
    },
    true,
  );
  textarea.addEventListener(
    'keyup',
    () => {
      keyDownSeen = false;
    },
    true,
  );
  textarea.addEventListener('compositionstart', () => {
    composing = true;
    compStart = textarea.value.length;
  });
  textarea.addEventListener('compositionupdate', () => {
    setTimeout(() => {
      compEnd = textarea.value.length;
    }, 0);
  });
  textarea.addEventListener('compositionend', () => {
    composing = false;
    const start = compStart;
    setTimeout(() => {
      const text = textarea.value.substring(start);
      if (text.length > 0) emitData(text);
    }, 0);
  });
  textarea.addEventListener(
    'input',
    (raw) => {
      const ev = raw as InputEvent & { composed?: boolean };
      if (ev.data && ev.inputType === 'insertText' && (!ev.composed || !keyDownSeen)) {
        emitData(ev.data);
      }
    },
    true,
  );

  const term = {
    textarea,
    onData(listener: (data: string) => void) {
      listeners.add(listener);
      return {
        dispose: () => {
          listeners.delete(listener);
        },
      };
    },
    /** 便于直接验证双发情形 */
    emitRawData: emitData,
    isComposingFlag: () => composing,
    compRange: () => ({ compStart, compEnd }),
  };

  return { container, textarea, term };
}

function makeCompEvent(type: string, data: string): CompositionEvent {
  try {
    const ev = new CompositionEvent(type, { bubbles: true, data });
    if (ev.data !== data) {
      Object.defineProperty(ev, 'data', { value: data, configurable: true });
    }
    return ev;
  } catch {
    const ev = new Event(type, { bubbles: true }) as Event & { data?: string };
    Object.defineProperty(ev, 'data', { value: data, configurable: true });
    return ev as unknown as CompositionEvent;
  }
}

function makeInputEvent(data: string, inputType = 'insertText', composed = true): InputEvent {
  try {
    return new InputEvent('input', { bubbles: true, data, inputType, composed });
  } catch {
    const ev = new Event('input', { bubbles: true }) as unknown as InputEvent;
    Object.defineProperty(ev, 'data', { value: data, configurable: true });
    Object.defineProperty(ev, 'inputType', { value: inputType, configurable: true });
    Object.defineProperty(ev, 'composed', { value: composed, configurable: true });
    return ev;
  }
}

function makeKeyEvent(
  type: 'keydown' | 'keyup',
  opts: { key: string; code?: string; keyCode?: number; isComposing?: boolean },
): KeyboardEvent {
  const ev = new KeyboardEvent(type, {
    bubbles: true,
    key: opts.key,
    code: opts.code ?? opts.key,
    isComposing: opts.isComposing ?? false,
  });
  if (opts.keyCode !== undefined) {
    Object.defineProperty(ev, 'keyCode', { value: opts.keyCode, configurable: true });
  }
  return ev;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('sanitizeImeCommittedText', () => {
  it('移除 macOS 拼音 U+2006 并合并未按空格键时的纯字母分词空白', () => {
    expect(sanitizeImeCommittedText('p\u2006n\u2006p\u2006m', false)).toBe('pnpm');
    expect(sanitizeImeCommittedText('p n p m', false)).toBe('pnpm');
    expect(sanitizeImeCommittedText('pnpm', false)).toBe('pnpm');
  });

  it('按过物理空格键或包含非纯 ASCII 字母内容时保留正常空格', () => {
    expect(sanitizeImeCommittedText('git status', true)).toBe('git status');
    expect(sanitizeImeCommittedText('p\u2006n\u2006p\u2006m status', true)).toBe('pnpm status');
    expect(sanitizeImeCommittedText('测试 123', false)).toBe('测试 123');
    expect(sanitizeImeCommittedText('你好', false)).toBe('你好');
  });
});

describe('bindTerminalImeInput', () => {
  it('时序 A（input 在前、compositionend 在后且 _keyDownSeen=false）：仅上屏 1 次 pnpm', async () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    const marked = 'p\u2006n\u2006p\u2006m';
    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.value = marked;
    textarea.dispatchEvent(makeCompEvent('compositionupdate', marked));

    // 用户按 CapsLock / Shift 切换英文：触发 keydown/keyup(CapsLock) 后 _keyDownSeen 为 false
    textarea.dispatchEvent(makeKeyEvent('keydown', { key: 'CapsLock', keyCode: 20 }));
    textarea.dispatchEvent(makeKeyEvent('keyup', { key: 'CapsLock', keyCode: 20 }));

    // WebKit 先派发 input(insertText)，紧接着派发 compositionend
    textarea.dispatchEvent(makeInputEvent(marked, 'insertText', true));
    textarea.dispatchEvent(makeCompEvent('compositionend', marked));

    await waitMacrotask(60);
    expect(sent).toEqual(['pnpm']);
    disp.dispose();
  });

  it('时序 B（compositionend 在前、input(insertText) 在后且 _keyDownSeen=false）：仅上屏 1 次 pnpm', async () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    const marked = 'p\u2006n\u2006p\u2006m';
    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.value = marked;
    textarea.dispatchEvent(makeCompEvent('compositionupdate', marked));
    textarea.dispatchEvent(makeKeyEvent('keyup', { key: 'Shift', keyCode: 16 }));

    // 先触发 compositionend，再紧跟 input(insertText)
    textarea.dispatchEvent(makeCompEvent('compositionend', marked));
    textarea.dispatchEvent(makeInputEvent(marked, 'insertText', true));

    await waitMacrotask(60);
    expect(sent).toEqual(['pnpm']);
    disp.dispose();
  });

  it('漏发原生 compositionend 时微任务自动补发并退出组字状态，后续按键正常直通', async () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    const marked = 'p\u2006n\u2006p\u2006m';
    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.value = marked;
    textarea.dispatchEvent(makeCompEvent('compositionupdate', marked));

    // 只发 input(insertText) 未发原生 compositionend
    textarea.dispatchEvent(makeInputEvent(marked, 'insertText', true));

    await waitMacrotask(60);
    expect(sent).toEqual(['pnpm']);
    expect(term.isComposingFlag()).toBe(false);

    // 后续普通英文敲击立即直通
    textarea.dispatchEvent(makeKeyEvent('keydown', { key: ' ', code: 'Space', keyCode: 32 }));
    term.emitRawData(' ');
    expect(sent).toEqual(['pnpm', ' ']);
    disp.dispose();
  });

  it('CompositionHelper 同窗口双发或 textarea.value 双倍叠写时去重为单次输出', async () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    const marked = 'p\u2006n\u2006p\u2006m';
    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.value = marked;
    textarea.dispatchEvent(makeCompEvent('compositionend', marked));

    // 模拟同结算窗口内重复触发两次 onData
    term.emitRawData(marked);
    term.emitRawData(marked);
    await waitMacrotask(60);
    expect(sent).toEqual(['pnpm']);

    // 再测试 textarea.value 被叠写为双份（p n p mp n p m）
    sent.length = 0;
    textarea.value = '';
    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.dispatchEvent(makeCompEvent('compositionupdate', marked));
    textarea.value = marked + marked;
    textarea.dispatchEvent(makeCompEvent('compositionend', marked));
    await waitMacrotask(60);
    expect(sent).toEqual(['pnpm']);
    disp.dispose();
  });

  it('正常中文词组上屏保留原字，不误吞也不会破坏空格', async () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.value = '你好世界';
    textarea.dispatchEvent(makeCompEvent('compositionupdate', '你好世界'));
    textarea.dispatchEvent(makeCompEvent('compositionend', '你好世界'));
    textarea.dispatchEvent(makeInputEvent('你好世界', 'insertText', true));

    await waitMacrotask(60);
    expect(sent).toEqual(['你好世界']);
    disp.dispose();
  });

  it('英文模式下快速连击相同字符及无组字 Emoji 面板输入均不受影响', () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    // 连续两次敲击 l / p（如 ll、pnpm）
    for (const ch of ['l', 'l', ' ', 'p', 'p']) {
      textarea.dispatchEvent(makeKeyEvent('keydown', { key: ch, keyCode: ch.charCodeAt(0) }));
      term.emitRawData(ch);
      textarea.dispatchEvent(makeKeyEvent('keyup', { key: ch, keyCode: ch.charCodeAt(0) }));
    }

    // 非组字态触发系统 Emoji 面板 insertText
    textarea.dispatchEvent(makeInputEvent('🚀', 'insertText', false));

    expect(sent).toEqual(['l', 'l', ' ', 'p', 'p', '🚀']);
    disp.dispose();
  });

  it('按过物理空格键上屏多词英文时保留空格且仍去重', async () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.dispatchEvent(makeKeyEvent('keydown', { key: ' ', code: 'Space', isComposing: true }));
    textarea.value = 'git status';
    textarea.dispatchEvent(makeCompEvent('compositionend', 'git status'));
    textarea.dispatchEvent(makeInputEvent('git status', 'insertText', true));

    await waitMacrotask(60);
    expect(sent).toEqual(['git status']);
    disp.dispose();
  });

  it('组字后马上敲击新字符且早于 40ms 结算窗口时，不吞后面的连续按键', () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.value = 'p\u2006n';
    textarea.dispatchEvent(makeCompEvent('compositionend', 'p\u2006n'));
    term.emitRawData('p\u2006n');

    // 紧接着未等 40ms 定时器，用户在英文态直接连续敲击 p、p
    const onNextChar = vi.fn((c: string) => sent.push(c));
    onNextChar('p');
    textarea.dispatchEvent(makeKeyEvent('keydown', { key: 'p', code: 'KeyP', keyCode: 80 }));
    term.emitRawData('p');
    textarea.dispatchEvent(makeKeyEvent('keydown', { key: 'p', code: 'KeyP', keyCode: 80 }));
    term.emitRawData('p');

    expect(sent).toEqual(['pn', 'p', 'p', 'p']);
    disp.dispose();
  });

  it('微任务合成 compositionend 已上屏后，若窗口期内延迟到达原生 compositionend 不再重复发送', async () => {
    const { container, textarea, term } = createSimulatedXterm();
    const sent: string[] = [];
    const disp = bindTerminalImeInput(container, term, (d) => sent.push(d));

    const marked = 'p\u2006n\u2006p\u2006m';
    textarea.dispatchEvent(makeCompEvent('compositionstart', ''));
    textarea.value = marked;
    textarea.dispatchEvent(makeCompEvent('compositionupdate', marked));

    // 先触发 input(insertText)，微任务自动补发一次 compositionend 并在首个宏任务完成上屏
    textarea.dispatchEvent(makeInputEvent(marked, 'insertText', true));
    await waitMacrotask(10);
    expect(sent).toEqual(['pnpm']);

    // 10ms 后（仍在 40ms 结算窗口内）原生 compositionend 延迟到达并再次触发 xterm 吐字
    textarea.dispatchEvent(makeCompEvent('compositionend', marked));
    await waitMacrotask(50);
    expect(sent).toEqual(['pnpm']);
    disp.dispose();
  });
});
