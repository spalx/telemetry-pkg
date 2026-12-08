import type { IncomingMessage } from 'node:http';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import { DEFAULT_IGNORED_INCOMING_PATHS } from './constants/telemetry.constants';
import type { Telemetry, TelemetryOptions } from './interfaces/telemetry.interface';
import { flushOnShutdownSignals } from './shutdown';

export function isTelemetryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    return false;
  }
  return env.OTEL_SDK_DISABLED?.trim().toLowerCase() !== 'true';
}

// Call it before anything loads the libraries it instruments.
export function startTelemetry(
  env: NodeJS.ProcessEnv = process.env,
  options: TelemetryOptions = {},
): Telemetry | undefined {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint || !isTelemetryEnabled(env)) {
    return undefined;
  }

  // Loaded only here, so a process with telemetry off never loads the SDK.
  const sdk = createSdk(endpoint, env.OTEL_SERVICE_NAME, options.ignoredIncomingPaths ?? DEFAULT_IGNORED_INCOMING_PATHS);
  sdk.start();
  flushOnShutdownSignals(sdk);
  return sdk;
}

function createSdk(endpointBase: string, serviceName: string | undefined, ignoredIncomingPaths: string[]): NodeSDK {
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

  const ignored = new Set(ignoredIncomingPaths);
  const endpoint = endpointBase.replace(/\/+$/, '');

  return new NodeSDK({
    serviceName: serviceName || undefined,
    // Passed explicitly, since the env given to startTelemetry may not be process.env.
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
