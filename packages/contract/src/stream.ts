/**
 * 客户端流：可 `for await` 的 chunk 序列 + 结束时的结果 `result`。
 *
 * - 单消费者：只能迭代一次；
 * - 消费方提前 `break` / `return()` 视为取消：触发 `onCancel`（发送 abort 帧），`result` 以 ABORTED 失败；
 * - 失败时迭代器抛出错误，`result` 同样失败（`result` 已挂空 catch，不消费它不会产生未处理的 rejection）。
 */

import { abortedError } from './errors';

export interface ContractStream<T, R = void> extends AsyncIterable<T> {
  /** 流正常结束时的结果；出错或被取消时失败 */
  readonly result: Promise<R>;
}

type Waiter<T> = {
  resolve: (r: IteratorResult<T, undefined>) => void;
  reject: (err: unknown) => void;
};

export class PushStream<T, R = void> implements ContractStream<T, R> {
  readonly result: Promise<R>;
  private resolveResult!: (value: R) => void;
  private rejectResult!: (err: unknown) => void;
  private readonly queue: Array<T | undefined> = [];
  private qHead = 0;
  private readonly waiters: Array<Waiter<T> | undefined> = [];
  private wHead = 0;
  private state: 'open' | 'ended' | 'failed' = 'open';
  private failure: unknown;
  private iterated = false;

  constructor(private readonly onCancel?: () => void) {
    this.result = new Promise<R>((resolve, reject) => {
      this.resolveResult = resolve;
      this.rejectResult = reject;
    });
    this.result.catch(() => {});
  }

  get closed(): boolean {
    return this.state !== 'open';
  }

  push(value: T): void {
    if (this.state !== 'open') return;
    if (this.wHead < this.waiters.length) {
      const waiter = this.waiters[this.wHead]!;
      this.waiters[this.wHead] = undefined;
      this.wHead += 1;
      if (this.wHead === this.waiters.length) {
        this.waiters.length = 0;
        this.wHead = 0;
      } else if (this.wHead >= 1024 && this.wHead * 2 >= this.waiters.length) {
        this.waiters.splice(0, this.wHead);
        this.wHead = 0;
      }
      waiter.resolve({ value, done: false });
    } else {
      this.queue.push(value);
    }
  }

  end(result: R): void {
    if (this.state !== 'open') return;
    this.state = 'ended';
    this.resolveResult(result);
    const remaining = this.waiters.splice(this.wHead);
    this.waiters.length = 0;
    this.wHead = 0;
    for (const w of remaining) {
      if (w) w.resolve({ value: undefined, done: true });
    }
  }

  fail(err: unknown): void {
    if (this.state !== 'open') return;
    this.state = 'failed';
    this.failure = err;
    this.rejectResult(err);
    const remaining = this.waiters.splice(this.wHead);
    this.waiters.length = 0;
    this.wHead = 0;
    for (const w of remaining) {
      if (w) w.reject(err);
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T, undefined> {
    if (this.iterated) throw new TypeError('[contract] a stream can only be iterated once');
    this.iterated = true;
    return {
      next: () => {
        if (this.qHead < this.queue.length) {
          const value = this.queue[this.qHead] as T;
          this.queue[this.qHead] = undefined;
          this.qHead += 1;
          if (this.qHead === this.queue.length) {
            this.queue.length = 0;
            this.qHead = 0;
          } else if (this.qHead >= 1024 && this.qHead * 2 >= this.queue.length) {
            this.queue.splice(0, this.qHead);
            this.qHead = 0;
          }
          return Promise.resolve({ value, done: false });
        }
        if (this.state === 'ended') return Promise.resolve({ value: undefined, done: true });
        if (this.state === 'failed') return Promise.reject(this.failure);
        return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
      },
      return: () => {
        this.queue.length = 0;
        this.qHead = 0;
        if (this.state === 'open') {
          this.fail(abortedError('Stream cancelled by consumer'));
          this.onCancel?.();
        }
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
