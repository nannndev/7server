import { v4 as uuidv4 } from 'uuid';
import { listDocs, replaceDocs } from '../../infra/db.js';
import { problem } from '../../http/errors.js';
import { User, SafeUser, Session, Role } from './types.js';
import { hashPassword, hashToken, generateToken } from './passwords.js';

// Users and sessions live in 7server.db (collections users, sessions); sessions keep only a token hash.
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

let memoryUsers: User[] = [];
let memorySessions: Session[] = [];
let initialized = false;

function loadUsers(): User[] {
  try {
    return listDocs<User>('users');
  } catch (e: any) {
    console.warn('[users] Failed to read users:', e.message);
  }
  return [];
}

function saveUsers(users: User[]) {
  memoryUsers = users;
  try {
    replaceDocs('users', users, (u) => u.id);
  } catch (e: any) {
    console.error('[users] Failed to write users:', e.message);
  }
}

function loadSessions(): Session[] {
  try {
    const now = Date.now();
    return listDocs<Session>('sessions').filter((s) => s.expiresAt > now);
  } catch (e: any) {
    console.warn('[sessions] Failed to read sessions:', e.message);
  }
  return [];
}

function saveSessions(sessions: Session[]) {
  memorySessions = sessions;
  try {
    replaceDocs('sessions', sessions, (x) => x.id);
  } catch (e: any) {
    console.error('[sessions] Failed to write sessions:', e.message);
  }
}

export async function initUsersStore(seedPassword?: string) {
  if (initialized) return;
  memoryUsers = loadUsers();
  memorySessions = loadSessions();

  // No users yet: seed an admin only when a password was given explicitly (DASHBOARD_PASSWORD, or the
  // dashboard.password of an older install). Otherwise the first visitor sets one up (setup.ts).
  if (memoryUsers.length === 0 && seedPassword) {
    console.log('[users] Creating admin user from the configured password...');
    const hashed = await hashPassword(seedPassword);
    const adminUser: User = {
      id: uuidv4(),
      username: 'admin',
      passwordHash: hashed,
      role: 'admin',
      servers: '*',
      createdAt: new Date().toISOString()
    };
    saveUsers([adminUser]);
    console.log('[users] Admin user created with default/existing dashboard password.');
  }

  initialized = true;
}

export function toSafeUser(user: User): SafeUser {
  const { passwordHash, totpSecretEnc, totpRecoveryHashes, ...safe } = user;
  return {
    ...safe,
    totpEnabled: Boolean(user.totpEnabled)
  };
}

export function getUsers(): User[] {
  // Always from the database: another process (7server reset-password) may have changed it.
  return (memoryUsers = loadUsers());
}

export function getSafeUsers(): SafeUser[] {
  return getUsers().map(toSafeUser);
}

export function getUserById(id: string): User | undefined {
  return getUsers().find((u) => u.id === id);
}

export function getUserByUsername(username: string): User | undefined {
  const norm = username.trim().toLowerCase();
  return getUsers().find((u) => u.username.toLowerCase() === norm);
}

export async function createUser(data: {
  username: string;
  password: string;
  role: Role;
  servers?: string[] | '*';
}): Promise<SafeUser> {
  const existing = getUserByUsername(data.username);
  if (existing) {
    throw problem('USERNAME_TAKEN', { username: data.username });
  }

  const passwordHash = await hashPassword(data.password);
  const newUser: User = {
    id: uuidv4(),
    username: data.username.trim(),
    passwordHash,
    role: data.role,
    servers: data.servers ?? '*',
    createdAt: new Date().toISOString()
  };

  const users = [...getUsers(), newUser];
  saveUsers(users);
  return toSafeUser(newUser);
}

