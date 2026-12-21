export interface TelemetryOptions {
  /** Paths of incoming HTTP requests that make no span, matched without the query string. */
  ignoredIncomingPaths?: string[];
  /** `false` records no span for an Express middleware; routers, request handlers and the HTTP span stay. Default `true`. */
  expressMiddlewareSpans?: boolean;
}

export interface Telemetry {
  shutdown(): Promise<void>;
}

export interface MetricExportOptions {
  exportIntervalMillis: number;
  exportTimeoutMillis: number;
}
