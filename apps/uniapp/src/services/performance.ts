export type PerformanceKind = 'request' | 'page';
export type PerformanceStatus = 'success' | 'failure';

export interface PerformanceEvent {
  kind: PerformanceKind;
  module: string;
  action?: string;
  transport?: string;
  durationMs: number;
  status: PerformanceStatus;
}

export interface PerformanceDetails {
  action?: string;
  transport?: string;
}

export type PerformanceSink = (event: PerformanceEvent) => void;

export function performanceEvent(
  kind: PerformanceKind,
  module: string,
  startedAt: number,
  status: PerformanceStatus,
  details?: PerformanceDetails,
): PerformanceEvent {
  const elapsed = Date.now() - startedAt;
  return {
    kind,
    module,
    ...(typeof details?.action === 'string' ? { action: details.action } : {}),
    ...(typeof details?.transport === 'string' ? { transport: details.transport } : {}),
    durationMs: Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed)) : 0,
    status,
  };
}

export function logPerformanceEvent(event: PerformanceEvent, enabled: boolean, sink?: PerformanceSink): void {
  if (!enabled) return;
  (sink || ((value) => console.info('[performance]', value)))(event);
}
