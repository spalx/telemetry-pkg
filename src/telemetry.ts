import type { IncomingMessage } from 'node:http';
import type { NodeSDK } from '@opentelemetry/sdk-node';

export interface TelemetryOptions {
  /** Paths of incoming HTTP requests that make no span, matched without the query string. */
  ignoredIncomingPaths?: string[];
}

export interface Telemetry {
  /** Sends what is still queued and stops the SDK. */
  shutdown(): Promise<void>;
}

const DEFAULT_IGNORED_INCOMING_PATHS = ['/health'];
const SHUTDOWN_SIGNALS: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

export function isTelemetryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    return false;
  }
  return env.OTEL_SDK_DISABLED?.trim().toLowerCase() !== 'true';
}

/**
 * Starts tracing and metrics when an OTLP endpoint is configured, and does nothing otherwise.
 * Call it before anything loads the libraries it instruments.
 */
export function startTelemetry(
  env: NodeJS.ProcessEnv = process.env,
  options: TelemetryOptions = {},
): Telemetry | undefined {
  if (!isTelemetryEnabled(env)) {
    return undefined;
  }

  // Loaded only here, so a process with telemetry off never loads the SDK.
  const sdk = createSdk(env, options.ignoredIncomingPaths ?? DEFAULT_IGNORED_INCOMING_PATHS);
  sdk.start();
  flushOnShutdownSignals(sdk);
  return sdk;
}

function createSdk(env: NodeJS.ProcessEnv, ignoredIncomingPaths: string[]): NodeSDK {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { NodeSDK } = require('@opentelemetry/sdk-node') as typeof import('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } =
    require('@opentelemetry/exporter-trace-otlp-proto') as typeof import('@opentelemetry/exporter-trace-otlp-proto');
  const { OTLPMetricExporter } =
    require('@opentelemetry/exporter-metrics-otlp-proto') as typeof import('@opentelemetry/exporter-metrics-otlp-proto');
  const { PeriodicExportingMetricReader } =
    require('@opentelemetry/sdk-metrics') as typeof import('@opentelemetry/sdk-metrics');
  const { HttpInstrumentation } =
    require('@opentelemetry/instrumentation-http') as typeof import('@opentelemetry/instrumentation-http');
  const { ExpressInstrumentation } =
    require('@opentelemetry/instrumentation-express') as typeof import('@opentelemetry/instrumentation-express');
  const { UndiciInstrumentation } =
    require('@opentelemetry/instrumentation-undici') as typeof import('@opentelemetry/instrumentation-undici');
  const { PgInstrumentation } =
    require('@opentelemetry/instrumentation-pg') as typeof import('@opentelemetry/instrumentation-pg');
  const { IORedisInstrumentation } =
    require('@opentelemetry/instrumentation-ioredis') as typeof import('@opentelemetry/instrumentation-ioredis');
  const { KafkaJsInstrumentation } =
    require('@opentelemetry/instrumentation-kafkajs') as typeof import('@opentelemetry/instrumentation-kafkajs');
  const { RuntimeNodeInstrumentation } =
    require('@opentelemetry/instrumentation-runtime-node') as typeof import('@opentelemetry/instrumentation-runtime-node');
  /* eslint-enable @typescript-eslint/no-require-imports */

  const ignored = new Set(ignoredIncomingPaths);
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT!.replace(/\/+$/, '');

  return new NodeSDK({
    serviceName: env.OTEL_SERVICE_NAME || undefined,
    // Passed explicitly, since the env given here may not be process.env.
    traceExporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
    metricReaders: [
      new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }) }),
    ],
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request: IncomingMessage) => ignored.has(pathOf(request.url)),
      }),
      new ExpressInstrumentation(),
      new UndiciInstrumentation(),
      new PgInstrumentation(),
      new IORedisInstrumentation(),
      new KafkaJsInstrumentation(),
      new RuntimeNodeInstrumentation(),
    ],
  });
}

function pathOf(url: string | undefined): string {
  return (url ?? '').split('?')[0];
}

// The application decides when the process exits; this only gives queued telemetry its chance to leave first.
// When nothing else handles the signal, it is raised again after the flush, so the process still ends.
function flushOnShutdownSignals(sdk: NodeSDK): void {
  for (const signal of SHUTDOWN_SIGNALS) {
    const onSignal = (): void => {
      const alone = process.listenerCount(signal) === 1;
      process.removeListener(signal, onSignal);
      sdk
        .shutdown()
        .catch(() => undefined)
        .finally(() => {
          if (alone) {
            process.kill(process.pid, signal);
          }
        });
    };
    process.on(signal, onSignal);
  }
}
