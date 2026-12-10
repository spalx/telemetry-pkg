import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { observeQueue, observeRedis, observeWorker } from '../dist/index.js';

// The CommonJS loader the package and the SDK are loaded through.
const cjsRequire = createRequire(`${process.cwd()}/`);
const { metrics } = cjsRequire('@opentelemetry/api') as typeof import('@opentelemetry/api');
const { MeterProvider, MetricReader } = cjsRequire(
  '@opentelemetry/sdk-metrics'
) as typeof import('@opentelemetry/sdk-metrics');

class TestReader extends MetricReader {
  protected async onForceFlush(): Promise<void> {}
  protected async onShutdown(): Promise<void> {}
}

interface Point {
  attributes: Record<string, unknown>;
  value: unknown;
}

const reader = new TestReader();

async function points(metricName: string): Promise<Point[]> {
  const { resourceMetrics } = await reader.collect();
  const found = resourceMetrics.scopeMetrics
    .flatMap((scope) => scope.metrics)
    .filter((metric) => metric.descriptor.name === metricName);
  return found.flatMap((metric) =>
    metric.dataPoints.map((point) => ({ attributes: point.attributes, value: point.value }))
  );
}

function pointFor(all: Point[], attributes: Record<string, unknown>): Point | undefined {
  return all.find((point) => Object.entries(attributes).every(([key, value]) => point.attributes[key] === value));
}

function fakeQueue(name: string, counts: Record<string, number>): { name: string; getJobCounts: () => Promise<Record<string, number>> } {
  return { name, getJobCounts: async () => counts };
}

class FakeWorker extends EventEmitter {
  readonly name: string;

  constructor(name: string) {
    super();
    this.name = name;
  }
}

before(() => {
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:4318';
  metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
});

describe('observeQueue', () => {
  it('reports each state of each queue', async () => {
    observeQueue(fakeQueue('charges', { waiting: 3, active: 1, delayed: 2, prioritized: 0, paused: 0 }));
    observeQueue(fakeQueue('reports', { waiting: 0, active: 0, delayed: 0, prioritized: 5, paused: 1 }));

    const all = await points('bullmq.queue.jobs');

    assert.equal(pointFor(all, { queue: 'charges', state: 'waiting' })?.value, 3);
    assert.equal(pointFor(all, { queue: 'charges', state: 'active' })?.value, 1);
    assert.equal(pointFor(all, { queue: 'charges', state: 'delayed' })?.value, 2);
    assert.equal(pointFor(all, { queue: 'reports', state: 'prioritized' })?.value, 5);
    assert.equal(pointFor(all, { queue: 'reports', state: 'paused' })?.value, 1);
  });

  it('skips a queue it cannot read, and still reports the others', async () => {
    observeQueue({ name: 'unreachable', getJobCounts: () => Promise.reject(new Error('connection lost')) });
    observeQueue(fakeQueue('healthy', { waiting: 4, active: 0, delayed: 0, prioritized: 0, paused: 0 }));

    const all = await points('bullmq.queue.jobs');

    assert.equal(pointFor(all, { queue: 'unreachable' }), undefined);
    assert.equal(pointFor(all, { queue: 'healthy', state: 'waiting' })?.value, 4);
  });
});

