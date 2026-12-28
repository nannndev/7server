// HTTP client shared by every feature: auth token, fetch wrapper, JSON helpers, authenticated downloads.
import { cacheClear } from '@/shared/lib/cache';
import { currentLang, serverText, translate } from '@/shared/i18n';

export const API_BASE = '/api';
const TOKEN_KEY = 'vps_hub_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
export const setToken = (t: string) => {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else {
    localStorage.removeItem(TOKEN_KEY);
    cacheClear(); // never show one session's server data to the next login
  }
};

// Every API call goes through here so the token is attached and a 401 logs the user out.
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...((init.headers as Record<string, string>) || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'same-origin', // Ensure session cookies are sent for same-origin calls
    headers
  });
  if (res.status === 401 && !url.endsWith('/login')) {
    setToken('');
    window.dispatchEvent(new Event('vps-hub-logout'));
  }
  return res;
}

export const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});

/** What to tell the user when a request failed. `fallback`: a text, or the HTTP status when the server gave no reason. */
export function serverError(data: any, fallback: string | number): string {
  if (typeof data?.error === 'string' && data.error) return serverText(data.error, data.code, data.vars);
  return typeof fallback === 'string' ? fallback : translate(currentLang(), 'common.httpError', { status: fallback });
}

export async function unwrap<T>(res: Response, fallback: string | number = res.status): Promise<T> {
  // A proxy that gives up answers with a page of its own, not with JSON.
  const data = res.ok ? await res.json() : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(serverError(data, fallback));
  return data.data;
}

// Downloads go through fetch (not a plain link) so the auth header is sent.
export async function downloadBlob(url: string, filename: string) {
  const res = await apiFetch(url);
  if (!res.ok) throw new Error(serverError(await res.json().catch(() => ({})), 'Download failed'));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
