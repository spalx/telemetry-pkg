import type { Counter, Gauge, Histogram, ObservableGauge } from '@opentelemetry/api';
import { JOB_DURATION_BUCKETS_SECONDS, METER_NAME, QUEUE_STATES } from './constants/queue.constants';
import type {
  FinishedJob,
  JobOutcome,
  JobSchedulerInfo,
  ObservableQueue,
  ObservableWorker,
} from './interfaces/queue.interface';
import { otelApi } from './otel-api';
import { isTelemetryEnabled } from './telemetry';
import { withTimeout } from './timeout';

let queueJobsGauge: ObservableGauge | undefined;
let schedulerNextRunGauge: ObservableGauge | undefined;
let jobsProcessedCounter: Counter | undefined;
let jobDurationHistogram: Histogram | undefined;
let schedulerLastRunGauge: Gauge | undefined;

function getQueueJobsGauge(): ObservableGauge {
  queueJobsGauge ??= otelApi().metrics.getMeter(METER_NAME).createObservableGauge('bullmq.queue.jobs', {
    description: 'Jobs in a queue, per state',
    unit: '{job}',
  });
  return queueJobsGauge;
}

function getSchedulerNextRunGauge(): ObservableGauge {
  schedulerNextRunGauge ??= otelApi()
    .metrics.getMeter(METER_NAME)
    .createObservableGauge('bullmq.job_scheduler.next_run.timestamp', {
      description: "When a job scheduler's next job is due, in Unix time",
      unit: 's',
    });
  return schedulerNextRunGauge;
}

function observeJobSchedulers(queue: string, listSchedulers: () => Promise<JobSchedulerInfo[]>): void {
  getSchedulerNextRunGauge().addCallback(async (result) => {
    try {
      const schedulers = await withTimeout(listSchedulers());
      for (const scheduler of schedulers) {
        if (typeof scheduler.next === 'number' && Number.isFinite(scheduler.next)) {
          result.observe(scheduler.next / 1000, {
            queue,
            scheduler: scheduler.id ?? scheduler.key,
            job_name: scheduler.name,
          });
        }
      }
    } catch (error) {
      otelApi().diag.warn(`telemetry: could not list the job schedulers of queue ${queue}`, error);
    }
  });
}

/**
 * Reports the queue's jobs per state at every metric export, as `bullmq.queue.jobs` {queue, state}. A queue that can
 * list its job schedulers also has each one's next run reported, as `bullmq.job_scheduler.next_run.timestamp`
 * {queue, scheduler, job_name}, in seconds.
 */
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
  const listSchedulers = queue.getJobSchedulers?.bind(queue);
  if (listSchedulers) {
    observeJobSchedulers(queue.name, listSchedulers);
  }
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
  // A retried attempt hasn't ended its run. The SDK keeps exporting each value until the process ends.
  if (job.repeatJobKey && outcome !== 'retried') {
    schedulerLastRunGauge ??= meter.createGauge('bullmq.job_scheduler.last_run.timestamp', {
      description: "When a job scheduler's latest run ended, per outcome, in Unix time",
      unit: 's',
    });
    schedulerLastRunGauge.record((job.finishedOn ?? Date.now()) / 1000, {
      queue,
      scheduler: job.repeatJobKey,
      job_name: job.name,
      outcome,
    });
  }
}

/**
 * Counts every finished attempt as `bullmq.jobs.processed` {queue, job_name, outcome}, and its duration as
 * `bullmq.job.duration`. A failed attempt with attempts left is `retried`; the last one is `failed`. A job a job
 * scheduler created (one with a `repeatJobKey`) also has its run's end recorded as
 * `bullmq.job_scheduler.last_run.timestamp` {queue, scheduler, job_name, outcome}, in seconds, when it completes or
 * fails its last attempt.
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
