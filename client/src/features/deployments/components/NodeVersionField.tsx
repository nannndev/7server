import { useId } from 'react';
import { Input } from '@/shared/ui/input';
import { useT } from '@/shared/i18n';
import { fitsRange, isNodeVersion, isOutdated, NODE_CHOICES } from '../lib/nodeVersion';

const hint = 'mt-1 text-[11px] text-[var(--muted-foreground)]';

export function NodeVersionField({ value, onChange, serverVersion, range, disabled, className }: {
  value: string;
  onChange: (value: string) => void;
  /** The version installed on the server, when known. */
  serverVersion?: string | null;
  /** engines.node of the repository, when known. */
  range?: string;
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  const id = useId();
  const version = value.trim();
  const invalid = version !== '' && !isNodeVersion(version);
  const used = version || serverVersion || '';
  const outside = !invalid && used && range && !fitsRange(used, range);
  return (
    <div>
      <label htmlFor={id} className="block mb-1 text-[11px] text-[var(--muted-foreground)]">{t('nodeVersion.label')}</label>
      <Input
        id={id}
        type="text"
        list={`${id}-choices`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder={serverVersion ? t('nodeVersion.server', { version: serverVersion }) : t('nodeVersion.serverUnknown')}
        aria-invalid={invalid}
        aria-describedby={`${id}-hint`}
        autoComplete="off"
        spellCheck={false}
        className={className}
      />
      <datalist id={`${id}-choices`}>
        {NODE_CHOICES.map((major) => <option key={major} value={major} />)}
      </datalist>
      <p id={`${id}-hint`} className={hint}>
        {invalid ? <span className="text-red-500">{t('nodeVersion.invalid')}</span>
          : outside ? <span className="text-amber-500">{t('nodeVersion.outside', { version: used, range: range! })}</span>
          : version && isOutdated(version) ? <span className="text-amber-500">{t('nodeVersion.outdated', { version })}</span>
          : t('nodeVersion.hint')}
      </p>
    </div>
  );
}
