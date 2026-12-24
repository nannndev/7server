import { useId } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { useT, type MessageKey } from '@/shared/i18n';
import DnsPreFlightBadge from '@/features/tunnels/components/DnsPreFlightBadge';
import { wwwPartner, type WebSettings } from '../lib/domains';
import type { DomainAlias } from '../types';

const hint = 'text-[11px] text-[var(--muted-foreground)]';

/** The other domains of an app, next to its main domain. Used by the wizard and by App Settings. */
export function AliasFields({ domain, value, onChange, serverIp }: {
  domain: string;
  value: DomainAlias[];
  onChange: (aliases: DomainAlias[]) => void;
  /** Checks the DNS records against this address. Left out for a tunnel, which has its own records. */
  serverIp?: string;
}) {
  const t = useT();
  const partner = wwwPartner(domain, value);
  const add = (alias: DomainAlias) => onChange([...value, alias]);

  return (
    <div className="space-y-2">
      <p className={hint}>{t('domains.others')}</p>
      {value.map((a, i) => {
        const set = (next: DomainAlias) => onChange(value.map((x, n) => (n === i ? next : x)));
        return (
          <div key={i}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Input
                type="text"
                value={a.domain}
                onChange={(e) => set({ ...a, domain: e.target.value.toLowerCase().trim() })}
                placeholder="www.example.com"
                aria-label={t('domains.other')}
                autoComplete="off"
                spellCheck={false}
                className="h-8 text-xs font-mono sensitive basis-full sm:basis-0 sm:flex-1 min-w-40"
              />
              <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                <input type="checkbox" checked={a.redirect === true} onChange={(e) => set({ domain: a.domain, ...(e.target.checked ? { redirect: true } : {}) })} />
                {t('domains.redirect')}
              </label>
              <Button type="button" variant="ghost" size="icon" onClick={() => onChange(value.filter((_, n) => n !== i))} className="h-8 w-8 shrink-0" title={t('common.delete')} aria-label={`${t('common.delete')} ${a.domain}`}>
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
            {serverIp && <DnsPreFlightBadge domain={a.domain} serverIp={serverIp} />}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {partner && (
          <Button type="button" variant="outline" size="sm" onClick={() => add({ domain: partner, redirect: true })} className="gap-1.5 h-7">
            <Plus className="w-3.5 h-3.5" /> <span className="sensitive">{partner}</span>
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={() => add({ domain: '' })} className="gap-1.5 h-7">
          <Plus className="w-3.5 h-3.5" /> {t('domains.add')}
        </Button>
      </div>
      {value.length > 0 && <p className={hint}>{t('domains.redirectHint')}</p>}
    </div>
  );
}

/** What Nginx allows and does for this app. */
export function NginxFields({ value, onChange, proxied }: {
  value: WebSettings;
  onChange: (patch: Partial<WebSettings>) => void;
  /** Nginx passes requests on to a process, instead of serving files itself. */
  proxied: boolean;
}) {
  const t = useT();
  const id = useId();
  const number = (key: 'maxUploadMb' | 'requestTimeout', label: MessageKey, help: MessageKey, max: number, placeholder: string) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={`block mb-1 ${hint}`}>{t(label)}</label>
      <Input id={`${id}-${key}`} type="number" min={1} max={max} value={value[key]} onChange={(e) => onChange({ [key]: e.target.value })} placeholder={placeholder} />
      <p className={`mt-1 ${hint}`}>{t(help)}</p>
    </div>
  );
  const check = (key: 'streaming' | 'assetCaching', label: MessageKey, help: MessageKey) => (
    <label className="sm:col-span-2 flex items-start gap-2 text-xs cursor-pointer">
      <input type="checkbox" checked={value[key]} onChange={(e) => onChange({ [key]: e.target.checked })} className="mt-0.5" />
      <span>
        {t(label)}
        <span className={`block ${hint}`}>{t(help)}</span>
      </span>
    </label>
  );

  return (
    <>
      {number('maxUploadMb', 'domains.maxUpload', 'domains.maxUploadHint', 10240, '1')}
      {proxied && number('requestTimeout', 'domains.timeout', 'domains.timeoutHint', 86400, '60')}
      {proxied && check('streaming', 'domains.streaming', 'domains.streamingHint')}
      {check('assetCaching', 'domains.assetCaching', 'domains.assetCachingHint')}
    </>
  );
}
