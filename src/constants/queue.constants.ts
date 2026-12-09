export const METER_NAME = '@spalx/telemetry-pkg';

export const QUEUE_STATES = ['waiting', 'active', 'delayed', 'prioritized', 'paused'] as const;

// Jobs range from milliseconds to report builds of half an hour.
export const JOB_DURATION_BUCKETS_SECONDS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1800];

// A connection that retries forever must not hold up every other metric of the export.
export const READ_TIMEOUT_MS = 5000;
