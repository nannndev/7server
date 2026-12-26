import { API_BASE, apiFetch, jsonPost, setToken, unwrap, serverError } from '@/shared/api/client';
import type { AuthUser, ManagedUser, Role, UserSession } from './types';

export interface LoginResult {
  token: string;
  user: AuthUser;
  permissions: string[];
  session: { id: string; expiresAt: string };
}

export type LoginResponse =
  | {
      requiresMfa: true;
      mfaTicket: string;
      user: { id: string; username: string };
    }
  | LoginResult;

export async function login(password: string, username = 'admin'): Promise<LoginResponse> {
  const res = await fetch(`${API_BASE}/login`, {
    ...jsonPost({ username, password }),
    credentials: 'same-origin'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverError(data, res.status)), { status: res.status, code: data.code });
  if (data.requiresMfa) {
    return data;
  }
  if (data.token) {
    setToken(data.token);
  }
  return data;
}

export async function verifyMfaLogin(mfaTicket: string, code: string): Promise<LoginResult> {
  const res = await fetch(`${API_BASE}/login/totp`, {
    ...jsonPost({ mfaTicket, code }),
    credentials: 'same-origin'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverError(data, res.status)), { status: res.status, code: data.code });
  if (data.token) {
    setToken(data.token);
  }
  return data;
}

export async function setup2fa(): Promise<{ secret: string; otpauthUri: string }> {
  const res = await apiFetch(`${API_BASE}/auth/2fa/setup`, jsonPost({}));
  return unwrap<{ secret: string; otpauthUri: string }>(res);
}

export async function confirm2fa(code: string): Promise<{ recoveryCodes: string[] }> {
  const res = await apiFetch(`${API_BASE}/auth/2fa/confirm`, jsonPost({ code }));
  return unwrap<{ recoveryCodes: string[] }>(res);
}

export async function disable2fa(password: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/auth/2fa/disable`, jsonPost({ password }));
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, res.status));
}

export async function fetchMe(): Promise<{ user: AuthUser; sessionId: string }> {
  const res = await apiFetch(`${API_BASE}/auth/me`);
  return unwrap<{ user: AuthUser; sessionId: string }>(res);
}

export async function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/auth/change-password`, jsonPost({ oldPassword, newPassword }));
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, res.status));
}

export async function logoutApi(): Promise<void> {
  try {
    await apiFetch(`${API_BASE}/auth/logout`, jsonPost({}));
  } finally {
    setToken('');
  }
}

// ---------------- Sessions Management ----------------
export async function fetchSessions(): Promise<UserSession[]> {
  const res = await apiFetch(`${API_BASE}/sessions`);
  return unwrap<UserSession[]>(res);
}

export async function revokeSession(sessionId: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/sessions/${sessionId}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, res.status));
}

// ---------------- User Management (Admin Only) ----------------
export async function fetchUsers(): Promise<ManagedUser[]> {
  const res = await apiFetch(`${API_BASE}/users`);
  return unwrap<ManagedUser[]>(res);
}

export async function createUser(data: {
  username: string;
  password?: string;
  role: Role;
  servers?: string[] | '*';
}): Promise<ManagedUser> {
  const res = await apiFetch(`${API_BASE}/users`, jsonPost(data));
  return unwrap<ManagedUser>(res);
}

export async function updateUser(
  id: string,
  data: {
    role?: Role;
    servers?: string[] | '*';
    disabled?: boolean;
    password?: string;
  }
): Promise<ManagedUser> {
  const res = await apiFetch(`${API_BASE}/users/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return unwrap<ManagedUser>(res);
}

export async function deleteUser(id: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/users/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, res.status));
}

export async function resetUserPassword(id: string, newPassword: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/users/${id}/reset-password`, jsonPost({ newPassword }));
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, res.status));
}
