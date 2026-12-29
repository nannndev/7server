import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServerItem, ServerMetrics } from '@/features/servers';
import { acknowledgeAlertApi, fetchMonitor, type ActiveAlert, type AlertHistoryEntry, type MonitorSettings, type Thresholds } from '@/features/monitoring/api';
import { newMetricAlerts, plainAlert } from '@/features/monitoring/lib/alerts';

export const DEFAULT_THRESHOLDS: Thresholds = { cpu: 90, mem: 90, disk: 90 };

export function getAlerts(m: ServerMetrics | null | undefined, t: Thresholds): string[] {
  if (!m) return [];
  const out: string[] = [];
  if (m.cpuUsagePercent >= t.cpu) out.push(`CPU ${m.cpuUsagePercent}%`);
  if ((m.memory?.usedPercent || 0) >= t.mem) out.push(`RAM ${m.memory.usedPercent}%`);
  if ((m.disk?.usedPercent || 0) >= t.disk) out.push(`Disk ${m.disk.usedPercent}%`);
  return out;
}

/**
 * Alert thresholds + active alerts from the server (the background monitor owns them), and a browser
 * notification once per CPU, RAM or disk alert.
 */
export function useMonitorSettings() {
  const [limits, setLimits] = useState<Pick<MonitorSettings, 'thresholds' | 'serverThresholds'>>({ thresholds: DEFAULT_THRESHOLDS, serverThresholds: {} });
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [activeAlerts, setActiveAlerts] = useState<ActiveAlert[]>([]);
  const [alertHistory, setAlertHistory] = useState<AlertHistoryEntry[]>([]);
  // Alerts already shown; null until the first load, so opening the page does not repeat old ones.
  const notified = useRef<Set<string> | null>(null);

  const sync = useCallback(() => {
    fetchMonitor()
      .then((d) => {
        setLimits(d.settings);
        setActiveAlerts(d.status.activeAlerts || []);
        const { fresh, seen } = newMetricAlerts(d.status.activeAlerts || [], notified.current);
        notified.current = seen;
        if ('Notification' in window && Notification.permission === 'granted') {
          for (const a of fresh) new Notification('7Server', { body: plainAlert(a.message) });
        }
        setActiveAlertCount(d.status.activeAlerts.filter((a) => !a.acknowledged).length);
        setAlertHistory(d.history || []);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    sync();
    const t = setInterval(sync, 60000);
    return () => clearInterval(t);
  }, [sync]);

  const ackAlert = useCallback(async (key: string) => {
    try {
      const nextStatus = await acknowledgeAlertApi(key);
      setActiveAlerts(nextStatus.activeAlerts || []);
      setActiveAlertCount((nextStatus.activeAlerts || []).filter((a) => !a.acknowledged).length);
    } catch {
      // ignore
    }
  }, []);

  const thresholdsFor = (id: string): Thresholds => ({ ...limits.thresholds, ...limits.serverThresholds[id] });

  return {
    thresholdsFor,
    setLimits,
    activeAlertCount,
    setActiveAlertCount,
    activeAlerts,
    alertHistory,
    ackAlert,
    syncMonitor: sync,
    alertsFor: (s: ServerItem) => getAlerts(s.metrics, thresholdsFor(s.id))
  };
}
