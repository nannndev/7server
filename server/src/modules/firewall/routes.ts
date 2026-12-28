import { Router } from 'express';
import { need } from '../../http/auth.js';
import { withServer } from '../../http/handlers.js';
import { problem } from '../../http/errors.js';
import { auditDetail } from '../../http/audit.js';
import { 
  getFirewallStatus, 
  previewRuleChange, 
  addFirewallRule, 
  deleteFirewallRule, 
  toggleFirewallState,
  planRuleSet,
  applyRuleSet
} from './service.js';

export const firewallRoutes = Router();

// Read firewall status
firewallRoutes.get('/servers/:id/firewall', need('server.read'), withServer(async (target) => {
  return await getFirewallStatus(target);
}));

// Preview rule change with safeguards
firewallRoutes.post('/servers/:id/firewall/preview', need('firewall.manage'), withServer(async (target, req) => {
  const { action, port, protocol, fromIp } = req.body || {};
  return previewRuleChange(target, action, port, protocol, fromIp);
}));

// Add firewall rule
firewallRoutes.post('/servers/:id/firewall/rules', need('firewall.manage'), withServer(async (target, req) => {
  const { action, port, protocol, fromIp, comment } = req.body || {};
  return await addFirewallRule(target, action, port, protocol, fromIp, comment);
}));

// A set of rules. The dashboard calls these once per server, so every server has its own answer, access check and audit line.
firewallRoutes.post('/servers/:id/firewall/rule-set/preview', need('firewall.manage'), withServer((target, req) => planRuleSet(target, req.body?.rules)));

firewallRoutes.post('/servers/:id/firewall/rule-set', need('firewall.manage'), withServer(async (target, req, res) => {
  const rules = req.body?.rules;
  // Before the change, so that a refused or undone one is logged with its rules too.
  if (Array.isArray(rules)) auditDetail(res, rules.map((r) => [r?.action, r?.port, r?.protocol, r?.fromIp].filter(Boolean).join(' ')).join('; ').slice(0, 500));
  return applyRuleSet(target, rules);
}));

// Delete firewall rule
firewallRoutes.delete('/servers/:id/firewall/rules/:num', need('firewall.manage'), withServer(async (target, req) => {
  const num = parseInt(req.params.num as string, 10);
  if (isNaN(num)) throw problem('FIREWALL_RULE_NOT_FOUND', { rule: String(req.params.num) });
  return await deleteFirewallRule(target, num);
}));

// Toggle firewall on/off
firewallRoutes.post('/servers/:id/firewall/toggle', need('firewall.manage'), withServer(async (target, req) => {
  const { enable } = req.body || {};
  return await toggleFirewallState(target, !!enable);
}));

