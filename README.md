# telemetry-pkg

Starts OpenTelemetry tracing, metrics and logs for a Node.js service, and sends them over OTLP/HTTP to
a collector. It is configured only from the standard `OTEL_*` environment variables, and does nothing
until an OTLP endpoint is set.

---

## Usage

Import the register entry point before anything else, so the libraries below are instrumented when
they load:

```ts
import '@spalx/telemetry-pkg/register';
import express from 'express';
// ...
```

That works in a service compiled to CommonJS. In an ES module service, a module's imports are bound before its
first line runs, so start Node with the ESM entry instead. It registers the loader hook the instrumentations need
to patch imported libraries, then starts telemetry:

```sh
node --import @spalx/telemetry-pkg/register.mjs dist/main.js
```

Or start it yourself, for example with other options:

```ts
import { startTelemetry } from '@spalx/telemetry-pkg';

startTelemetry(process.env, { ignoredIncomingPaths: ['/health', '/ready'] });
```

| Option | Effect |
|---|---|
| `ignoredIncomingPaths` | Incoming request paths that make no span, matched without the query string. Default `['/health']`. |
| `expressMiddlewareSpans` | `false` records no span for an Express middleware (`cors`, `json`, a logger, …). The HTTP span, router spans and request handler spans stay. Default `true`. |

`startTelemetry` returns the running SDK, or `undefined` when telemetry is off.
`flushTelemetry(telemetry)` sends what is still queued and stops it, and never throws.

---

## Configuration

| Variable | Effect |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Collector base URL, e.g. `http://otel-collector:4318`. Telemetry is off when unset or empty. |
| `OTEL_SERVICE_NAME` | The `service.name` every span and metric carries. |
| `OTEL_SDK_DISABLED` | `true` turns telemetry off even when an endpoint is set. |
| `OTEL_METRIC_EXPORT_INTERVAL` | Milliseconds between metric exports. Default `60000`. |
| `OTEL_METRIC_EXPORT_TIMEOUT` | Milliseconds before a metric export is given up. Default `30000`, and never more than the interval. |

These five are read from the env passed to `startTelemetry`, which is `process.env` by default. A
metric value that isn't a number above zero is ignored. The SDK reads the rest of the standard
`OTEL_*` variables (resource attributes, batch sizes and so on) from `process.env`. When telemetry is
off, the SDK is not even loaded.

---

## What it records

- **Traces:** incoming and outgoing HTTP (`http`, `express`, `fetch`/`undici`), PostgreSQL (`pg`),
  MongoDB (`mongodb`, and `mongoose` operations), Redis (`ioredis`) and Kafka (`kafkajs`). Trace context propagates over HTTP headers and Kafka
  message headers.
- **Metrics:** Node.js runtime (event loop, heap, garbage collection) and HTTP request durations,
  exported every 60 seconds by default.
- **Logs:** every line written by a `winston` logger created after telemetry starts, as an
  OpenTelemetry log record with its severity, its fields and the active trace. What the logger writes
  to its own transports is unchanged: no trace ids are added to them.
- Incoming requests to `/health` make no span by default; pass `ignoredIncomingPaths` to change
  that list.
- Every Express middleware makes a span of its own by default, so a request through eight middlewares
  carries eight spans before its handler. Pass `expressMiddlewareSpans: false` to leave them out.

Export failures are silent and never affect the service; set `OTEL_LOG_LEVEL=debug` to see them.
Spans that can't be delivered are dropped once the SDK's bounded queue is full. On `SIGTERM` or
`SIGINT` the queued telemetry is flushed. If the application handles the signal too, it decides when
the process exits. If nothing else handles it, the process exits after the flush with code 128 plus
the signal's number (143 for `SIGTERM`, 130 for `SIGINT`), also as PID 1 in a container.

## Queues and Redis

Three helpers report job queues and their Redis through the same metrics. They depend on no queue or
Redis library: any object of the right shape works, BullMQ's `Queue` and `Worker` included. With
telemetry off they do nothing and load nothing.

```ts
import { observeQueue, observeRedis, observeWorker } from '@spalx/telemetry-pkg';

const queue = new Queue('charges', { connection });
observeQueue(queue);
observeRedis('bull', () => queue.getBackend().client);

const worker = new Worker('charges', processor, { connection });
observeWorker(worker);
```

| Metric | Type | Attributes |
|---|---|---|
| `bullmq.queue.jobs` | gauge, read at each export | `queue`, `state`: `waiting`, `active`, `delayed`, `prioritized`, `paused` |
| `bullmq.jobs.processed` | counter | `queue`, `job_name`, `outcome`: `completed`, `retried` (attempts left) or `failed` (last attempt) |
| `bullmq.job.duration` | histogram, seconds, 10 ms to 30 min | as above |
| `bullmq.job_scheduler.next_run.timestamp` | gauge, Unix seconds, read at each export | `queue`, `scheduler` (its id), `job_name` |
| `bullmq.job_scheduler.last_run.timestamp` | gauge, Unix seconds, when a run ends | `queue`, `scheduler` (its id), `job_name`, `outcome`: `completed` or `failed` |
| `redis.memory.used`, `redis.memory.max` | gauges, bytes; `max` 0 means no limit | `redis` |
| `redis.keys.evicted` | counter | `redis` |

- **A job scheduler's next run** is reported for a queue that has `getJobSchedulers()`, as BullMQ's `Queue` does.
  BullMQ sets it when a worker takes the scheduler's current job, so a next run that stays in the past means no
  worker took it. A scheduler without a next run is left out. One removed while the process runs keeps its last
  next run until the process restarts (the SDK keeps an observed value), so it reads as overdue too.
- **A job scheduler's latest run** is recorded by `observeWorker` for a job with a `repeatJobKey`, as BullMQ gives
  every job a scheduler creates: its end time, once for `completed` and once for `failed`. A failed attempt with
  attempts left hasn't ended the run, so it records nothing. A latest `failed` newer than the latest `completed`
  means the scheduler's last run failed. Each value is exported until the process ends; a restart starts empty, so
  read it over a time range.
- **Failures are counted as they happen,** so they're counted even when failed jobs are removed from
  Redis at once.
- **`observeRedis` is idempotent by name,** so every queue sharing one Redis can call it.
- **A read that fails, or takes over 5 seconds, is skipped for that export.** It's reported to the
  OpenTelemetry diagnostic logger, and never reaches the queue, the worker or the process.

---

## Tests

```bash
pnpm test
```
