/** How long one stage of a deploy took. */
export interface StageTime { id: string; ms: number }

/** Times the "@@STAGE <id>" lines of a deploy as its output comes in, in chunks that can end anywhere. */
export function stageClock(now: () => number = Date.now) {
  const seen: Array<{ id: string; at: number }> = [];
  let rest = '';
  return {
    read(chunk: string) {
      const lines = (rest + chunk).split('\n');
      // A marker is short, so of a long line without an end only the start matters.
      rest = lines.pop()!.slice(0, 100);
      for (const line of lines) {
        const id = /^@@STAGE ([\w-]+)\s*$/.exec(line)?.[1];
        if (id) seen.push({ id, at: now() });
      }
    },
    end(): StageTime[] {
      const end = now();
      return seen.map((s, i) => ({ id: s.id, ms: (seen[i + 1]?.at ?? end) - s.at }));
    }
  };
}

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
export const stripAnsi = (text: string) => text.replace(ANSI, '');

/** The log as it is kept: readable headings instead of the markers for the UI. */
export const readableLog = (text: string) =>
  stripAnsi(text).replace(/^@@STAGE (\S+)[ \t]*\r?$/gm, '=== $1 ===').replace(/^__7SERVER_.*(\r?\n|$)/gm, '');
