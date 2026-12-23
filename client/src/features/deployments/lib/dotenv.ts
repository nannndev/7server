// The variables of a pasted .env file. Keep in step with parseDotenv in server/src/modules/deployments/dotenv.ts.
const DOUBLE = /^"((?:\\[\s\S]|[^"\\])*)"/;
const SINGLE = /^'([^']*)'/;
const BACKTICK = /^`([^`]*)`/;
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', $: '$', '`': '`' };

const unescape = (v: string) => v.replace(/\\([\s\S])/g, (all, c) => ESCAPES[c] ?? all);
const isQuoted = (v: string) => [DOUBLE, SINGLE].some((re) => re.exec(v.trim())?.[0].length === v.trim().length);

/** Throws when a quote is not closed. */
export function parseDotenv(text: string): Array<{ key: string; value: string }> {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const vars = new Map<string, string>();
  const head = /^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=/gm;
  for (let m = head.exec(src); m; m = head.exec(src)) {
    const rest = src.slice(head.lastIndex);
    const line = rest.split('\n', 1)[0];
    const quoted = rest.slice(line.length - line.trimStart().length);
    let value = line.replace(/\s#.*$/, '').trim();
    let end = line.length;
    if (/^["'`]/.test(quoted)) {
      const q = DOUBLE.exec(quoted) || SINGLE.exec(quoted) || BACKTICK.exec(quoted);
      if (!q) throw new Error(`.env line ${src.slice(0, m.index).split('\n').length}: the quote of ${m[1]} is not closed`);
      value = quoted[0] === '"' ? unescape(q[1]) : q[1];
      end = rest.length - quoted.length + q[0].length;
    }
    // Still wrapped in quotes after parsing: they belong to the value, so they need a pair around them.
    vars.set(m[1], isQuoted(value) ? `"${value.replace(/["\\]/g, '\\$&')}"` : value);
    const next = src.indexOf('\n', head.lastIndex + end);
    if (next < 0) break;
    head.lastIndex = next + 1;
  }
  return [...vars].map(([key, value]) => ({ key, value }));
}
