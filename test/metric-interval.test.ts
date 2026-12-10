import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { startTelemetry } from '../dist/index.js';
import { metricExportOptions } from '../dist/src/metric-export.js';

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

describe('metricExportOptions', () => {
  it('defaults to an export every 60 s, given up after 30 s', () => {
    assert.deepEqual(metricExportOptions({}), { exportIntervalMillis: 60000, exportTimeoutMillis: 30000 });
  });

  it('reads the interval and the timeout from the standard variables', () => {
    assert.deepEqual(
      metricExportOptions({ OTEL_METRIC_EXPORT_INTERVAL: '15000', OTEL_METRIC_EXPORT_TIMEOUT: '5000' }),
      { exportIntervalMillis: 15000, exportTimeoutMillis: 5000 },
    );
  });

  it('ignores a value that is not a number above zero', () => {
    for (const value of ['', ' ', 'soon', '0', '-5']) {
      assert.deepEqual(
        metricExportOptions({ OTEL_METRIC_EXPORT_INTERVAL: value, OTEL_METRIC_EXPORT_TIMEOUT: value }),
        { exportIntervalMillis: 60000, exportTimeoutMillis: 30000 },
        `"${value}" was not ignored`,
      );
    }
  });

  it('cuts a timeout longer than the interval to the interval', () => {
    assert.deepEqual(metricExportOptions({ OTEL_METRIC_EXPORT_INTERVAL: '10000' }), {
      exportIntervalMillis: 10000,
      exportTimeoutMillis: 10000,
    });
    assert.deepEqual(
      metricExportOptions({ OTEL_METRIC_EXPORT_INTERVAL: '10000', OTEL_METRIC_EXPORT_TIMEOUT: '20000' }),
      { exportIntervalMillis: 10000, exportTimeoutMillis: 10000 },
    );
  });
});

describe('startTelemetry with OTEL_METRIC_EXPORT_INTERVAL', () => {
  let metricExports = 0;
  const collector = createServer((req, res) => {
    if (req.url === '/v1/metrics') {
      metricExports += 1;
    }
    req.resume();
    req.on('end', () => res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end());
  });
  after(() => collector.close());

  it('exports metrics at that interval, read from the env it is given', async () => {
    const port = await listen(collector);
    const telemetry = startTelemetry({
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
      OTEL_SERVICE_NAME: 'interval-check',
      OTEL_METRIC_EXPORT_INTERVAL: '200',
    });
    assert.ok(telemetry, 'telemetry did not start');

    await sleep(1100);
    const beforeShutdown = metricExports;
    await telemetry.shutdown();

    assert.ok(beforeShutdown >= 3, `only ${beforeShutdown} metric exports in 1.1 s`);
  });
});
