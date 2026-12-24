// First run: no account exists yet, so the first visitor creates the admin. From another machine the
// server also asks for the one-time setup code it printed in its log.
import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { setToken } from '@/shared/api/client';
import { useI18n } from '@/shared/i18n';
import AuthField, { AuthError } from './AuthField';
import type { RackUnit } from './AuthRack';

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/; // same rule as modules/users/setup.ts
const MIN_PASSWORD = 8;

interface Props {
  needsCode: boolean;
  onDone: () => void;
  onType: () => void;
  onState: (state: 'idle' | 'busy' | 'error') => void;
  onUnits: (units: RackUnit[]) => void;
}

export default function SetupForm({ needsCode, onDone, onType, onState, onUnits }: Props) {
  const { t } = useI18n();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const ok = {
    code: !needsCode || code.length === 6,
    username: USERNAME.test(username),
    password: password.length >= MIN_PASSWORD,
    confirm: password.length >= MIN_PASSWORD && confirm === password
  };

  useEffect(() => {
    onUnits([
      ...(needsCode ? [{ label: t('setup.code'), on: ok.code }] : []),
      { label: t('auth.username'), on: ok.username },
      { label: t('auth.password'), on: ok.password },
      { label: t('setup.confirm'), on: ok.confirm }
    ]);
  }, [needsCode, ok.code, ok.username, ok.password, ok.confirm, onUnits, t]);

  const errorOf = (field: string) => (error?.field === field ? error.text : undefined);
  const fail = (field: string | undefined, text: string, refused = false) => {
    setError({ field, text });
    onState(refused ? 'error' : 'idle');
    if (field) document.getElementById(field)?.focus();
  };
  const edit = (set: (v: string) => void) => (v: string) => { set(v); setError(null); onState('idle'); onType(); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!ok.code) return fail('setup-code', t('setup.codeLength'));
    if (!ok.username) return fail('username', t('setup.usernameRule'));
    if (!ok.password) return fail('new-password', t('setup.minChars'));
    if (!ok.confirm) return fail('confirm-password', t('setup.mismatch'));
    setBusy(true);
    setError(null);
    onState('busy');
    try {
      const res = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, code }) });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) return fail('setup-code', t('setup.codeWrong'), true);
      if (res.status === 409) return fail(undefined, t('setup.taken'), true);
      if (!res.ok) return fail(undefined, data.error || t('setup.failed'), true);
      setToken(data.token);
      onDone();
    } catch {
      fail(undefined, t('auth.offline'), true);
    } finally {
      setBusy(false);
    }
  };

  const rule = (met: boolean, text: string) => (
    <span className={`flex items-center gap-1.5 ${met ? 'text-[var(--ok)]' : ''}`}>
      {met && <Check className="h-3.5 w-3.5" />}{text}
    </span>
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {needsCode && (
        <AuthField
          id="setup-code" label={t('setup.code')} hint={t('setup.codeHint')} error={errorOf('setup-code')}
          value={code} onChange={(e) => edit(setCode)(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric" autoComplete="one-time-code" autoFocus className="font-mono tracking-[0.35em]"
        />
      )}
      <AuthField
        id="username" label={t('auth.username')} error={errorOf('username')}
        hint={username && !ok.username ? t('setup.usernameRule') : undefined}
        value={username} onChange={(e) => edit(setUsername)(e.target.value.toLowerCase())}
        autoComplete="username" autoCapitalize="none" spellCheck={false}
      />
      <AuthField
        id="new-password" label={t('auth.password')} type="password" error={errorOf('new-password')}
        hint={rule(ok.password, t('setup.passwordRule'))}
        value={password} onChange={(e) => edit(setPassword)(e.target.value)} autoComplete="new-password" autoFocus={!needsCode}
      />
      <AuthField
        id="confirm-password" label={t('setup.confirm')} type="password" error={errorOf('confirm-password')}
        hint={ok.confirm ? rule(true, t('setup.match')) : confirm.length >= password.length && confirm ? t('setup.mismatch') : undefined}
        value={confirm} onChange={(e) => edit(setConfirm)(e.target.value)} autoComplete="new-password"
      />
      {error && !error.field && <AuthError>{error.text}</AuthError>}
      <button type="submit" disabled={busy} className="btn-silver flex h-11 w-full items-center justify-center gap-2 rounded-lg text-[15px] font-semibold transition active:scale-[0.99] disabled:opacity-60">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {busy ? t('setup.creating') : t('setup.submit')}
      </button>
    </form>
  );
}
