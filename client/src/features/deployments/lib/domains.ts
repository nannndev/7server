import type { DomainAlias } from '../types';

/** The other domains of an app and its Nginx options, as shown in a form. */
export interface WebSettings {
  aliases: DomainAlias[];
  maxUploadMb: string;
  requestTimeout: string;
  streaming: boolean;
  assetCaching: boolean;
}

/** For a new app. Apps from before this option keep their files uncached until someone turns it on. */
export const NEW_WEB: WebSettings = { aliases: [], maxUploadMb: '', requestTimeout: '', streaming: false, assetCaching: true };

export const toWeb = (s: { aliases?: DomainAlias[]; maxUploadMb?: number; requestTimeout?: number; streaming?: boolean; assetCaching?: boolean }): WebSettings => ({
  aliases: s.aliases || [],
  maxUploadMb: s.maxUploadMb ? String(s.maxUploadMb) : '',
  requestTimeout: s.requestTimeout ? String(s.requestTimeout) : '',
  streaming: s.streaming === true,
  assetCaching: s.assetCaching === true
});

export const cleanDomain = (value: string) => value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

/** Without the rows that were added but never filled in. */
export const filledAliases = (rows: DomainAlias[]): DomainAlias[] =>
  rows.map((a) => ({ domain: cleanDomain(a.domain), ...(a.redirect ? { redirect: true as const } : {}) })).filter((a) => a.domain);

/** The part of a deploy request for these settings. */
export function webSpec(w: WebSettings, domain: string) {
  const aliases = domain.trim() ? filledAliases(w.aliases) : [];
  return {
    ...(aliases.length ? { aliases } : {}),
    ...(Number(w.maxUploadMb) ? { maxUploadMb: Number(w.maxUploadMb) } : {}),
    ...(Number(w.requestTimeout) ? { requestTimeout: Number(w.requestTimeout) } : {}),
    ...(w.streaming ? { streaming: true } : {}),
    ...(w.assetCaching ? { assetCaching: true } : {})
  };
}

const SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'go', 'gov', 'my', 'net', 'or', 'org', 'sch', 'web']);

/** www.example.com for example.com and the other way round; null for a subdomain or when it is already there. */
export function wwwPartner(domain: string, aliases: DomainAlias[]): string | null {
  const main = cleanDomain(domain);
  const bare = main.replace(/^www\./, '');
  const labels = bare.split('.');
  // example.co.id has three parts, but is not a subdomain.
  const apex = labels.length === 2 || (labels.length === 3 && labels[2].length === 2 && SECOND_LEVEL.has(labels[1]));
  if (!apex || labels.some((l) => !l)) return null;
  const partner = main === bare ? `www.${bare}` : bare;
  return aliases.some((a) => cleanDomain(a.domain) === partner) ? null : partner;
}