describe('observeQueue job schedulers', () => {
  const NEXT_MS = Date.UTC(2026, 11, 10, 10, 30);

  it("reports each scheduler's next run in seconds, with its queue, id and job name", async () => {
    observeQueue({
      ...fakeQueue('sweeps', {}),
      getJobSchedulers: async () => [
        { key: 'recurring-scheduler', id: 'recurring-scheduler', name: 'execute-recurring', next: NEXT_MS },
        { key: 'legacy-key', name: 'timeout', next: NEXT_MS + 5000 },
        { key: 'ended-scheduler', id: 'ended-scheduler', name: 'ended' },
      ],
    });

    const all = await points('bullmq.job_scheduler.next_run.timestamp');

    assert.deepEqual(pointFor(all, { queue: 'sweeps', scheduler: 'recurring-scheduler' })?.attributes, {
      queue: 'sweeps',
      scheduler: 'recurring-scheduler',
      job_name: 'execute-recurring',
    });
    assert.equal(pointFor(all, { queue: 'sweeps', scheduler: 'recurring-scheduler' })?.value, NEXT_MS / 1000);
    assert.equal(pointFor(all, { queue: 'sweeps', scheduler: 'legacy-key', job_name: 'timeout' })?.value, NEXT_MS / 1000 + 5);
    assert.equal(pointFor(all, { queue: 'sweeps', scheduler: 'ended-scheduler' }), undefined);
  });

  it('keeps reporting a removed scheduler at its last next run, so it reads as overdue until the process restarts', async () => {
    let schedulers = [
      { key: 'staying', id: 'staying', name: 'stay', next: NEXT_MS },
      { key: 'removed', id: 'removed', name: 'gone', next: NEXT_MS },
    ];
    observeQueue({ ...fakeQueue('shrinking', {}), getJobSchedulers: async () => schedulers });
    await points('bullmq.job_scheduler.next_run.timestamp');

    schedulers = [{ key: 'staying', id: 'staying', name: 'stay', next: NEXT_MS + 60000 }];
    const all = await points('bullmq.job_scheduler.next_run.timestamp');

    assert.equal(pointFor(all, { queue: 'shrinking', scheduler: 'staying' })?.value, NEXT_MS / 1000 + 60);
    assert.equal(pointFor(all, { queue: 'shrinking', scheduler: 'removed' })?.value, NEXT_MS / 1000);
  });

  it('reports only the job counts of a queue that cannot list its schedulers', async () => {
    observeQueue(fakeQueue('plain', { waiting: 2, active: 0, delayed: 0, prioritized: 0, paused: 0 }));

    assert.equal(pointFor(await points('bullmq.job_scheduler.next_run.timestamp'), { queue: 'plain' }), undefined);
    assert.equal(pointFor(await points('bullmq.queue.jobs'), { queue: 'plain', state: 'waiting' })?.value, 2);
  });

  it('skips the schedulers of a queue it cannot read, and still reports the others and the counts', async () => {
    observeQueue({
      ...fakeQueue('flaky', { waiting: 1, active: 0, delayed: 0, prioritized: 0, paused: 0 }),
      getJobSchedulers: () => Promise.reject(new Error('connection lost')),
    });
    observeQueue({
      ...fakeQueue('steady', {}),
      getJobSchedulers: async () => [{ key: 'steady-scheduler', id: 'steady-scheduler', name: 'tick', next: NEXT_MS }],
    });

    const all = await points('bullmq.job_scheduler.next_run.timestamp');

    assert.equal(pointFor(all, { queue: 'flaky' }), undefined);
    assert.equal(pointFor(all, { queue: 'steady', scheduler: 'steady-scheduler' })?.value, NEXT_MS / 1000);
    assert.equal(pointFor(await points('bullmq.queue.jobs'), { queue: 'flaky', state: 'waiting' })?.value, 1);
  });
});

