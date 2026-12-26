import { minVersion, satisfies, validRange } from 'semver';
import { isContainer } from './settings';

/** What the repository says about its Node.js version. */
export interface NodeRequest {
  /** .nvmrc or .node-version */
  file?: string;
  /** engines.node of package.json */
  range?: string;
}

const clean = (v: string) => v.trim().replace(/^v/i, '');

/** Long-term support releases, newest first, with the names .nvmrc can use for them. */
const LTS: Array<[string, string]> = [['26', 'lithium'], ['24', 'krypton'], ['22', 'jod'], ['20', 'iron'], ['18', 'hydrogen'], ['16', 'gallium'], ['14', 'fermium']];
/** When the releases that still get security fixes stop getting them. Majors that are not in here and older have stopped. */
const ENDS: Record<string, string> = { 26: '2029-04-30', 24: '2028-04-30', 22: '2027-04-30' };
export const isOutdated = (version: string, now = new Date()) => {
  const major = parseInt(clean(version), 10);
  return major in ENDS ? now > new Date(ENDS[major]) : major < Number(LTS[0][0]);
};
/** Offered in the forms. Older ones can still be typed. */
export const NODE_CHOICES = LTS.map(([major]) => major).filter((major) => !isOutdated(major));

export const isNodeVersion = (v: string) => /^\d{1,2}(\.\d{1,3}){0,2}$/.test(clean(v)) && parseInt(clean(v), 10) >= 4;

/** "22" installs the newest 22.x, so that is what has to be in the range. */
const newestOf = (v: string) => [...clean(v).split('.'), '999', '999'].slice(0, 3).join('.');
export const fitsRange = (version: string, range: string) => !validRange(range) || satisfies(newestOf(version), range);

function fromFile(text: string): string {
  const name = text.split('\n').map((l) => l.replace(/#.*/, '').trim()).find(Boolean)?.toLowerCase() ?? '';
  if (isNodeVersion(name)) return clean(name);
  if (['lts/*', 'lts', 'node', 'stable', 'current', 'latest'].includes(name)) return LTS[0][0];
  return LTS.find(([, codename]) => name === `lts/${codename}`)?.[0] ?? '';
}

/** The version to fill in: what .nvmrc names, else one that fits package.json. Empty when the repository does not say. */
export function suggestNodeVersion(asked: NodeRequest | undefined, serverVersion?: string | null): string {
  const named = asked?.file ? fromFile(asked.file) : '';
  if (named) return named;
  const range = asked?.range?.trim();
  if (!range || !validRange(range) || validRange(range) === '*') return '';
  const major = serverVersion ? clean(serverVersion).split('.')[0] : '';
  const fits = [...(major ? [major] : []), ...LTS.map(([m]) => m)].find((m) => fitsRange(m, range));
  if (fits) return fits;
  const lowest = minVersion(range);
  if (!lowest || lowest.major < 4) return '';
  return fitsRange(String(lowest.major), range) ? String(lowest.major) : lowest.version;
}

/** Whether a Node.js version means anything for the app. Containers bring their own. */
export const usesNode = (engine: string | undefined, commands: string[]) =>
  !!engine && !isContainer(engine) && (engine === 'native_node' || /\b(node|npm|npx|pnpm|pnpx|yarn)\b/.test(commands.join('\n')));
