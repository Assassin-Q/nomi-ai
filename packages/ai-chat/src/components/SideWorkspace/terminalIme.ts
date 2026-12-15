/**
 * 内置终端（xterm.js）中文输入法（IME）防重与音节空格净化：
 * - 针对 macOS WKWebView + 原生拼音/中文输入法在切换英文（Caps Lock / Shift）直接上屏时，
 *   1）剥离输入法遗留的音节分隔空格 U+2006 及未按空格键时的纯字母分词空白，还原连续英文命令；
 *   2）在 DOM capture 阶段拦截组字结束窗口内的 `input(insertText)` 双通道重复触发（并在漏发
 *      `compositionend` 时微任务自愈），配合 `onData` 票据幂等防重，确保只上屏一次且不吞正常连击。
 */
import type { IDisposable, Terminal } from '@xterm/xterm';

import { isImeComposing } from '../../utils/keyboard';

const COMPOSING_ASCII_SPACED_RE = /^[A-Za-z]+(?:[ \u00a0\u2000-\u200a\u202f]+[A-Za-z]+)+$/;
const NON_STANDARD_ASCII_SPACE_RE = /[ \u00a0\u2000-\u200a\u202f]+/g;
const COMPOSITION_SETTLE_WINDOW_MS = 40;

const MODIFIER_KEYS = new Set(['Shift', 'CapsLock', 'Control', 'Alt', 'Meta']);
const MODIFIER_KEY_CODES = new Set([16, 17, 18, 20, 91, 93]);

interface PendingCompositionTicket {
  cycle: number;
  raw: string;
  sawSpace: boolean;
  emitted: boolean;
  emittedClean: string;
}

/**
 * 净化输入法组字上屏文本：
 * - 始终移除 macOS 拼音等输入法用作音节分隔的 U+2006（Six-Per-Em Space）；
 * - 若组字过程从未按下物理空格键，且去除 U+2006 后全部由多段 ASCII 英文字母与空白组成，
 *   则合并输入法自动插入的分词空格，还原用户实际按键序列。
 */
export function sanitizeImeCommittedText(text: string, sawSpaceKey: boolean): string {
  if (!text) return '';
  const withoutSixPerEm = text.replace(/\u2006/g, '');
  if (!sawSpaceKey && COMPOSING_ASCII_SPACED_RE.test(withoutSixPerEm)) {
    return withoutSixPerEm.replace(NON_STANDARD_ASCII_SPACE_RE, '');
  }
  return withoutSixPerEm;
}

function isModifierOrImeToggleKey(e: KeyboardEvent): boolean {
  return MODIFIER_KEYS.has(e.key) || MODIFIER_KEY_CODES.has(e.keyCode);
}

function isSpaceKeyDown(e: KeyboardEvent): boolean {
  return e.code === 'Space' || e.key === ' ';
}

function resolveRawCompositionText(
  eventData: string | undefined,
  textareaValue: string,
  startOffset: number,
  lastCompData: string,
  lastInsertText: string,
): string {
  if (typeof eventData === 'string' && eventData.length > 0) {
    return eventData;
  }
  const safeStart = Math.max(0, Math.min(startOffset, textareaValue.length));
  const slice = textareaValue.slice(safeStart);
  if (slice.length > 0) {
    if (lastCompData.length > 0 && slice === lastCompData + lastCompData) {
      return lastCompData;
    }
    return slice;
  }
  return lastInsertText || lastCompData || '';
}

function dispatchSyntheticCompositionEnd(textarea: HTMLTextAreaElement, data: string): void {
  try {
    if (typeof CompositionEvent === 'function') {
      textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data }));
      return;
    }
  } catch {
    // 兼容不支持带参数 CompositionEvent 构造器的测试环境
  }
  const ev = new Event('compositionend', { bubbles: true }) as Event & { data?: string };
  Object.defineProperty(ev, 'data', { value: data, configurable: true });
  textarea.dispatchEvent(ev);
}

/**
 * 为 xterm 终端实例绑定 IME 防重与音节空格净化处理。
 * 注意：`container` 必须是 `term.textarea` 的祖先容器（或就是宿主元素），以确保 capture 监听器先于 xterm 自身执行。
 */
