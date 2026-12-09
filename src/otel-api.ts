// Loaded on first use, so a process with telemetry off never loads OpenTelemetry.
export function otelApi(): typeof import('@opentelemetry/api') {
  return require('@opentelemetry/api') as typeof import('@opentelemetry/api');
}
