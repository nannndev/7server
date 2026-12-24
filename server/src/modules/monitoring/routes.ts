import { Router, Request, Response } from 'express';
import {
  acknowledgeAlert,
  removeMonitor,
  saveMonitor,
  clearAlertHistory,
  getAlertHistory,
  getSettings as getMonitorSettings,
  getStatus as getMonitorStatus,
  getUptime,
  runMetricsPollNow,
  runUptimeChecks,
  runUpdateChecks,
  sendCustomWebhook,
  sendDiscord,
  sendTelegram,
  updateSettings as updateMonitorSettings
} from './monitor.js';
import { readAudit } from '../../infra/audit.js';
import { metricHistory, uptimeHistory } from '../../infra/db.js';
import { withServer } from '../../http/handlers.js';
import { need } from '../../http/auth.js';
import { getStatusPageConfig, renderStatusPage, tokenMatches, updateStatusPage } from './statusPage.js';

// Mounted before requireAuth: anyone with the link may read it, so it shows only the picked domains.
export const statusPagePublicRoutes = Router();
statusPagePublicRoutes.get('/status/:token', (req: Request, res: Response) => {
  if (!tokenMatches(String(req.params.token))) return res.status(404).type('text').send('Not found');
  const cfg = getStatusPageConfig();
  const byDomain = new Map(getUptime().map((r) => [r.domain, r]));
  const rows = cfg.domains.map((d) => byDomain.get(d)).filter((r) => r !== undefined);
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(renderStatusPage(cfg.title, rows));
});

export const monitoringRoutes = Router();
monitoringRoutes.get('/audit', (req: Request, res: Response) => {
  const limit = Math.min(Number(req.query.limit) || 200, 2000);
  const user = req.query.user ? String(req.query.user) : undefined;
  const search = req.query.search ? String(req.query.search) : undefined;
  res.json({ success: true, data: readAudit({ limit, user, search }) });
});

monitoringRoutes.get('/servers/:id/audit', withServer(async (target, req: Request) => {
  const limit = Math.min(Number(req.query.limit) || 150, 1000);
  const serverId = target.id;
  const host = target.host;
  const all = readAudit({ limit: 2000, server: serverId });
  return all
    .filter((entry) => entry.path.includes(serverId) || entry.detail.includes(serverId) || entry.detail.includes(host))
    .slice(0, limit);
}));


monitoringRoutes.get('/servers/:id/history', (req: Request, res: Response) => {
  // hours: how far back. step: at least this many minutes per point.
  const hours = Math.min(24 * 3650, Math.max(1, Number(req.query.hours) || 24));
  const step = Math.min(24 * 60, Math.max(0, Number(req.query.step) || 0));
  res.json({ success: true, data: metricHistory(req.params.id as string, hours, step) });
});

monitoringRoutes.get('/monitor', (_req: Request, res: Response) => {
  res.json({ success: true, data: { settings: getMonitorSettings(), status: getMonitorStatus(), history: getAlertHistory(60) } });
});

monitoringRoutes.put('/monitor', need('server.manage'), (req: Request, res: Response) => {
  try {
    res.json({ success: true, data: updateMonitorSettings(req.body) });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

monitoringRoutes.post('/monitor/run', need('service.control'), async (_req: Request, res: Response) => {
  await runMetricsPollNow();
  res.json({ success: true, data: { settings: getMonitorSettings(), status: getMonitorStatus(), history: getAlertHistory(60) } });
});

monitoringRoutes.post('/monitor/discord-test', need('server.manage'), async (_req: Request, res: Response) => {
  try {
    await sendDiscord('✅ **7Server**: notifikasi Discord berhasil terhubung.', 'ok');
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

monitoringRoutes.post('/monitor/telegram-test', need('server.manage'), async (_req: Request, res: Response) => {
  try {
    await sendTelegram('✅ 7Server: notifikasi Telegram berhasil terhubung.');
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

monitoringRoutes.post('/monitor/webhook-test', need('server.manage'), async (_req: Request, res: Response) => {
  try {
    await sendCustomWebhook('✅ 7Server: notifikasi Custom Webhook berhasil terhubung.', 'ok');
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

monitoringRoutes.post('/monitor/alerts/:key/ack', need('service.control'), (req: Request, res: Response) => {
  const ok = acknowledgeAlert(decodeURIComponent(String(req.params.key || '')));
  res.json({ success: ok, data: getMonitorStatus() });
});

monitoringRoutes.get('/monitor/history', (req: Request, res: Response) => {
  const limit = Math.min(Number(req.query.limit) || 60, 200);
  res.json({ success: true, data: getAlertHistory(limit) });
});

monitoringRoutes.delete('/monitor/history', need('server.manage'), (_req: Request, res: Response) => {
  clearAlertHistory();
  res.json({ success: true });
});

monitoringRoutes.get('/uptime', (_req: Request, res: Response) => {
  res.json({ success: true, data: getUptime() });
});

monitoringRoutes.post('/uptime/run', need('service.control'), async (_req: Request, res: Response) => {
  await runUptimeChecks();
  res.json({ success: true, data: getUptime() });
});

monitoringRoutes.get('/status-page', need('server.manage'), (_req: Request, res: Response) => {
  res.json({ success: true, data: getStatusPageConfig() });
});

monitoringRoutes.put('/status-page', need('server.manage'), (req: Request, res: Response) => {
  res.json({ success: true, data: updateStatusPage(req.body) });
});

monitoringRoutes.post('/updates/run', need('service.control'), async (_req: Request, res: Response) => {
  await runUpdateChecks();
  res.json({ success: true });
});

monitoringRoutes.get('/uptime/history', (req: Request, res: Response) => {
  const hours = req.query.hours === '168' ? 168 : 24;
  res.json({ success: true, data: uptimeHistory(String(req.query.target || ''), hours) });
});

// The server connects to whatever address is stored here, so adding one is an admin action.
monitoringRoutes.post('/uptime/monitors', need('server.manage'), async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveMonitor(req.body, true) });
});

monitoringRoutes.put('/uptime/monitors', need('server.manage'), async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveMonitor(req.body, false) });
});

monitoringRoutes.delete('/uptime/monitors', need('server.manage'), (req: Request, res: Response) => {
  res.json({ success: true, data: removeMonitor(String(req.body?.target || '')) });
});
