import type { Counter, Histogram, ObservableGauge } from '@opentelemetry/api';
import { JOB_DURATION_BUCKETS_SECONDS, METER_NAME, QUEUE_STATES } from './constants/queue.constants';
import type { FinishedJob, JobOutcome, ObservableQueue, ObservableWorker } from './interfaces/queue.interface';
import { otelApi } from './otel-api';
import { isTelemetryEnabled } from './telemetry';
import { withTimeout } from './timeout';

let queueJobsGauge: ObservableGauge | undefined;
let jobsProcessedCounter: Counter | undefined;
let jobDurationHistogram: Histogram | undefined;

function getQueueJobsGauge(): ObservableGauge {
  queueJobsGauge ??= otelApi().metrics.getMeter(METER_NAME).createObservableGauge('bullmq.queue.jobs', {
    description: 'Jobs in a queue, per state',
    unit: '{job}',
  });
  return queueJobsGauge;
}

/** Reports the queue's jobs per state at every metric export, as `bullmq.queue.jobs` {queue, state}. */
export function observeQueue(queue: ObservableQueue): void {
  if (!isTelemetryEnabled()) {
    return;
  }
  getQueueJobsGauge().addCallback(async (result) => {
    try {
      const counts = await withTimeout(queue.getJobCounts(...QUEUE_STATES));
      for (const state of QUEUE_STATES) {
        result.observe(counts[state] ?? 0, { queue: queue.name, state });
      }
    } catch (error) {
      otelApi().diag.warn(`telemetry: could not count the jobs of queue ${queue.name}`, error);
    }
  });
}

function outcomeOfFailure(job: FinishedJob): JobOutcome {
  return job.attemptsMade >= Math.max(job.opts.attempts ?? 1, 1) ? 'failed' : 'retried';
}

function record(queue: string, job: FinishedJob, outcome: JobOutcome): void {
  const meter = otelApi().metrics.getMeter(METER_NAME);
  jobsProcessedCounter ??= meter.createCounter('bullmq.jobs.processed', {
    description: 'Job attempts that finished, by outcome',
    unit: '{job}',
  });
  jobDurationHistogram ??= meter.createHistogram('bullmq.job.duration', {
    description: 'Time from the start of a job attempt to its end',
    unit: 's',
    advice: { explicitBucketBoundaries: JOB_DURATION_BUCKETS_SECONDS },
  });

  const attributes = { queue, job_name: job.name, outcome };
  jobsProcessedCounter.add(1, attributes);
  if (job.processedOn !== undefined) {
    jobDurationHistogram.record(((job.finishedOn ?? Date.now()) - job.processedOn) / 1000, attributes);
  }
}

/**
 * Counts every finished attempt as `bullmq.jobs.processed` {queue, job_name, outcome}, and its duration as
 * `bullmq.job.duration`. A failed attempt with attempts left is `retried`; the last one is `failed`.
 */
export function observeWorker(worker: ObservableWorker): void {
  if (!isTelemetryEnabled()) {
    return;
  }
  worker.on('completed', (job) => record(worker.name, job, 'completed'));
  worker.on('failed', (job) => {
    if (job) {
      record(worker.name, job, outcomeOfFailure(job));
    }
  });
}
