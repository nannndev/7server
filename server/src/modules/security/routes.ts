import { Router, Request } from 'express';
import { withServer } from '../../http/handlers.js';
import { need } from '../../http/auth.js';
import { fetchSshKeys, addSshKey, deleteSshKey, fetchHardeningStatus, unbanIp, fetchDeployUserStatus, setupDeployUser } from './service.js';

export const securityRoutes = Router();

securityRoutes.get('/servers/:id/security/keys', need('server.read'), withServer(async (target) => {
  return await fetchSshKeys(target);
}));

securityRoutes.post('/servers/:id/security/keys', need('server.manage'), withServer(async (target, req: Request) => {
  const { key } = req.body;
  if (!key) throw new Error('Public key is required');
  return await addSshKey(target, key);
}));

securityRoutes.delete('/servers/:id/security/keys/:keyId', need('server.manage'), withServer(async (target, req: Request) => {
  const keyId = req.params.keyId as string;
  return await deleteSshKey(target, keyId);
}));

securityRoutes.get('/servers/:id/security/hardening', need('server.read'), withServer(async (target) => {
  return await fetchHardeningStatus(target);
}));

securityRoutes.get('/servers/:id/security/deploy-user', need('server.read'), withServer(async (target) => {
  return await fetchDeployUserStatus(target);
}));

securityRoutes.post('/servers/:id/security/deploy-user', need('server.manage'), withServer(async (target) => {
  return await setupDeployUser(target);
}));

securityRoutes.post('/servers/:id/security/fail2ban/unban', need('firewall.manage'), withServer(async (target, req: Request) => {
  const { ip } = req.body;
  if (!ip) throw new Error('IP address is required');
  return await unbanIp(target, ip);
}));
