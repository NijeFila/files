import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Pool from '../src/runtime/pool';

/** Stands in for a browser Worker: records messages and replies when the test says so. */
class FakeWorker {
  static last: FakeWorker;
  sent: { id: number; method: string }[] = [];
  terminated = false;
  private onMessage: ((ev: { data: unknown }) => void)[] = [];
  constructor() {
    FakeWorker.last = this;
  }
  addEventListener(type: string, fn: (ev: { data: unknown }) => void) {
    if (type === 'message') this.onMessage.push(fn);
  }
  postMessage(msg: { id: number; method: string }) {
    this.sent.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply(index: number, result: unknown) {
    for (const fn of this.onMessage) fn({ data: { id: this.sent[index]!.id, result } });
  }
}

// Imported after the stub, so the pool creates FakeWorkers.
let pool: typeof Pool;
beforeAll(async () => {
  vi.stubGlobal('Worker', FakeWorker);
  pool = await import('../src/runtime/pool');
  pool.setIdleTimeout(60_000);
});
afterEach(() => pool.kill('pdf'));

describe('worker pool', () => {
  it('cancelling a running call stops its worker', async () => {
    const job = new AbortController();
    const running = pool.call('pdf', 'compress', {}, { signal: job.signal });
    const worker = FakeWorker.last;
    job.abort();
    await expect(running).rejects.toMatchObject({ code: 'cancelled' });
    expect(worker.terminated).toBe(true);
  });

  it('aborting a job that already finished leaves other calls in that worker alone', async () => {
    const job = new AbortController();
    const finished = pool.call('pdf', 'assemble', {}, { signal: job.signal });
    const worker = FakeWorker.last;
    worker.reply(0, 'merged');
    await expect(finished).resolves.toBe('merged');
    // A page count for a file added afterwards, then the finished job is run again.
    const check = pool.call('pdf', 'check', {});
    job.abort();
    worker.reply(1, 10);
    await expect(check).resolves.toBe(10);
    expect(worker.terminated).toBe(false);
  });
});
