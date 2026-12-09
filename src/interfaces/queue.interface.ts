/** A queue whose jobs can be counted per state, such as a BullMQ `Queue`. */
export interface ObservableQueue {
  readonly name: string;
  getJobCounts(...states: string[]): Promise<Record<string, number>>;
}

/** What a finished job attempt carries, such as a BullMQ `Job`. Times are epoch milliseconds. */
export interface FinishedJob {
  readonly name: string;
  readonly attemptsMade: number;
  readonly opts: { readonly attempts?: number };
  readonly processedOn?: number;
  readonly finishedOn?: number;
}

/** A worker that announces each finished attempt, such as a BullMQ `Worker`. */
export interface ObservableWorker {
  readonly name: string;
  on(event: 'completed', listener: (job: FinishedJob) => void): unknown;
  on(event: 'failed', listener: (job: FinishedJob | undefined) => void): unknown;
}

/** A Redis client that answers `INFO <section>` with Redis's `key:value` lines. */
export interface RedisInfoClient {
  info(section: string): Promise<string>;
}

export type JobOutcome = 'completed' | 'retried' | 'failed';
