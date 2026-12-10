export const DEFAULT_IGNORED_INCOMING_PATHS = ['/health'];
export const SHUTDOWN_SIGNALS: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];
// The SDK's own defaults for the two metric reader variables.
export const DEFAULT_METRIC_EXPORT_INTERVAL_MS = 60000;
export const DEFAULT_METRIC_EXPORT_TIMEOUT_MS = 30000;
