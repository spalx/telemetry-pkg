/** A repeating job's schedule, such as BullMQ's `JobSchedulerJson`. `next` is epoch milliseconds. */
export interface JobSchedulerInfo {
  readonly key: string;
  readonly id?: string | null;
  readonly name: string;
  readonly next?: number;
}

/**
 * A queue whose jobs can be counted per state, such as a BullMQ `Queue`. One that can list its job schedulers has
 * their next runs reported too.
 */
export interface ObservableQueue {
  readonly name: string;
  getJobCounts(...states: string[]): Promise<Record<string, number>>;
  getJobSchedulers?(): Promise<JobSchedulerInfo[]>;
}

/**
 * What a finished job attempt carries, such as a BullMQ `Job`. Times are epoch milliseconds. `repeatJobKey` is the id of
 * the job scheduler that created the job, if one did.
 */
export interface FinishedJob {
  readonly name: string;
  readonly repeatJobKey?: string;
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
