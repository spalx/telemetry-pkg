import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

interface Outcome {
  code: number | null;
  signal: NodeJS.Signals | null;
  output: string;
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

// Starts a process that keeps itself alive, sends it the signal once it is ready, and reports how it ended.
function signalChild(script: string, endpoint: string, signal: NodeJS.Signals): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH, OTEL_EXPORTER_OTLP_ENDPOINT: endpoint, OTEL_SERVICE_NAME: 'shutdown-check' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`the process was still running 10 s after ${signal}; output: ${output}`));
    }, 10000);
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes('ready')) {
        child.kill(signal);
      }
    });
    child.on('exit', (code, exitSignal) => {
      clearTimeout(timer);
      resolve({ code, signal: exitSignal, output });
    });
  });
}

const STARTS_TELEMETRY = `
  const { startTelemetry } = require('./dist/index.js');
  startTelemetry();
  setInterval(() => {}, 1000);
`;

describe('a shutdown signal', () => {
  const collector = createServer((_req, res) => res.writeHead(200).end());
  after(() => collector.close());

  it('ends the process with 143 after the flush, when only the package handles SIGTERM', async () => {
    const endpoint = `http://127.0.0.1:${await listen(collector)}`;
    const outcome = await signalChild(`${STARTS_TELEMETRY} console.log('ready');`, endpoint, 'SIGTERM');

    assert.equal(outcome.code, 143);
    assert.equal(outcome.signal, null);
  });

  it('ends the process with 130 after the flush, when only the package handles SIGINT', async () => {
    const endpoint = `http://127.0.0.1:${(collector.address() as AddressInfo).port}`;
    const outcome = await signalChild(`${STARTS_TELEMETRY} console.log('ready');`, endpoint, 'SIGINT');

    assert.equal(outcome.code, 130);
    assert.equal(outcome.signal, null);
  });

  it('leaves the exit to the application when it handles the signal too', async () => {
    const endpoint = `http://127.0.0.1:${(collector.address() as AddressInfo).port}`;
    const appHandles = `${STARTS_TELEMETRY}
      process.on('SIGTERM', () => {
        console.log('application shutdown');
        setTimeout(() => process.exit(0), 300);
      });
      console.log('ready');
    `;
    const outcome = await signalChild(appHandles, endpoint, 'SIGTERM');

    assert.equal(outcome.code, 0);
    assert.ok(outcome.output.includes('application shutdown'), 'the application did not handle the signal');
  });
});
