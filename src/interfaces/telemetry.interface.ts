export interface TelemetryOptions {
  /** Paths of incoming HTTP requests that make no span, matched without the query string. */
  ignoredIncomingPaths?: string[];
}

export interface Telemetry {
  shutdown(): Promise<void>;
}

export interface MetricExportOptions {
  exportIntervalMillis: number;
  exportTimeoutMillis: number;
}
