import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Moon, Sun } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { useTheme } from '@/shared/hooks/useTheme';
import { useI18n, LANGS } from '@/shared/i18n';
import AuthField, { AuthError } from './AuthField';
import AuthRack, { type RackUnit } from './AuthRack';
import SetupForm from './SetupForm';

const LOGO = '/icons/icon-opt2-server-blade.png';

export default function LoginScreen({ onLoggedIn }: { onLoggedIn: () => void }) {
  const { t, lang, setLang } = useI18n();
  const { login, verifyMfa } = useAuth();
  const { theme, toggleTheme } = useTheme();

  // First run: "create admin" instead of sign-in. null until the server has answered.
  const [setup, setSetup] = useState<{ needsSetup: boolean; needsCode: boolean } | null>(null);
  useEffect(() => {
    fetch('/api/setup')
      .then((r) => r.json())
      .then(setSetup)
      .catch(() => setSetup({ needsSetup: false, needsCode: false }));
  }, []);

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Set after password succeeds on a 2FA account; the form then asks for the code
  const [mfaTicket, setMfaTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');

  const [rack, setRack] = useState<'idle' | 'busy' | 'error'>('idle');
  const [units, setUnits] = useState<RackUnit[]>([]);
  const [strokes, setStrokes] = useState(0);
  const onType = useCallback(() => setStrokes((n) => n + 1), []);
  const busy = rack === 'busy';

  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    set(e.target.value);
    setError(null);
    setRack('idle');
    onType();
  };

  const failure = (err: { status?: number; message: string }) => {
    if (err.status === 401) return t(mfaTicket ? 'auth.mfaWrong' : 'auth.wrong');
    if (err.status === 403) return t('auth.disabled');
    if (err.status === 429) return t('auth.tooMany', { seconds: err.message.match(/\d+/)?.[0] ?? '60' });
    return err.status ? err.message : t('auth.offline');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setRack('busy');
    setError(null);
    try {
      if (mfaTicket) {
        await verifyMfa(mfaTicket, code.trim());
      } else {
        const ticket = await login(password, username);
        if (ticket) {
          setMfaTicket(ticket);
          setRack('idle');
        }
      }
    } catch (err: any) {
      setError(failure(err));
      setRack('error');
      document.getElementById(mfaTicket ? 'mfa-code' : 'password')?.focus();
    }
  };

  const firstRun = !!setup?.needsSetup;
  const title = firstRun ? t('setup.title') : mfaTicket ? t('auth.mfaTitle') : t('auth.title');
  const subtitle = firstRun ? t('setup.subtitle') : mfaTicket ? t('auth.mfaHint') : t('auth.subtitle', { host: window.location.host });
  const resetUser = /^[a-z0-9][a-z0-9._-]*$/i.test(username) ? username : 'admin';

  return (
    <div className="grid min-h-dvh bg-[var(--background)] text-[var(--foreground)] lg:grid-cols-[minmax(0,1.1fr)_minmax(480px,1fr)]">
      <div className="sticky top-0 hidden h-dvh lg:block">
        <AuthRack state={rack} strokes={strokes} units={setup && !firstRun ? undefined : units} />
      </div>

      <div className="flex min-h-dvh flex-col px-5 sm:px-10">
        <header className="flex h-18 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight">
            <img src={LOGO} alt="" width={30} height={30} className="rounded-[22%]" />
            7Server
          </div>
          <div className="-mr-2 flex items-center gap-1 text-sm text-[var(--muted-foreground)]">
            {LANGS.map((l) => (
              <button
                key={l.code} type="button" onClick={() => setLang(l.code)} aria-pressed={lang === l.code} lang={l.code} title={l.label}
                className="h-9 rounded-md px-2 uppercase transition-colors hover:text-[var(--foreground)] aria-pressed:font-semibold aria-pressed:text-[var(--foreground)]"
              >
                <span className="sr-only">{l.label}</span><span aria-hidden>{l.code}</span>
              </button>
            ))}
            <button type="button" onClick={toggleTheme} aria-label={t(theme === 'dark' ? 'auth.lightTheme' : 'auth.darkTheme')} className="grid h-9 w-9 place-items-center rounded-md transition-colors hover:text-[var(--foreground)]">
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center py-10">
          {setup && (
            <>
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-balance">{title}</h1>
              <p className="mt-2 mb-8 text-[15px] leading-relaxed text-[var(--muted-foreground)] [overflow-wrap:anywhere]">{subtitle}</p>

              {firstRun ? (
                <SetupForm needsCode={setup.needsCode} onDone={onLoggedIn} onType={onType} onState={setRack} onUnits={setUnits} />
              ) : (
                <form onSubmit={submit} className="space-y-5">
                  {mfaTicket ? (
                    <AuthField
                      key="mfa" id="mfa-code" label={t('auth.mfaCode')} invalid={!!error} value={code} onChange={edit(setCode)}
                      autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} autoFocus required className="font-mono tracking-[0.2em]"
                    />
                  ) : (
                    <>
                      <AuthField
                        id="username" label={t('auth.username')} value={username} onChange={edit(setUsername)}
                        autoComplete="username" autoCapitalize="none" spellCheck={false} required
                      />
                      <AuthField
                        id="password" label={t('auth.password')} type="password" invalid={!!error} value={password} onChange={edit(setPassword)}
                        autoComplete="current-password" autoFocus required
                      />
                    </>
                  )}
                  {error && <AuthError>{error}</AuthError>}
                  <button type="submit" disabled={busy} className="btn-silver flex h-11 w-full items-center justify-center gap-2 rounded-lg text-[15px] font-semibold transition active:scale-[0.99] disabled:opacity-60">
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                    {busy ? t('auth.signingIn') : t('auth.signIn')}
                  </button>
                  {mfaTicket ? (
                    <button type="button" onClick={() => { setMfaTicket(null); setCode(''); setPassword(''); setError(null); setRack('idle'); }} className="text-sm text-[var(--muted-foreground)] underline-offset-4 hover:text-[var(--foreground)] hover:underline">
                      {t('auth.mfaBack')}
                    </button>
                  ) : (
                    <details className="text-sm text-[var(--muted-foreground)]">
                      <summary className="w-fit cursor-pointer list-none rounded underline-offset-4 hover:text-[var(--foreground)] hover:underline [&::-webkit-details-marker]:hidden">{t('auth.forgot')}</summary>
                      <div className="mt-3 space-y-2 leading-relaxed">
                        <p>{t('auth.forgotAdmin')}</p>
                        <p>{t('auth.forgotSelf')}</p>
                        <code className="block select-all overflow-x-auto whitespace-nowrap rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2.5 font-mono text-[13px] text-[var(--foreground)]">7server reset-password {resetUser}</code>
                        <p>{t('auth.forgotDocker')}</p>
                        <code className="block select-all overflow-x-auto whitespace-nowrap rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2.5 font-mono text-[13px] text-[var(--foreground)]">docker compose exec 7server node --import tsx src/resetPassword.ts {resetUser}</code>
                      </div>
                    </details>
                  )}
                </form>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