describe('observeWorker', () => {
  it('counts completed, retried and failed attempts, and records their durations', async () => {
    const worker = new FakeWorker('sync');
    observeWorker(worker);
    const started = Date.now() - 1000;

    worker.emit('completed', { name: 'push', attemptsMade: 1, opts: { attempts: 0 }, processedOn: started, finishedOn: started + 250 });
    worker.emit('failed', { name: 'push', attemptsMade: 1, opts: { attempts: 3 }, processedOn: started }, new Error('timeout'));
    worker.emit('failed', { name: 'push', attemptsMade: 3, opts: { attempts: 3 }, processedOn: started, finishedOn: started + 40 }, new Error('timeout'));
    worker.emit('failed', { name: 'single', attemptsMade: 1, opts: {}, processedOn: started, finishedOn: started + 5 }, new Error('bad input'));

    const processed = await points('bullmq.jobs.processed');
    assert.equal(pointFor(processed, { queue: 'sync', job_name: 'push', outcome: 'completed' })?.value, 1);
    assert.equal(pointFor(processed, { queue: 'sync', job_name: 'push', outcome: 'retried' })?.value, 1);
    assert.equal(pointFor(processed, { queue: 'sync', job_name: 'push', outcome: 'failed' })?.value, 1);
    assert.equal(pointFor(processed, { queue: 'sync', job_name: 'single', outcome: 'failed' })?.value, 1);

    const durations = await points('bullmq.job.duration');
    const completed = pointFor(durations, { queue: 'sync', job_name: 'push', outcome: 'completed' })?.value as { sum: number; count: number };
    assert.equal(completed.count, 1);
    assert.equal(completed.sum, 0.25);
    const retried = pointFor(durations, { queue: 'sync', job_name: 'push', outcome: 'retried' })?.value as { sum: number };
    assert.ok(retried.sum >= 1, 'a retried attempt without finishedOn lasts until now');
  });

  it("records when each scheduler's latest run ended, per outcome, in seconds", async () => {
    const worker = new FakeWorker('sweeps');
    observeWorker(worker);
    const ended = Date.UTC(2026, 11, 10, 10, 0);
    const scheduled = { name: 'execute-recurring', repeatJobKey: 'recurring-scheduler', opts: { attempts: 1 } };

    worker.emit('completed', { ...scheduled, attemptsMade: 1, finishedOn: ended });
    worker.emit('failed', { ...scheduled, attemptsMade: 1, finishedOn: ended + 1800000 }, new Error('gateway down'));
    worker.emit('completed', { ...scheduled, attemptsMade: 1, finishedOn: ended + 3600000 });

    const all = await points('bullmq.job_scheduler.last_run.timestamp');
    assert.deepEqual(pointFor(all, { queue: 'sweeps', outcome: 'completed' })?.attributes, {
      queue: 'sweeps',
      scheduler: 'recurring-scheduler',
      job_name: 'execute-recurring',
      outcome: 'completed',
    });
    assert.equal(pointFor(all, { queue: 'sweeps', outcome: 'completed' })?.value, ended / 1000 + 3600);
    assert.equal(pointFor(all, { queue: 'sweeps', outcome: 'failed' })?.value, ended / 1000 + 1800);
  });

  it('keeps reporting both values at later exports, with no new run', async () => {
    const worker = new FakeWorker('daily');
    observeWorker(worker);
    const ended = Date.UTC(2026, 11, 10, 3, 0);
    const report = { name: 'report', repeatJobKey: 'report-scheduler', attemptsMade: 1, opts: {} };
    worker.emit('completed', { ...report, finishedOn: ended - 86400000 });
    worker.emit('failed', { ...report, finishedOn: ended }, new Error('x'));
    await points('bullmq.job_scheduler.last_run.timestamp');

    const later = await points('bullmq.job_scheduler.last_run.timestamp');

    assert.equal(pointFor(later, { queue: 'daily', outcome: 'completed' })?.value, ended / 1000 - 86400);
    assert.equal(pointFor(later, { queue: 'daily', outcome: 'failed' })?.value, ended / 1000);
  });

  it('records a failed run only once its attempts are spent, and never a job no scheduler created', async () => {
    const worker = new FakeWorker('counts');
    observeWorker(worker);
    const ended = Date.UTC(2026, 11, 10, 4, 0);
    const retrying = { name: 'daily-counts', repeatJobKey: 'counts-scheduler', opts: { attempts: 3 } };

    worker.emit('failed', { ...retrying, attemptsMade: 1, finishedOn: ended }, new Error('deadlock'));
    worker.emit('completed', { ...retrying, attemptsMade: 2, finishedOn: ended + 60000 });
    worker.emit('failed', { name: 'by-hand', attemptsMade: 1, opts: {}, finishedOn: ended }, new Error('x'));
    worker.emit('completed', { name: 'by-hand', attemptsMade: 1, opts: {}, finishedOn: ended });

    const all = await points('bullmq.job_scheduler.last_run.timestamp');
    assert.equal(pointFor(all, { queue: 'counts', outcome: 'failed' }), undefined);
    assert.equal(pointFor(all, { queue: 'counts', scheduler: 'counts-scheduler', outcome: 'completed' })?.value, ended / 1000 + 60);
    assert.equal(pointFor(all, { queue: 'counts', job_name: 'by-hand' }), undefined);
  });

  it('records now for a run without an end time', async () => {
    const worker = new FakeWorker('untimed');
    observeWorker(worker);
    const before = Date.now() / 1000;

    worker.emit('completed', { name: 'tick', repeatJobKey: 'tick-scheduler', attemptsMade: 1, opts: {} });

    const value = pointFor(await points('bullmq.job_scheduler.last_run.timestamp'), { queue: 'untimed' })?.value as number;
    assert.ok(value >= before && value <= Date.now() / 1000);
  });

  it('ignores a failure event without a job', async () => {
    const worker = new FakeWorker('orphans');
    observeWorker(worker);

    assert.doesNotThrow(() => worker.emit('failed', undefined, new Error('stalled')));
    assert.equal(pointFor(await points('bullmq.jobs.processed'), { queue: 'orphans' }), undefined);
  });
});

describe('observeRedis', () => {
  const memory = 'used_memory:1000\r\nused_memory_human:1000B\r\nmaxmemory:4000\r\n';
  const stats = 'total_connections_received:9\r\nevicted_keys:7\r\n';

  it('reports memory used, its limit and evicted keys, once per name', async () => {
    const client = { info: async (section: string) => (section === 'memory' ? memory : stats) };
    observeRedis('bull', async () => client);
    observeRedis('bull', async () => client);

    const used = await points('redis.memory.used');
    assert.deepEqual(used.filter((point) => point.attributes.redis === 'bull').map((point) => point.value), [1000]);
    assert.equal(pointFor(await points('redis.memory.max'), { redis: 'bull' })?.value, 4000);
    assert.equal(pointFor(await points('redis.keys.evicted'), { redis: 'bull' })?.value, 7);
  });

  it('skips a Redis it cannot reach', async () => {
    observeRedis('down', () => Promise.reject(new Error('connection refused')));

    assert.equal(pointFor(await points('redis.memory.used'), { redis: 'down' }), undefined);
  });
});
