import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { observeQueue, observeRedis, observeWorker } from '../dist/index.js';

const cjsRequire = createRequire(`${process.cwd()}/`);

describe('queue and Redis helpers when telemetry is off', () => {
  it('do nothing, and load no OpenTelemetry module', () => {
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    const worker = Object.assign(new EventEmitter(), { name: 'jobs' });
    let countsRead = false;
    let redisRead = false;

    observeQueue({ name: 'jobs', getJobCounts: async () => ((countsRead = true), {}) });
    observeWorker(worker);
    observeRedis('bull', async () => ((redisRead = true), { info: async () => '' }));
    worker.emit('completed', { name: 'job', attemptsMade: 1, opts: {}, processedOn: 0, finishedOn: 1 });

    assert.equal(worker.listenerCount('completed'), 0);
    assert.equal(countsRead, false);
    assert.equal(redisRead, false);
    assert.deepEqual(Object.keys(cjsRequire.cache).filter((key) => key.includes('@opentelemetry')), []);
  });
});
