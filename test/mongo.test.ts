import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startTelemetry } from '../dist/index.js';

// The CommonJS loader the package and the SDK are loaded through.
const cjsRequire = createRequire(`${process.cwd()}/`);

interface Wrapped {
  __wrapped?: boolean;
}

describe('Mongo instrumentation', () => {
  it('wraps the mongodb driver and mongoose when they load after telemetry starts', async () => {
    const telemetry = startTelemetry({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' });
    assert.ok(telemetry, 'telemetry did not start');

    const { Connection } = cjsRequire('mongodb/lib/cmap/connection') as {
      Connection: { prototype: { command: Wrapped } };
    };
    assert.equal(Connection.prototype.command.__wrapped, true, 'the driver sends commands without spans');

    const mongoose = cjsRequire('mongoose') as { Model: { prototype: { save: Wrapped } } };
    assert.equal(mongoose.Model.prototype.save.__wrapped, true, 'mongoose saves without spans');

    await telemetry.shutdown();
  });
});
