// Run: npx tsx src/modules/deployments/dotenv.test.ts
// The same .env must mean the same to the server, to the form in the browser, and to the shell functions on the VPS.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatDotenvValue, parseDotenv, readEnvFunctions } from './dotenv.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-dotenv-'));
const shell = process.platform !== 'win32';
const inShell = (text: string): Record<string, string> => {
  fs.writeFileSync(path.join(tmp, 'env'), text);
  fs.writeFileSync(path.join(tmp, 'read.sh'), `set -eo pipefail\n${readEnvFunctions}\n_7s_read_env env || exit 1\nfor k in "\${_7S_KEYS[@]}"; do printf '%s\\0%s\\0' "$k" "\${_7S_ENV[$k]}"; done\n`);
  const parts = execFileSync('bash', ['read.sh'], { cwd: tmp, encoding: 'utf8', stdio: 'pipe' }).split('\0').slice(0, -1);
  return Object.fromEntries(parts.flatMap((k, i) => (i % 2 ? [] : [[k, parts[i + 1]]])));
};
const parsed = (text: string) => Object.fromEntries(parseDotenv(text).map((e) => [e.key, e.value]));

try {
  const pem = `-----BEGIN PRIVATE KEY-----\n${Array.from({ length: 50 }, (_, i) => 'abcdEFGH+/01'.repeat(5) + i).join('\n')}\n-----END PRIVATE KEY-----\n`;
  const values = [
    'postgres://u:p@h/db?a=1&b=2', 'pa$word1', 'a;b', 'x(y)', pem, 'hello world', '', ' padded ', '#fff', 'a#b', 'a #b', "it's", 'say "hi"',
    `both ' and "`, '`id`', '$(id)', '${HOME}', '$', 'C:\\new\\table', 'ends with \\', "it's \\", '\\', '{"a":"b\\n","c":[1]}', '"a","b"', 'a\tb', '*', '~', '!x', 'é ✓ 日本', '%d%s', '-n',
    'line\n#not a comment\nB=1\n', JSON.stringify({ private_key: pem, x: "it's $5" })
  ];
  const file = values.map((v, i) => `V${i}=${formatDotenvValue(v)}`).join('\n') + '\n';
  if (shell) {
    const got = inShell(file);
    values.forEach((v, i) => assert.equal(got[`V${i}`], v, `shell: ${JSON.stringify(v)}`));
    assert.equal(Object.keys(got).length, values.length);
  }
  const back = parsed(file);
  values.forEach((v, i) => assert.equal(back[`V${i}`], v, `parse: ${JSON.stringify(v)}`));

  // Quotes typed around a value are not part of it; quotes that are part of it survive the .env editor.
  assert.equal(formatDotenvValue('"C:\\\\x y"'), formatDotenvValue('C:\\x y'));
  const kept = parsed(`A='"x"'`).A;
  assert.equal(parsed(`A=${formatDotenvValue(kept)}`).A, kept);
  if (shell) assert.equal(inShell(`A=${formatDotenvValue(kept)}`).A, '"x"');

  // Written by hand.
  const hand = [
    '\t export A = 1 # note', 'B=a#b', 'C= # only a note', "D='raw \\n $A'", 'E="x\\ty\\q"', 'F=`tick "q"`', '# G=1', 'not a variable', 'H=pa$word', 'I="a', 'b" # after', 'A=2', 'J=x # y # z', 'K="\\\\n"', 'L=last'
  ].join('\r\n');
  const expected = { A: '2', B: 'a#b', C: '', D: 'raw \\n $A', E: 'x\ty\\q', F: 'tick "q"', H: 'pa$word', I: 'a\nb', J: 'x', K: '\\n', L: 'last' };
  assert.deepEqual(parsed(hand), expected);
  if (shell) assert.deepEqual(inShell(hand), expected);

  // References to other variables of the app keep working, everything else with a $ is literal.
  const keys = new Set(['APP']);
  const refs = `APP='my app'\nN=${formatDotenvValue('${APP} $APP ${NOPE} "x"', keys)}\nU=\${APP}/\${LATER}\nLATER=1\n`;
  if (shell) assert.deepEqual(inShell(refs), { APP: 'my app', N: 'my app $APP ${NOPE} "x"', U: 'my app/${LATER}', LATER: '1' });

  assert.throws(() => parseDotenv('A=1\nB="open\nC=2'), /line 2: the quote of B/);
  if (shell) assert.throws(() => inShell('A=1\nB="open\nC=2'), (e: any) => /line 2: the quote of B/.test(e.stdout));

  // The browser has its own copy of the parser.
  const body = (f: string) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').split('export function parseDotenv')[1].split('\n}\n')[0];
  const clientFile = path.resolve('../client/src/features/deployments/lib/dotenv.ts');
  if (fs.existsSync(clientFile)) {
    const norm = (s: string) => s.replace('throw badRequest(', 'throw new Error(').replace(/vars\.set\(.*\n/, '');
    assert.equal(norm(body(clientFile)), norm(body(path.resolve('src/modules/deployments/dotenv.ts'))), 'the browser copy differs');
  }
  console.log('dotenv ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
