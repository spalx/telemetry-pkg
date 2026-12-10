import {
  DEFAULT_METRIC_EXPORT_INTERVAL_MS,
  DEFAULT_METRIC_EXPORT_TIMEOUT_MS,
} from './constants/telemetry.constants';
import type { MetricExportOptions } from './interfaces/telemetry.interface';

// The SDK reads these two variables only for readers it builds itself, so an explicit reader applies its rules here.
export function metricExportOptions(env: NodeJS.ProcessEnv): MetricExportOptions {
  const exportIntervalMillis = positiveNumber(env.OTEL_METRIC_EXPORT_INTERVAL) ?? DEFAULT_METRIC_EXPORT_INTERVAL_MS;
  const exportTimeoutMillis = positiveNumber(env.OTEL_METRIC_EXPORT_TIMEOUT) ?? DEFAULT_METRIC_EXPORT_TIMEOUT_MS;
  // The reader refuses a timeout longer than its interval.
  return { exportIntervalMillis, exportTimeoutMillis: Math.min(exportTimeoutMillis, exportIntervalMillis) };
}

function positiveNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') {
    return undefined;
  }
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}