export async function updateUser(
  id: string,
  updates: {
    role?: Role;
    servers?: string[] | '*';
    disabled?: boolean;
    password?: string;
    totpSecretEnc?: string | null;
    totpEnabled?: boolean;
    totpRecoveryHashes?: string[];
  }
): Promise<SafeUser> {
  const users = getUsers();
  const idx = users.findIndex((u) => u.id === id);
  if (idx === -1) throw problem('USER_NOT_FOUND');

  const user = { ...users[idx] };
  if (updates.role !== undefined) user.role = updates.role;
  if (updates.servers !== undefined) user.servers = updates.servers;
  if (updates.disabled !== undefined) user.disabled = updates.disabled;
  if (updates.totpSecretEnc !== undefined) {
    user.totpSecretEnc = updates.totpSecretEnc === null ? undefined : updates.totpSecretEnc;
  }
  if (updates.totpEnabled !== undefined) user.totpEnabled = updates.totpEnabled;
  if (updates.totpRecoveryHashes !== undefined) user.totpRecoveryHashes = updates.totpRecoveryHashes;
  if (updates.password) {
    user.passwordHash = await hashPassword(updates.password);
    // Invalidate existing sessions for this user on password change
    deleteSessionsByUserId(id);
  }

  users[idx] = user;
  saveUsers(users);
  return toSafeUser(user);
}

export function deleteUser(id: string): boolean {
  const users = getUsers();
  const target = users.find((u) => u.id === id);
  if (!target) return false;
  if (target.username.toLowerCase() === 'admin') {
    throw problem('USER_IS_MAIN_ADMIN');
  }

  saveUsers(users.filter((u) => u.id !== id));
  deleteSessionsByUserId(id);
  return true;
}

export function recordUserLogin(userId: string) {
  const users = getUsers();
  const idx = users.findIndex((u) => u.id === userId);
  if (idx !== -1) {
    users[idx].lastLoginAt = new Date().toISOString();
    saveUsers(users);
  }
}

// ---------------- Sessions ----------------

export function getAllSessions(): Session[] {
  memorySessions = loadSessions(); // shared with other processes, see getUsers()
  const now = Date.now();
  return memorySessions.filter((s) => s.expiresAt > now);
}

export function getUserSessions(userId: string): Session[] {
  return getAllSessions().filter((s) => s.userId === userId);
}

export function getSessionByToken(token: string): Session | undefined {
  if (!token) return undefined;
  const hash = hashToken(token);
  const session = getAllSessions().find((s) => s.tokenHash === hash);
  if (!session) return undefined;
  if (session.expiresAt <= Date.now()) {
    deleteSession(session.id);
    return undefined;
  }
  return session;
}

export function createSession(data: {
  userId: string;
  username: string;
  role: Role;
  ip: string;
  userAgent: string;
  ttlDays?: number;
}): { token: string; session: Session } {
  const token = generateToken();
  const tokenHash = hashToken(token);
  const now = Date.now();
  const ttlMs = (data.ttlDays ?? 7) * 24 * 60 * 60 * 1000;

  const session: Session = {
    id: uuidv4().slice(0, 8), // short 8-char session id for clean logging
    tokenHash,
    userId: data.userId,
    username: data.username,
    role: data.role,
    expiresAt: now + ttlMs,
    ip: data.ip,
    userAgent: data.userAgent || 'unknown',
    createdAt: new Date(now).toISOString(),
    lastUsedAt: new Date(now).toISOString()
  };

  const sessions = [...getAllSessions(), session];
  saveSessions(sessions);
  return { token, session };
}

export function touchSession(sessionId: string, ttlDays = 7) {
  const sessions = getAllSessions();
  const idx = sessions.findIndex((s) => s.id === sessionId);
  if (idx !== -1) {
    const now = Date.now();
    sessions[idx].lastUsedAt = new Date(now).toISOString();
    sessions[idx].expiresAt = now + ttlDays * 24 * 60 * 60 * 1000;
    saveSessions(sessions);
  }
}

export function deleteSession(sessionId: string): boolean {
  const sessions = getAllSessions();
  const next = sessions.filter((s) => s.id !== sessionId);
  if (next.length !== sessions.length) {
    saveSessions(next);
    return true;
  }
  return false;
}

export function deleteSessionsByUserId(userId: string): number {
  const sessions = getAllSessions();
  const next = sessions.filter((s) => s.userId !== userId);
  const removed = sessions.length - next.length;
  if (removed > 0) {
    saveSessions(next);
  }
  return removed;
}

