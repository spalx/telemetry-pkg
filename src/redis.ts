import type { ObservableCounter, ObservableGauge } from '@opentelemetry/api';
import { METER_NAME } from './constants/queue.constants';
import type { RedisInfoClient } from './interfaces/queue.interface';
import { otelApi } from './otel-api';
import { isTelemetryEnabled } from './telemetry';
import { withTimeout } from './timeout';

interface RedisInstruments {
  memoryUsed: ObservableGauge;
  memoryMax: ObservableGauge;
  keysEvicted: ObservableCounter;
}

const observedNames = new Set<string>();
let instruments: RedisInstruments | undefined;

function getInstruments(): RedisInstruments {
  if (!instruments) {
    const meter = otelApi().metrics.getMeter(METER_NAME);
    instruments = {
      memoryUsed: meter.createObservableGauge('redis.memory.used', { description: 'Memory Redis uses', unit: 'By' }),
      memoryMax: meter.createObservableGauge('redis.memory.max', {
        description: "Redis's memory limit; 0 means none",
        unit: 'By',
      }),
      keysEvicted: meter.createObservableCounter('redis.keys.evicted', {
        description: 'Keys Redis evicted to stay within its memory limit',
        unit: '{key}',
      }),
    };
  }
  return instruments;
}

function infoValue(info: string, key: string): number | undefined {
  const match = info.match(new RegExp(`^${key}:(\\d+)\\r?$`, 'm'));
  return match ? Number(match[1]) : undefined;
}

/**
 * Reports a Redis's memory used, its limit and its evicted keys at every metric export, as `redis.memory.used`,
 * `redis.memory.max` and `redis.keys.evicted` {redis}. A name already observed is ignored, so every queue sharing one
 * Redis can call it.
 */
export function observeRedis(name: string, getClient: () => Promise<RedisInfoClient>): void {
  if (!isTelemetryEnabled() || observedNames.has(name)) {
    return;
  }
  observedNames.add(name);

  const { memoryUsed, memoryMax, keysEvicted } = getInstruments();
  otelApi().metrics.getMeter(METER_NAME).addBatchObservableCallback(
    async (result) => {
      try {
        const client = await withTimeout(getClient());
        const [memory, stats] = await withTimeout(Promise.all([client.info('memory'), client.info('stats')]));
        const attributes = { redis: name };
        const used = infoValue(memory, 'used_memory');
        const max = infoValue(memory, 'maxmemory');
        const evicted = infoValue(stats, 'evicted_keys');
        if (used !== undefined) result.observe(memoryUsed, used, attributes);
        if (max !== undefined) result.observe(memoryMax, max, attributes);
        if (evicted !== undefined) result.observe(keysEvicted, evicted, attributes);
      } catch (error) {
        otelApi().diag.warn(`telemetry: could not read Redis ${name}`, error);
      }
    },
    [memoryUsed, memoryMax, keysEvicted]
  );
}
