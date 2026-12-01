// One audit at a time. Jobs wait in a bounded FIFO queue; a single worker
// runs them in order. A failing job never stops the queue.

export class QueueFullError extends Error {
  readonly code = 'queue_full';
  constructor() {
    super('The audit queue is full. Try again in a few minutes.');
  }
}

export class SerialQueue {
  private waiting: string[] = [];
  private current: string | null = null;
  private idle: Promise<void> = Promise.resolve();

  private worker: (id: string) => Promise<void>;
  readonly max: number;
  private onError: (id: string, err: unknown) => void;

  constructor(worker: (id: string) => Promise<void>, max: number, onError: (id: string, err: unknown) => void = () => {}) {
    this.worker = worker;
    this.max = max;
    this.onError = onError;
  }

  /** Adds a job; returns its place (0 = running now, 1 = next, ...). */
  enqueue(id: string): number {
    if (this.has(id)) return this.position(id)!;
    if (this.waiting.length >= this.max) throw new QueueFullError();
    this.waiting.push(id);
    if (!this.current) this.idle = this.drain();
    return this.position(id)!;
  }

  has(id: string): boolean {
    return this.current === id || this.waiting.includes(id);
  }

  /** 0 while running, n while n-th in line, null when not queued. */
  position(id: string): number | null {
    if (this.current === id) return 0;
    const i = this.waiting.indexOf(id);
    return i < 0 ? null : i + 1;
  }

  get length(): number {
    return this.waiting.length;
  }

  get running(): string | null {
    return this.current;
  }

  /** Resolves once everything queued so far has finished. */
  async drained(): Promise<void> {
    while (this.current || this.waiting.length) await this.idle;
  }

  private async drain(): Promise<void> {
    while (this.waiting.length) {
      const id = this.waiting.shift()!;
      this.current = id;
      try {
        await this.worker(id);
      } catch (err) {
        this.onError(id, err);
      } finally {
        this.current = null;
      }
    }
  }
}
