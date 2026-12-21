import type { IncomingMessage } from 'node:http';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import { DEFAULT_IGNORED_INCOMING_PATHS } from './constants/telemetry.constants';
import type { MetricExportOptions, Telemetry, TelemetryOptions } from './interfaces/telemetry.interface';
import { metricExportOptions } from './metric-export';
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
  const sdk = createSdk(
    endpoint,
    env.OTEL_SERVICE_NAME,
    metricExportOptions(env),
    options.ignoredIncomingPaths ?? DEFAULT_IGNORED_INCOMING_PATHS,
    options.expressMiddlewareSpans ?? true,
  );
  sdk.start();
  flushOnShutdownSignals(sdk);
  return sdk;
}

function createSdk(
  endpointBase: string,
  serviceName: string | undefined,
  metricExport: MetricExportOptions,
  ignoredIncomingPaths: string[],
  expressMiddlewareSpans: boolean,
): NodeSDK {
  const { NodeSDK } = require('@opentelemetry/sdk-node') as typeof import('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } =
    require('@opentelemetry/exporter-trace-otlp-proto') as typeof import('@opentelemetry/exporter-trace-otlp-proto');
  const { OTLPMetricExporter } =
    require('@opentelemetry/exporter-metrics-otlp-proto') as typeof import('@opentelemetry/exporter-metrics-otlp-proto');
  const { PeriodicExportingMetricReader } =
    require('@opentelemetry/sdk-metrics') as typeof import('@opentelemetry/sdk-metrics');
  const { OTLPLogExporter } =
    require('@opentelemetry/exporter-logs-otlp-proto') as typeof import('@opentelemetry/exporter-logs-otlp-proto');
  const { BatchLogRecordProcessor } = require('@opentelemetry/sdk-logs') as typeof import('@opentelemetry/sdk-logs');
  const { HttpInstrumentation } =
    require('@opentelemetry/instrumentation-http') as typeof import('@opentelemetry/instrumentation-http');
  const { ExpressInstrumentation, ExpressLayerType } =
    require('@opentelemetry/instrumentation-express') as typeof import('@opentelemetry/instrumentation-express');
  const { UndiciInstrumentation } =
    require('@opentelemetry/instrumentation-undici') as typeof import('@opentelemetry/instrumentation-undici');
  const { PgInstrumentation } =
    require('@opentelemetry/instrumentation-pg') as typeof import('@opentelemetry/instrumentation-pg');
  const { MongoDBInstrumentation } =
    require('@opentelemetry/instrumentation-mongodb') as typeof import('@opentelemetry/instrumentation-mongodb');
  const { MongooseInstrumentation } =
    require('@opentelemetry/instrumentation-mongoose') as typeof import('@opentelemetry/instrumentation-mongoose');
  const { IORedisInstrumentation } =
    require('@opentelemetry/instrumentation-ioredis') as typeof import('@opentelemetry/instrumentation-ioredis');
  const { KafkaJsInstrumentation } =
    require('@opentelemetry/instrumentation-kafkajs') as typeof import('@opentelemetry/instrumentation-kafkajs');
  const { RuntimeNodeInstrumentation } =
    require('@opentelemetry/instrumentation-runtime-node') as typeof import('@opentelemetry/instrumentation-runtime-node');
  const { WinstonInstrumentation } =
    require('@opentelemetry/instrumentation-winston') as typeof import('@opentelemetry/instrumentation-winston');

  const ignored = new Set(ignoredIncomingPaths);
  const endpoint = endpointBase.replace(/\/+$/, '');

  return new NodeSDK({
    serviceName: serviceName || undefined,
    // Passed explicitly, since the env given to startTelemetry may not be process.env.
    traceExporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
    logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter({ url: `${endpoint}/v1/logs` }) })],
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }),
        ...metricExport,
      }),
    ],
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request: IncomingMessage) => ignored.has(pathOf(request.url)),
      }),
      new ExpressInstrumentation(expressMiddlewareSpans ? {} : { ignoreLayersType: [ExpressLayerType.MIDDLEWARE] }),
      new UndiciInstrumentation(),
      new PgInstrumentation(),
      new MongoDBInstrumentation(),
      new MongooseInstrumentation(),
      new IORedisInstrumentation(),
      new KafkaJsInstrumentation(),
      new RuntimeNodeInstrumentation(),
      // Correlation would add trace ids to every console and file line; the log records get them from the context.
      new WinstonInstrumentation({ disableLogCorrelation: true }),
    ],
  });
}

function pathOf(url: string | undefined): string {
  return (url ?? '').split('?')[0];
}
