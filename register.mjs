// The entry for ES module services: node --import @spalx/telemetry-pkg/register.mjs. A module's imports are bound
// before its first line runs, so an ESM service can't start telemetry from its own code in time; this registers the
// loader hook that lets the instrumentations patch imported libraries, then starts telemetry.
import { createRequire, register as registerAsync } from 'node:module';
import { register, supportsSyncHooks } from 'import-in-the-middle/register-hooks.mjs';

const require = createRequire(import.meta.url);
const { isTelemetryEnabled, startTelemetry } = require('./dist/index.js');

if (isTelemetryEnabled()) {
  // In-thread hooks where Node supports them; module.register() is deprecated there.
  if (supportsSyncHooks()) {
    register();
  } else {
    registerAsync('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
  }
  startTelemetry();
}
