import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function run(entry: string, env: NodeJS.ProcessEnv): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', entry, 'test/fixtures/esm-app.mjs'], {
      env: { ...process.env, ...env },
      stdio: 'inherit',
    });
    child.on('exit', (code) => resolve(code));
  });
}

describe('the ESM entry', () => {
  const traces: Buffer[] = [];
  const collector = createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.url === '/v1/traces') {
      traces.push(body);
    }
    res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
  });

  after(() => collector.close());

  it('instruments the libraries an ES module imports', async () => {
    await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
    const { port } = collector.address() as AddressInfo;

    await run('@spalx/telemetry-pkg/register.mjs', {
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
      OTEL_SERVICE_NAME: 'orders-service',
    });

    const body = Buffer.concat(traces).toString('latin1');
    assert.ok(body.includes('orders-service'), 'no spans reached the collector');
    assert.ok(body.includes('/orders/:id'), 'express routes are not instrumented');
  });

  it('starts nothing without an endpoint', async () => {
    const code = await run('@spalx/telemetry-pkg/register.mjs', { OTEL_EXPORTER_OTLP_ENDPOINT: '' });
    assert.equal(code, null);
  });
});
