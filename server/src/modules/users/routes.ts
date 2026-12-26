import { Router, Request, Response } from 'express';
import { need } from '../../http/auth.js';
import { 
  getSafeUsers, 
  createUser, 
  updateUser, 
  deleteUser,
  getUserById
} from './store.js';
import { 
  changePasswordService, 
  resetPasswordByAdmin, 
  listSessionsService, 
  revokeSessionService,
  logoutService,
  setupTotpService,
  confirmTotpService,
  disableTotpService
} from './service.js';
import { readAudit, exportAuditCsv } from '../../infra/audit.js';
import { clearSessionCookie } from '../../http/cookies.js';
import { refuse, sendError } from '../../http/errors.js';

export const usersRoutes = Router();

// ---------------- User Self Profile & Sessions ----------------

usersRoutes.get('/auth/me', (req: Request, res: Response) => {
  if (!req.user) return refuse(res, 'AUTH_REQUIRED');
  res.json({
    success: true,
    data: {
      user: {
        id: req.user.id,
        username: req.user.username,
        role: req.user.role,
        servers: req.user.servers,
        permissions: req.user.permissions,
        totpEnabled: Boolean(getUserById(req.user.id)?.totpEnabled)
      },
      sessionId: req.user.sessionId
    }
  });
});

usersRoutes.post('/auth/change-password', async (req: Request, res: Response) => {
  if (!req.user) return refuse(res, 'AUTH_REQUIRED');
  try {
    const { oldPassword, newPassword } = req.body || {};
    await changePasswordService(req.user.id, oldPassword, newPassword, req.ip || '');
    res.json({ success: true, message: 'Password changed' });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

// ---------------- 2FA (TOTP) Profile Endpoints ----------------

usersRoutes.post('/auth/2fa/setup', async (req: Request, res: Response) => {
  if (!req.user) return refuse(res, 'AUTH_REQUIRED');
  try {
    const data = await setupTotpService(req.user.id);
    res.json({ success: true, ...data });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

usersRoutes.post('/auth/2fa/confirm', async (req: Request, res: Response) => {
  if (!req.user) return refuse(res, 'AUTH_REQUIRED');
  try {
    const { code } = req.body || {};
    const data = await confirmTotpService(req.user.id, String(code || ''));
    res.json({ success: true, recoveryCodes: data.recoveryCodes });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

usersRoutes.post('/auth/2fa/disable', async (req: Request, res: Response) => {
  if (!req.user) return refuse(res, 'AUTH_REQUIRED');
  try {
    const { password } = req.body || {};
    await disableTotpService(req.user.id, String(password || ''));
    res.json({ success: true, message: 'Two-factor sign-in turned off' });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

usersRoutes.post('/auth/logout', (req: Request, res: Response) => {
  if (req.user?.sessionId) {
    logoutService(req.user.sessionId, req.user.username, req.ip || '');
  }
  clearSessionCookie(req, res);
  res.json({ success: true, message: 'Signed out' });
});

// ---------------- Sessions Management ----------------

usersRoutes.get('/sessions', (req: Request, res: Response) => {
  if (!req.user) return refuse(res, 'AUTH_REQUIRED');
  const sessions = listSessionsService(req.user);
  res.json({ success: true, data: sessions });
});

usersRoutes.delete('/sessions/:id', (req: Request, res: Response) => {
  if (!req.user) return refuse(res, 'AUTH_REQUIRED');
  try {
    revokeSessionService(req.user, req.params.id as string, req.ip || '');
    res.json({ success: true, message: 'Session ended' });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

// ---------------- Admin User Management ----------------

usersRoutes.get('/users', need('users.manage'), (req: Request, res: Response) => {
  res.json({ success: true, data: getSafeUsers() });
});

usersRoutes.post('/users', need('users.manage'), async (req: Request, res: Response) => {
  try {
    const { username, password, role, servers } = req.body || {};
    if (!username || !password || !role) {
      return refuse(res, 'USER_FIELDS_REQUIRED');
    }
    const newUser = await createUser({ username, password, role, servers });
    res.json({ success: true, data: newUser });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

usersRoutes.put('/users/:id', need('users.manage'), async (req: Request, res: Response) => {
  try {
    const { role, servers, disabled, password } = req.body || {};
    const updated = await updateUser(req.params.id as string, { role, servers, disabled, password });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

usersRoutes.delete('/users/:id', need('users.manage'), (req: Request, res: Response) => {
  try {
    if (req.user?.id === req.params.id) {
      return refuse(res, 'USER_IS_YOU');
    }
    const ok = deleteUser(req.params.id as string);
    if (!ok) return refuse(res, 'USER_NOT_FOUND');
    res.json({ success: true, message: 'User deleted' });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

usersRoutes.post('/users/:id/reset-password', need('users.manage'), async (req: Request, res: Response) => {
  try {
    const { password } = req.body || {};
    await resetPasswordByAdmin(req.user?.username || 'admin', req.params.id as string, password, req.ip || '');
    res.json({ success: true, message: 'Password reset' });
  } catch (err: any) {
    sendError(res, err, 400);
  }
});

// ---------------- Audit Log Per User ----------------

usersRoutes.get('/audit', need('server.read'), (req: Request, res: Response) => {
  const { limit, user, server, search } = req.query;
  const entries = readAudit({
    limit: limit ? parseInt(String(limit), 10) : 200,
    user: user ? String(user) : undefined,
    server: server ? String(server) : undefined,
    search: search ? String(search) : undefined
  });
  res.json({ success: true, data: entries });
});

usersRoutes.get('/audit/export.csv', need('server.read'), (req: Request, res: Response) => {
  const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : 1000;
  const csv = exportAuditCsv(limit);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="7server-audit-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

