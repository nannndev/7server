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

export interface RulePreview {
  allowed: boolean;
  reason?: string;
  command: string;
  activeSshPort: number;
  willBlockSsh: boolean;
}
