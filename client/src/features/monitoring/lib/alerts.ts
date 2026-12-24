import type { ActiveAlert } from '../api';

/** Alert messages are written for Discord: drop the bold marks and escapes. */
export const plainAlert = (s: string) => s.replace(/\*\*/g, '').replace(/\\(.)/g, '$1');

const isMetric = (key: string) => /^srv:.*:(cpu|mem|disk)$/.test(key);

/** CPU, RAM and disk alerts not shown yet. With `seen` null (first load) nothing counts as new. */
export function newMetricAlerts(active: ActiveAlert[], seen: Set<string> | null) {
  const metric = active.filter((a) => isMetric(a.key));
  return {
    fresh: seen ? metric.filter((a) => !seen.has(a.key) && !a.acknowledged) : [],
    seen: new Set(metric.map((a) => a.key))
  };
}
