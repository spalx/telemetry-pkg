import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { startTelemetry } from '../../dist/index.js';
import type { TelemetryOptions } from '../../dist/index.js';

// The CommonJS loader the package and the SDK are loaded through.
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

// One request through an Express app with a named middleware; returns the exported trace bodies as text.
export async function exportedExpressSpans(options: TelemetryOptions): Promise<string> {
  const traces: Buffer[] = [];
  const collector = createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.url === '/v1/traces') traces.push(body);
    res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
  });
  const collectorPort = await listen(collector);
  const telemetry = startTelemetry({ OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collectorPort}` }, options);
  if (!telemetry) throw new Error('telemetry did not start');

  const express = cjsRequire('express') as typeof import('express');
  const app = express();
  app.use(function stampRequest(_req, _res, next) {
    next();
  });
  app.get('/orders/:id', (_req, res) => {
    res.send('ok');
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  await get((server.address() as AddressInfo).port, '/orders/42');
  await telemetry.shutdown();
  server.close();
  collector.close();

  return Buffer.concat(traces).toString('latin1');
}
