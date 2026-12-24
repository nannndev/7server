// Reads cron expressions and works out when they are due next, in any time zone.

const NAMES = {
  month: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
  day: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
};
/** Minute, hour, day of month, month, day of week. */
const FIELDS: Array<[min: number, max: number, names?: string[]]> = [[0, 59], [0, 23], [1, 31], [1, 12, NAMES.month], [0, 7, NAMES.day]];
const ALIASES: Record<string, string> = {
  '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *'
};

interface Cron {
  /** The values that match, in order, per field. Sunday is 0. */
  fields: number[][];
  /** With both days restricted, one of them is enough. */
  eitherDay: boolean;
}

export function parseCron(expr: string): Cron | null {
  const parts = (ALIASES[expr.trim()] ?? expr).trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const fields = parts.map((part, i) => {
    const [min, max, names] = FIELDS[i];
    const num = (v: string) => {
      const byName = names ? names.indexOf(v.toLowerCase()) : -1;
      const n = byName >= 0 ? byName + (i === 3 ? 1 : 0) : /^\d{1,2}$/.test(v) ? Number(v) : NaN;
      return n >= min && n <= max ? n : NaN;
    };
    const values = new Set<number>();
    for (const item of part.split(',')) {
      const m = /^(?:\*|(\w+)(?:-(\w+))?)(?:\/(\d{1,2}))?$/.exec(item);
      if (!m || (m[3] !== undefined && !Number(m[3]))) return [];
      const from = m[1] ? num(m[1]) : min;
      const to = m[2] ? num(m[2]) : m[1] && !m[3] ? from : max;
      if (!(from <= to)) return [];
      for (let n = from; n <= to; n += Number(m[3] ?? 1)) values.add(i === 4 ? n % 7 : n);
    }
    return [...values].sort((a, b) => a - b);
  });
  return fields.every((f) => f.length) ? { fields, eitherDay: parts[2] !== '*' && parts[4] !== '*' } : null;
}

const formats = new Map<string, Intl.DateTimeFormat>();
function format(timeZone: string) {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formats.set(timeZone, f);
  }
  return f;
}

export function isTimeZone(zone: string): boolean {
  try { return !!format(zone); } catch { return false; }
}

/** The time zone 7Server itself runs in; UTC in most containers. */
export const systemTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** What the clock on the wall shows, as if it were UTC. */
function wallClock(at: number, zone: string): number {
  const p = Object.fromEntries(format(zone).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
const offset = (at: number, zone: string) => wallClock(at, zone) - Math.floor(at / 1000) * 1000;

const DAY = 86_400_000;

/**
 * The first time after `after` that the schedule is due, or null when it is not valid or never comes up (February 30).
 * When the clocks change, a time that is skipped is due an hour later, and one that comes twice is due the first time.
 */
export function nextRun(expr: string, after: Date, zone: string): Date | null {
  const cron = parseCron(expr);
  if (!cron) return null;
  const [minutes, hours, days, months, weekdays] = cron.fields;
  const start = Math.floor(wallClock(after.getTime(), zone) / DAY) * DAY;
  // Eight years: the longest time between two February 29ths.
  for (let day = start; day < start + 8 * 366 * DAY; day += DAY) {
    const d = new Date(day);
    const dom = days.includes(d.getUTCDate()), dow = weekdays.includes(d.getUTCDay());
    if (!months.includes(d.getUTCMonth() + 1) || !(cron.eitherDay ? dom || dow : dom && dow)) continue;
    const before = offset(day - DAY, zone), later = offset(day + 2 * DAY, zone);
    let first = Infinity;
    for (const h of hours) {
      for (const m of minutes) {
        const wall = day + (h * 60 + m) * 60_000;
        let at = wall - before;
        // Only around a clock change: the new offset, unless the old one still applied.
        if (before !== later && offset(at, zone) !== before && offset(wall - later, zone) === later) at = wall - later;
        if (at > after.getTime() && at < first) first = at;
      }
      if (first < Infinity && before === later) break;
    }
    if (first < Infinity) return new Date(first);
  }
  return null;
}