export function bindTerminalImeInput(
  container: HTMLElement,
  term: Pick<Terminal, 'textarea' | 'onData'>,
  onSend: (data: string) => void,
): IDisposable {
  const textarea = term.textarea ?? null;

  let isComposing = false;
  let inCompositionEndWindow = false;
  let sawSpaceKey = false;
  let compositionCycle = 0;
  let compStartOffset = 0;
  let lastCompData = '';
  let lastInsertTextInComp = '';
  let pendingTicket: PendingCompositionTicket | null = null;
  let windowTimer: ReturnType<typeof setTimeout> | null = null;

  const clearWindowTimer = () => {
    if (windowTimer !== null) {
      clearTimeout(windowTimer);
      windowTimer = null;
    }
  };

  const resetAllState = () => {
    clearWindowTimer();
    isComposing = false;
    inCompositionEndWindow = false;
    sawSpaceKey = false;
    lastCompData = '';
    lastInsertTextInComp = '';
    pendingTicket = null;
  };

  const armSettleWindow = () => {
    clearWindowTimer();
    windowTimer = setTimeout(() => {
      windowTimer = null;
      inCompositionEndWindow = false;
      pendingTicket = null;
    }, COMPOSITION_SETTLE_WINDOW_MS);
  };

  const isTargetTextarea = (target: EventTarget | null): target is HTMLTextAreaElement =>
    textarea !== null && target === textarea;

  const onCompositionStart = (e: CompositionEvent) => {
    if (!isTargetTextarea(e.target)) return;
    clearWindowTimer();
    compositionCycle += 1;
    isComposing = true;
    inCompositionEndWindow = false;
    sawSpaceKey = false;
    compStartOffset = e.target.value.length;
    lastCompData = typeof e.data === 'string' ? e.data : '';
    lastInsertTextInComp = '';
    pendingTicket = null;
  };

  const onCompositionUpdate = (e: CompositionEvent) => {
    if (!isTargetTextarea(e.target)) return;
    isComposing = true;
    if (typeof e.data === 'string' && e.data.length > 0) {
      lastCompData = e.data;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!isTargetTextarea(e.target)) return;
    if (isComposing) {
      if (isSpaceKeyDown(e)) {
        sawSpaceKey = true;
      }
      return;
    }
    if (!isImeComposing(e) && !isModifierOrImeToggleKey(e)) {
      clearWindowTimer();
      inCompositionEndWindow = false;
      pendingTicket = null;
    }
  };

  const onInput = (e: Event) => {
    if (!isTargetTextarea(e.target)) return;
    const inputEv = e as InputEvent;
    if ((isComposing || inCompositionEndWindow) && inputEv.inputType === 'insertText') {
      const insertData = typeof inputEv.data === 'string' ? inputEv.data : '';
      if (insertData) {
        lastInsertTextInComp = insertData;
        if (pendingTicket && !pendingTicket.emitted && pendingTicket.raw === '') {
          pendingTicket.raw = insertData;
        }
      }
      // 阻断 xterm 在 WebKit 下因 `_keyDownSeen === false` 走 `_inputEvent` 抢发第一遍组字文本
      e.stopImmediatePropagation();
      e.stopPropagation();

      if (isComposing) {
        const fallbackData = insertData || lastCompData;
        const targetEl = e.target;
        queueMicrotask(() => {
          if (isComposing) {
            dispatchSyntheticCompositionEnd(targetEl, fallbackData);
          }
        });
      }
    }
  };

  const onCompositionEnd = (e: CompositionEvent) => {
    if (!isTargetTextarea(e.target)) return;
    isComposing = false;
    inCompositionEndWindow = true;
    const raw = resolveRawCompositionText(
      e.data,
      e.target.value,
      compStartOffset,
      lastCompData,
      lastInsertTextInComp,
    );
    if (inCompositionEndWindow && pendingTicket && pendingTicket.cycle === compositionCycle) {
      if (!pendingTicket.raw && raw) {
        pendingTicket.raw = raw;
      }
      armSettleWindow();
      return;
    }
    pendingTicket = {
      cycle: compositionCycle,
      raw,
      sawSpace: sawSpaceKey,
      emitted: false,
      emittedClean: '',
    };
    armSettleWindow();
  };

  const onBlur = (e: FocusEvent) => {
    if (!isTargetTextarea(e.target)) return;
    resetAllState();
  };

  container.addEventListener('compositionstart', onCompositionStart, true);
  container.addEventListener('compositionupdate', onCompositionUpdate, true);
  container.addEventListener('keydown', onKeyDown, true);
  container.addEventListener('input', onInput, true);
  container.addEventListener('compositionend', onCompositionEnd, true);
  container.addEventListener('blur', onBlur, true);

  const dataDisp = term.onData((data) => {
    const ticket = pendingTicket;
    if (!ticket || !inCompositionEndWindow) {
      onSend(data);
      return;
    }

    const cleanedCandidate = sanitizeImeCommittedText(data, ticket.sawSpace);
    if (ticket.emitted) {
      if (
        data === ticket.raw ||
        (ticket.emittedClean.length > 0 && cleanedCandidate === ticket.emittedClean)
      ) {
        return;
      }
      if (ticket.raw.length > 0 && data.startsWith(ticket.raw) && data.length > ticket.raw.length) {
        const trailing = data.slice(ticket.raw.length);
        if (trailing) onSend(trailing);
        return;
      }
      onSend(data);
      return;
    }

    let toSend: string;
    if (ticket.raw.length > 0 && data === ticket.raw + ticket.raw) {
      toSend = sanitizeImeCommittedText(ticket.raw, ticket.sawSpace);
    } else if (
      ticket.raw.length > 0 &&
      data.startsWith(ticket.raw) &&
      data.length > ticket.raw.length
    ) {
      const prefix = sanitizeImeCommittedText(ticket.raw, ticket.sawSpace);
      toSend = prefix + data.slice(ticket.raw.length);
    } else {
      toSend = cleanedCandidate;
    }

    ticket.emitted = true;
    ticket.emittedClean =
      ticket.raw.length > 0 ? sanitizeImeCommittedText(ticket.raw, ticket.sawSpace) : toSend;

    if (toSend.length > 0) {
      onSend(toSend);
    }
  });

  return {
    dispose: () => {
      resetAllState();
      container.removeEventListener('compositionstart', onCompositionStart, true);
      container.removeEventListener('compositionupdate', onCompositionUpdate, true);
      container.removeEventListener('keydown', onKeyDown, true);
      container.removeEventListener('input', onInput, true);
      container.removeEventListener('compositionend', onCompositionEnd, true);
      container.removeEventListener('blur', onBlur, true);
      dataDisp.dispose();
    },
  };
}
