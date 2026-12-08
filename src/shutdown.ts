import { SHUTDOWN_SIGNALS } from './constants/telemetry.constants';
import type { Telemetry } from './interfaces/telemetry.interface';

// A failed flush goes to OpenTelemetry's own diagnostic logger, which stays silent unless OTEL_LOG_LEVEL is set.
export async function flushTelemetry(telemetry: Telemetry): Promise<void> {
  try {
    await telemetry.shutdown();
  } catch (error) {
    const { diag } = require('@opentelemetry/api') as typeof import('@opentelemetry/api');
    diag.debug('Telemetry could not be flushed', error);
  }
}

// The application decides when the process exits; this only gives queued telemetry its chance to leave first.
// When nothing else handles the signal, it is raised again after the flush, so the process still ends.
export function flushOnShutdownSignals(telemetry: Telemetry): void {
  for (const signal of SHUTDOWN_SIGNALS) {
    const onSignal = async (): Promise<void> => {
      const alone = process.listenerCount(signal) === 1;
      process.removeListener(signal, onSignal);
      await flushTelemetry(telemetry);
      if (alone) {
        process.kill(process.pid, signal);
      }
    };
    process.on(signal, onSignal);
  }
}
