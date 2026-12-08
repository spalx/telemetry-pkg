import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { flushTelemetry, isTelemetryEnabled, startTelemetry } from '../dist/index.js';

interface Export {
  path: string;
  contentType: string;
  body: Buffer;
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function get(port: number, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path }, (res) => {
      res.resume();
      res.on('end', () => resolve());
    })
      .on('error', reject)
      .end();
  });
}

// The CommonJS loader the package and the SDK are loaded through.
const cjsRequire = createRequire(`${process.cwd()}/`);

function loadedOpenTelemetryModules(): string[] {
  return Object.keys(cjsRequire.cache).filter((key) => key.includes('@opentelemetry'));
}

describe('isTelemetryEnabled', () => {
  it('is off without an OTLP endpoint', () => {
    assert.equal(isTelemetryEnabled({}), false);
    assert.equal(isTelemetryEnabled({ OTEL_EXPORTER_OTLP_ENDPOINT: '' }), false);
  });

  it('is off when the SDK is disabled', () => {
    assert.equal(
      isTelemetryEnabled({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318', OTEL_SDK_DISABLED: 'true' }),
      false,
    );
    assert.equal(
      isTelemetryEnabled({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318', OTEL_SDK_DISABLED: 'TRUE' }),
      false,
    );
  });

  it('is on with an endpoint', () => {
    assert.equal(isTelemetryEnabled({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' }), true);
    assert.equal(
      isTelemetryEnabled({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318', OTEL_SDK_DISABLED: 'false' }),
      true,
    );
  });
});

describe('startTelemetry when off', () => {
  it('starts nothing and loads no OpenTelemetry module', () => {
    assert.equal(startTelemetry({}), undefined);
    assert.deepEqual(loadedOpenTelemetryModules(), []);
  });
});

describe('startTelemetry when on', () => {
  const exports: Export[] = [];
  const collector = createServer(async (req, res) => {
    exports.push({
      path: req.url ?? '',
      contentType: String(req.headers['content-type']),
      body: await readBody(req),
    });
    res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
  });
  let app: Server | undefined;

  after(() => {
    collector.close();
    app?.close();
  });

  it('sends spans for incoming requests, except health checks, under the service name', async () => {
    const collectorPort = await listen(collector);
    const telemetry = startTelemetry({
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collectorPort}`,
      OTEL_SERVICE_NAME: 'orders-service',
    });
    assert.ok(telemetry, 'telemetry did not start');

    // The SDK patches http when it is required after the SDK starts, as in a service that imports register first.
    const http = cjsRequire('node:http') as typeof import('node:http');
    app = http.createServer((_req, res) => res.end('ok'));
    const appPort = await listen(app);
    await get(appPort, '/orders/42');
    await get(appPort, '/health');
    await telemetry.shutdown();

    const traces = exports.filter((e) => e.path === '/v1/traces');
    assert.ok(traces.length > 0, 'no trace export reached the collector');
    assert.equal(traces[0].contentType, 'application/x-protobuf');

    const body = Buffer.concat(traces.map((e) => e.body)).toString('latin1');
    assert.ok(body.includes('orders-service'), 'spans do not carry the service name');
    assert.ok(body.includes('/orders/42'), 'no span for the incoming request');
    assert.ok(!body.includes('/health'), 'a health check made a span');

    assert.ok(
      exports.some((e) => e.path === '/v1/metrics'),
      'no metric export reached the collector',
    );
  });
});

describe('flushTelemetry', () => {
  it('reports a failed flush to the OpenTelemetry diagnostic logger instead of throwing', async () => {
    const { diag, DiagLogLevel } = cjsRequire('@opentelemetry/api') as typeof import('@opentelemetry/api');
    const reported: unknown[][] = [];
    const capture = (...args: unknown[]): void => {
      reported.push(args);
    };
    diag.setLogger(
      { error: capture, warn: capture, info: capture, debug: capture, verbose: capture },
      DiagLogLevel.ALL,
    );
    const failure = new Error('collector unreachable');

    await flushTelemetry({ shutdown: () => Promise.reject(failure) });

    diag.disable();
    assert.ok(
      reported.some((args) => args.includes(failure)),
      'the failure was not reported to the diagnostic logger',
    );
  });
});
