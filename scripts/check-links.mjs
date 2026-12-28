// Finds dead local links in every Markdown file: missing pages, files, images and #headings.
// It also checks the menus of the docs site. Web addresses are not opened.
// Run from anywhere: node scripts/check-links.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const docs = path.join(root, 'docs');
const config = path.join(docs, '.vitepress', 'config.ts');
const inDocs = (file) => file.startsWith(docs + path.sep);
const isFile = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile();

// GitHub and VitePress make different ids from the same heading ("Node.js version").
const githubId = (text) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '').replace(/ /g, '-');
const vitepressId = (text) => text.normalize('NFKD').replace(/[\u0300-\u036F]/g, '')
  .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, '-').replace(/^-+|-+$/g, '')
  .replace(/^(\d)/, '_$1').toLowerCase();

/** Blanks out code, so examples in it are not read as links. Line numbers stay the same. */
const withoutCode = (text) => text
  .replace(/^( *)(```+|~~~+)[^\n]*\n[\s\S]*?^ *\2[^\n]*$/gm, (block) => block.replace(/[^\n]/g, ''))
  .replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, (code) => ' '.repeat(code.length));

const idCache = new Map();
function headingIds(file) {
  if (!idCache.has(file)) {
    const ids = new Set();
    const seen = new Map();
    const text = fs.readFileSync(file, 'utf8').replace(/\r/g, '')
      .replace(/^( *)(```+|~~~+)[^\n]*\n[\s\S]*?^ *\2[^\n]*$/gm, '');
    for (const [, heading] of text.matchAll(/^#{1,6} +(.+?) *#*$/gm)) {
      const own = heading.match(/\{#([\w-]+)\}$/);
      const plain = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/[`*]/g, '').trim();
      const id = own ? own[1] : (inDocs(file) ? vitepressId : githubId)(plain);
      const n = seen.get(id) ?? 0;
      seen.set(id, n + 1);
      ids.add(n ? `${id}-${n}` : id);
    }
    for (const [, id] of text.matchAll(/\bid="([^"]+)"/g)) ids.add(id);
    idCache.set(file, ids);
  }
  return idCache.get(file);
}

/** The file a link opens, or null when there is none. */
function target(from, link) {
  if (!link) return from;
  const site = inDocs(from);
  if (link.startsWith('/') && !site) return null; // GitHub reads this as an address on github.com
  const base = link.startsWith('/') ? path.join(docs, link) : path.resolve(path.dirname(from), link);
  const options = [base];
  if (site) options.push(`${base}.md`, path.join(base, 'index.md'), base.replace(/\.html$/, '.md'));
  if (site && link.startsWith('/')) options.push(path.join(docs, 'public', link));
  return options.find(isFile) ?? (!site && fs.existsSync(base) ? base : null);
}

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '*.md'], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(Boolean).map((f) => path.join(root, f)).filter(isFile);

const dead = [];
let checked = 0;
function check(file, text, pattern) {
  for (const match of text.matchAll(pattern)) {
    const link = match.slice(1).find((x) => x !== undefined).trim();
    if (/^(https?:|mailto:|tel:|data:|\/\/)/i.test(link)) continue;
    checked++;
    const [, page, id] = link.match(/^([^#?]*)(?:\?[^#]*)?(?:#(.*))?$/);
    const found = target(file, decodeURI(page));
    const problem = !found ? 'not found' : id && found.endsWith('.md') && !headingIds(found).has(decodeURI(id)) ? `no heading #${id}` : '';
    if (problem) dead.push(`${path.relative(root, file).replaceAll('\\', '/')}:${text.slice(0, match.index).split('\n').length}  ${link}  (${problem})`);
  }
}

for (const file of files) {
  const text = withoutCode(fs.readFileSync(file, 'utf8').replace(/\r/g, ''));
  check(file, text, /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|\b(?:href|src|srcset)="([^"]+)"|^\[[^\]]+\]:\s+(\S+)|^\s+(?:- )?(?:link|src): +(\S+)$/gm);
}
check(config, fs.readFileSync(config, 'utf8').replace(/\r/g, ''), /\blink: '([^']+)'/g);

if (dead.length) {
  console.log(`${dead.length} dead link(s):\n${dead.join('\n')}`);
  process.exit(1);
}
console.log(`${checked} local links in ${files.length} files ok`);
