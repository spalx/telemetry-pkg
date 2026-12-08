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

Or start it yourself, for example with other options:

```ts
import { startTelemetry } from '@spalx/telemetry-pkg';

startTelemetry(process.env, { ignoredIncomingPaths: ['/health', '/ready'] });
```

`startTelemetry` returns the running SDK, or `undefined` when telemetry is off.
`flushTelemetry(telemetry)` sends what is still queued and stops it, and never throws.

---

## Configuration

| Variable | Effect |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Collector base URL, e.g. `http://otel-collector:4318`. Telemetry is off when unset or empty. |
| `OTEL_SERVICE_NAME` | The `service.name` every span and metric carries. |
| `OTEL_SDK_DISABLED` | `true` turns telemetry off even when an endpoint is set. |

The SDK reads the rest of the standard `OTEL_*` variables (resource attributes, batch sizes, export
interval and so on). When telemetry is off, the SDK is not even loaded.

---

## What it records

- **Traces:** incoming and outgoing HTTP (`http`, `express`, `fetch`/`undici`), PostgreSQL (`pg`),
  Redis (`ioredis`) and Kafka (`kafkajs`). Trace context propagates over HTTP headers and Kafka
  message headers.
- **Metrics:** Node.js runtime (event loop, heap, garbage collection) and HTTP request durations,
  exported every 60 seconds by default.
- **Logs:** every line written by a `winston` logger created after telemetry starts, as an
  OpenTelemetry log record with its severity, its fields and the active trace. What the logger writes
  to its own transports is unchanged: no trace ids are added to them.
- Incoming requests to `/health` make no span by default; pass `ignoredIncomingPaths` to change
  that list.

Export failures are silent and never affect the service; set `OTEL_LOG_LEVEL=debug` to see them.
Spans that can't be delivered are dropped once the SDK's bounded queue is full. On `SIGTERM` or
`SIGINT` the queued telemetry is flushed. If nothing else handles the signal, it is raised again
afterwards, so the process still exits.

---

## Tests

```bash
pnpm test
```
