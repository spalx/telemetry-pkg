import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';
import { startTelemetry } from '../dist/index.js';

const cjsRequire = createRequire(`${process.cwd()}/`);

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

describe('logs', () => {
  const logExports: Buffer[] = [];
  const collector = createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.url === '/v1/logs') {
      logExports.push(body);
    }
    res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
  });

  after(() => collector.close());

  it('sends winston lines as log records with the active trace, and leaves the console line unchanged', async () => {
    const port = await listen(collector);
    const telemetry = startTelemetry({
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
      OTEL_SERVICE_NAME: 'orders-service',
    });
    assert.ok(telemetry, 'telemetry did not start');

    // Loaded after the SDK starts, as the shared loggers are in a service that imports register first.
    const winston = cjsRequire('winston') as typeof import('winston');
    const { trace } = cjsRequire('@opentelemetry/api') as typeof import('@opentelemetry/api');
    const consoleOutput = new PassThrough();
    const lines: string[] = [];
    consoleOutput.on('data', (chunk: Buffer) => lines.push(chunk.toString()));
    const logger = winston.createLogger({
      format: winston.format.printf(({ level, message, ...meta }) => `[${level}] ${message} ${JSON.stringify(meta)}`),
      transports: [new winston.transports.Stream({ stream: consoleOutput })],
    });

    let traceId = '';
    trace.getTracer('test').startActiveSpan('handle order', (span) => {
      traceId = span.spanContext().traceId;
      logger.info('Order created', { order_id: 42 });
      span.end();
    });
    await telemetry.shutdown();

    assert.equal(lines.length, 1);
    assert.equal(lines[0].trim(), '[info] Order created {"order_id":42}', 'the console line changed');

    const exported = Buffer.concat(logExports);
    assert.ok(exported.length > 0, 'no log export reached the collector');
    const text = exported.toString('latin1');
    assert.ok(text.includes('Order created'), 'the log message was not exported');
    assert.ok(text.includes('orders-service'), 'the log record does not carry the service name');
    assert.ok(exported.includes(Buffer.from(traceId, 'hex')), 'the log record does not carry the active trace id');
  });
});
