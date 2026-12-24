import React, { useState } from 'react';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';
import { useI18n } from '@/shared/i18n';

interface Props extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string;
  label: string;
  /** Shown under the field. */
  hint?: React.ReactNode;
  invalid?: boolean;
  /** What is wrong with this field; replaces the hint. */
  error?: string;
}

export default function AuthField({ id, label, hint, error, invalid = !!error, type, className = '', onKeyDown, onKeyUp, ...input }: Props) {
  const { t } = useI18n();
  const secret = type === 'password';
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const checkCaps = (e: React.KeyboardEvent<HTMLInputElement>) => { if (secret) setCaps(e.getModifierState('CapsLock')); };
  const note = error ? <span role="alert" className="text-red-700 dark:text-red-300">{error}</span> : caps ? <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" />{t('auth.capsLock')}</span> : hint;

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <div className="relative">
        <input
          id={id}
          name={id}
          type={secret && shown ? 'text' : type}
          aria-invalid={invalid || undefined}
          aria-describedby={note ? `${id}-hint` : undefined}
          onKeyDown={(e) => { checkCaps(e); onKeyDown?.(e); }}
          onKeyUp={(e) => { checkCaps(e); onKeyUp?.(e); }}
          className={`h-11 w-full rounded-lg border bg-[var(--card)] px-3.5 text-base outline-none transition-colors placeholder:text-[var(--muted-foreground)]/60 focus:border-[var(--ring)] focus:ring-2 focus:ring-[var(--ring)]/25 sm:text-[15px] ${secret ? 'pr-12' : ''} ${invalid ? 'border-red-500/70' : 'border-[var(--line-strong)]'} ${className}`}
          {...input}
        />
        {secret && (
          <button
            type="button"
            onClick={() => setShown(!shown)}
            aria-label={shown ? t('auth.hidePassword') : t('auth.showPassword')}
            aria-pressed={shown}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
          >
            {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {note && <div id={`${id}-hint`} className="text-[13px] leading-relaxed text-[var(--muted-foreground)]">{note}</div>}
    </div>
  );
}

export function AuthError({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-3 text-sm leading-snug text-red-700 dark:text-red-300">
      <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}
