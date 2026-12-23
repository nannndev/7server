import { Router, Request, Response } from 'express';
import { withServer, sftpTarget } from '../../http/handlers.js';
import { withSftp } from '../../infra/ssh.js';
import { need } from '../../http/auth.js';
import path from 'path';
import {
  scanBackups,
  executeBackup,
  restoreBackup,
  deleteBackupFile,
  getProfiles,
  saveProfile,
  deleteProfile
} from './service.js';
import {
  listDestinations,
  saveDestination,
  deleteDestination,
  testDestination,
  listArchives,
  uploadArchive,
  pullArchive,
  deleteArchive,
  downloadArchive
} from './s3.js';

export const backupRoutes = Router();

// Scan existing backup archives on the server
backupRoutes.get(
  '/servers/:id/backups',
  withServer(async (target) => {
    return await scanBackups(target);
  })
);

// Trigger a backup immediately
backupRoutes.post(
  '/servers/:id/backups/run',
  need('service.control'),
  withServer(async (target, req: Request) => {
    return await executeBackup(target, req.body);
  })
);

// Restore a backup
backupRoutes.post(
  '/servers/:id/backups/restore',
  need('service.control'),
  withServer(async (target, req: Request) => {
    return await restoreBackup(target, req.body);
  })
);

// Delete a backup archive file
backupRoutes.delete(
  '/servers/:id/backups/file',
  need('service.control'),
  withServer(async (target, req: Request) => {
    const { filepath } = req.body;
    if (!filepath) throw new Error('Filepath is required');
    await deleteBackupFile(target, filepath);
    return { success: true };
  })
);

// Download a backup file directly
backupRoutes.get('/servers/:id/backups/download', need('service.control'), async (req: Request, res: Response) => {
  const target = sftpTarget(req, res);
  if (!target) return;

  const file = String(req.query.path || '');
  if (!file) {
    res.status(400).json({ success: false, error: 'Filepath is required' });
    return;
  }

  const filename = path.basename(file);
  try {
    await withSftp(target, (sftp) =>
      new Promise<void>((resolve, reject) => {
        const stream = sftp.createReadStream(file);
        stream.on('error', reject);
        stream.on('end', () => resolve());
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        stream.pipe(res);
      })
    );
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ success: false, error: err.message });
    else res.end();
  }
});

// Off-site S3 destinations are global (credentials), so only admins manage them.
backupRoutes.get('/backups/destinations', need('service.control'), (_req: Request, res: Response) => {
  res.json({ success: true, data: listDestinations() });
});
backupRoutes.post('/backups/destinations', need('server.manage'), (req: Request, res: Response) => {
  res.json({ success: true, data: saveDestination(req.body) });
});
backupRoutes.delete('/backups/destinations/:destId', need('server.manage'), (req: Request, res: Response) => {
  deleteDestination(String(req.params.destId));
  res.json({ success: true });
});
backupRoutes.post('/backups/destinations/:destId/test', need('server.manage'), async (req: Request, res: Response) => {
  res.json({ success: true, data: await testDestination(String(req.params.destId)) });
});

// Archives of this server in a destination (each server has its own folder in the bucket).
backupRoutes.get(
  '/servers/:id/backups/s3/:destId',
  withServer(async (target, req: Request) => listArchives(String(req.params.destId), target.name))
);
backupRoutes.post(
  '/servers/:id/backups/s3/:destId/upload',
  need('service.control'),
  withServer(async (target, req: Request) => uploadArchive(String(req.params.destId), target, String(req.body?.filepath || '')))
);
// Copies the archive back to /var/backups/7server on the server; the normal restore then uses it.
backupRoutes.post(
  '/servers/:id/backups/s3/:destId/pull',
  need('service.control'),
  withServer(async (target, req: Request) => ({ filepath: await pullArchive(String(req.params.destId), target, String(req.body?.key || '')) }))
);
backupRoutes.delete(
  '/servers/:id/backups/s3/:destId',
  need('service.control'),
  withServer(async (target, req: Request) => {
    await deleteArchive(String(req.params.destId), target.name, String(req.body?.key || ''));
    return { success: true };
  })
);
backupRoutes.get('/servers/:id/backups/s3/:destId/download', need('service.control'), async (req: Request, res: Response) => {
  const target = sftpTarget(req, res);
  if (!target) return;
  try {
    const key = String(req.query.key || '');
    const { body, size } = await downloadArchive(String(req.params.destId), target.name, key);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(key).replace(/"/g, '')}"`);
    if (size) res.setHeader('Content-Length', String(size));
    body.on('error', () => res.end());
    body.pipe(res);
  } catch (err: any) {
    if (!res.headersSent) res.status(err.status || 500).json({ success: false, error: err.message });
    else res.end();
  }
});

// Profiles CRUD
backupRoutes.get(
  '/servers/:id/backups/profiles',
  withServer(async (target) => {
    return getProfiles(target.id);
  })
);

backupRoutes.post(
  '/servers/:id/backups/profiles',
  need('service.control'),
  withServer(async (target, req: Request) => {
    return saveProfile(target.id, req.body);
  })
);

backupRoutes.delete(
  '/servers/:id/backups/profiles/:profileId',
  need('service.control'),
  withServer(async (target, req: Request) => {
    deleteProfile(target.id, String(req.params.profileId));
    return { success: true };
  })
);
