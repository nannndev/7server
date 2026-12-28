export interface FirewallRule {
  number: number;
  to: string;
  action: string;
  from: string;
  comment?: string;
  isV6: boolean;
  /** Covers the SSH port 7Server uses. */
  isSsh: boolean;
}

// Same shape as FirewallStatus in client/src/features/servers/api.ts.
export interface FirewallStatus {
  installed: boolean;
  enabled: boolean;
  defaultIncoming: string;
  defaultOutgoing: string;
  rules: FirewallRule[];
  sshPort: number;
  sshSafe: boolean;
}

export interface RuleInput {
  action: 'allow' | 'deny';
  port: number | string;
  protocol?: 'tcp' | 'udp' | 'any';
  fromIp?: string;
  comment?: string;
}

/** What one rule of a set does on a server. `rule`: the rule it replaces, or the one that is checked first. */
export interface RuleChange {
  command: string;
  state: 'new' | 'same' | 'replaces' | 'useless';
  rule?: string;
}

// Same shape as RuleSetPlan in client/src/features/servers/api.ts.
export interface RuleSetPlan {
  /** While UFW is off, rules are saved and start working once it is on. */
  enabled: boolean;
  changes: RuleChange[];
}

export interface RulePreview {
  allowed: boolean;
  reason?: string;
  command: string;
  activeSshPort: number;
  willBlockSsh: boolean;
}
