// Runs the generated Nginx and SSL steps against a temporary folder with fake nginx and certbot commands (Linux only).
// Run: npx tsx src/modules/deployments/nginx.test.ts      (REAL_NGINX=/usr/sbin/nginx also checks every config with it)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDeployScript, buildPointDomainScript, nginxSite, parseDeploySpec, wantsSsl } from './deploy.js';
import { CACHE_RULES } from './nginx.js';

// ---- Domains and options
{
  const parse = (over: object) => parseDeploySpec({ appName: 'shop', repo: 'acme/web', branch: 'main', port: 3000, domain: 'example.com', ...over });
  const www = { domain: 'www.example.com', redirect: true };
  assert.deepEqual(parse({ aliases: [{ domain: ' WWW.example.com ', redirect: true }, www, { domain: 'example.com' }, { domain: '' }, { domain: 'shop.example.com', redirect: 'x' }] }).aliases,
    [www, { domain: 'shop.example.com' }]);
  assert.ok(!('aliases' in parse({ aliases: [{ domain: 'example.com' }] })));
  for (const bad of [{ aliases: [{ domain: 'x.com; id' }] }, { domain: '', aliases: [www] }, { aliases: Array.from({ length: 21 }, (_, i) => ({ domain: `a${i}.example.com` })) },
    { maxUploadMb: 0.5 }, { maxUploadMb: 10241 }, { maxUploadMb: '5m' }, { requestTimeout: -1 }, { requestTimeout: 86401 }]) assert.throws(() => parse(bad), JSON.stringify(bad));
  const s = parse({ maxUploadMb: '50', requestTimeout: 300, streaming: true, assetCaching: true });
  assert.deepEqual([s.maxUploadMb, s.requestTimeout, s.streaming, s.assetCaching], [50, 300, true, true]);
}
// ---- Which files browsers may keep
{
  const keep = (uri: string, control = '', type = '') => (CACHE_RULES.find(([re]) => re.test(`${control}|${type}|${uri}`))?.[1] ?? 'off') === '1y';
  for (const uri of ['/assets/index-BxT3k9Qz.js', '/assets/logo-D4f_9aKx.svg', '/static/js/main.3f2a91bc.js', '/static/js/787.28cb0dcd.chunk.js', '/main-FKQ2RTYA.js',
    '/_next/static/chunks/app/page-1f.js', '/_nuxt/entry.js', '/docs/_astro/x.css', '/build/assets/app-3f2a91bc0d11.css', '/_app/immutable/entry/start.js']) assert.ok(keep(uri), uri);
  for (const uri of ['/', '/index.html', '/app.js', '/settings-darkmode.js', '/page-Settings.js', '/chapter-Chapter1.png', '/report-20240101.pdf', '/photo-20240101.jpg', '/jquery-3.7.1.min.js',
    '/trip-holiday2024.jpg', '/api/users', '/_nuxt/builds/latest.json', '/file-deadbeef.js', '/theme-DarkMode.js', '/x-BxT3k9Qz.json']) assert.ok(!keep(uri), uri);
  const js = '/assets/index-BxT3k9Qz.js';
  assert.ok(keep(js, 'public, max-age=0', 'text/javascript'), 'the default of Express');
  for (const control of ['no-store', 'private, max-age=60', 'public, max-age=31536000, immutable']) assert.ok(!keep(js, control), control);
  assert.ok(!keep(js, '', 'text/html; charset=utf-8'), 'the start page for a file that is gone');
}

if (process.platform !== 'linux') {
  console.log('nginx skipped (needs Linux)');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-nginx-'));
const at = (...p: string[]) => path.join(tmp, ...p);
const bin = (name: string, body: string) => fs.writeFileSync(at('bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
for (const d of ['bin', 'le/live', 'www/shop/dist', 'logs']) fs.mkdirSync(at(d), { recursive: true });
fs.writeFileSync(at('real.conf'), `pid ${at('pid')};\nerror_log ${at('logs/e')};\nevents {}\nhttp { access_log off; include ${at('test')}/*; }\n`);
bin('nginx', `[ "$1" = -t ] || { echo reload >> ${at('log')}; exit 0; }
grep -rqs BROKEN ${at('nginx')} --include='*.conf' --include='7server-*' --include='other' --exclude='*.bak' && { echo "nginx: [emerg] unknown directive BROKEN"; exit 1; }
[ -n "$REAL_NGINX" ] || exit 0
rm -rf ${at('test')}; mkdir ${at('test')}
for f in ${at('nginx/sites-enabled')}/*; do [ -e "$f" ] && sed -E 's/listen 80;/listen 18080;/; s/listen 443 /listen 18443 /' "$f" > ${at('test')}/$(basename "$f"); done
"$REAL_NGINX" -t -p ${tmp} -c ${at('real.conf')} 2>&1`);
bin('systemctl', 'exit 1');
// Like the real one: issues a certificate, adds it to the block with the domain, and moves port 80 to a redirect.
bin('certbot', `echo "certbot $*" >> ${at('log')}
[ -e ${at('nocert')} ] && exit 1
names=$(printf '%s ' "$@" | grep -oE -- '-d [^ ]+' | sed 's/-d //')
for d in $names; do [ ! -e "${at('wrongdns')}-$d" ] || { echo "Challenge failed for $d"; exit 1; }; done
${at('cert')} "$names" 90
"${process.execPath}" ${at('certbot.cjs')} ${at('nginx/sites-available/7server-shop')} ${at('le/live')} $names`);
fs.writeFileSync(at('certbot.cjs'), `const fs = require('fs');
const [file, dir, ...names] = process.argv.slice(2), live = dir + '/' + names[0];
let blocks = fs.readFileSync(file, 'utf8').split(/^(?=server \\{)/m), added = [];
blocks = blocks.map((b) => {
  const mine = names.filter((n) => new RegExp('server_name[^;]* ' + n.replaceAll('.', '\\\\.') + '[ ;]').test(b));
  if (!mine.length || !b.includes('listen 80;') || b.includes('listen 443') || b.includes('return 301 https://$host')) return b;
  added.push(...mine.map((n) => 'server {\\n  if ($host = ' + n + ') { return 301 https://$host$request_uri; } # managed by Certbot\\n  listen 80;\\n  server_name ' + n + ';\\n  return 404;\\n}\\n'));
  return b.replace('  listen 80;', '  listen 443 ssl; # managed by Certbot\\n  ssl_certificate ' + live + '/fullchain.pem; # managed by Certbot\\n  ssl_certificate_key ' + live + '/privkey.pem; # managed by Certbot');
});
fs.writeFileSync(file, blocks.join('') + added.join(''));`);
bin('getent', `[ ! -e "${at('nodns')}-$2" ]`);
// <names> <days>: a certificate that ends in so many days, in the folder of the first name.
fs.writeFileSync(at('cert'), `#!/bin/bash
names=$1; set -- ${'$'}{1%%[[:space:]]*} "$2"
mkdir -p ${at('le/live')}/$1; cd ${at('le/live')}/$1
from=$(date -u -d "$(($2 - 90)) days" +%Y%m%d%H%M%SZ); to=$(date -u -d "$2 days" +%Y%m%d%H%M%SZ)
cat > c.cnf <<E
[ca]
default_ca=x
[x]
database=db
new_certs_dir=.
serial=serial
default_md=sha256
policy=p
[p]
commonName=supplied
[e]
subjectAltName=$(printf 'DNS:%s,' $names | sed 's/,$//')
E
: > db; echo 01 > serial
openssl req -new -newkey rsa:2048 -nodes -keyout privkey.pem -out r.csr -subj "/CN=$1" 2>/dev/null
openssl ca -batch -selfsign -config c.cnf -extensions e -in r.csr -keyfile privkey.pem -out fullchain.pem -startdate $from -enddate $to -notext 2>/dev/null
`, { mode: 0o755 });

const file = () => fs.readFileSync(at('nginx/sites-available/7server-shop'), 'utf8');
const write = (text: string) => fs.writeFileSync(at('nginx/sites-available/7server-shop'), text);
const certbots = () => (fs.existsSync(at('log')) ? fs.readFileSync(at('log'), 'utf8') : '').split('\n').filter((l) => l.startsWith('certbot'));
const reset = () => { for (const f of ['nginx', 'le/live', 'log', 'nocert', 'wrongdns-www.example.com', 'nodns-www.example.com']) fs.rmSync(at(f), { recursive: true, force: true }); };
const run = (script: string) => {
  const s = script.replaceAll('/etc/nginx', at('nginx')).replaceAll('/etc/letsencrypt', at('le')).replaceAll('/var/www', at('www'));
  try { return { ok: true, out: execFileSync('bash', ['-c', `${s}`], { env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}` }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e: any) { return { ok: false, out: String(e.stdout) + e.stderr }; }
};
const base = { appName: 'shop', repo: 'acme/web', branch: 'main', port: 3000, domain: 'shop.example.com', engine: 'native_node', startCmd: 'node server.js' };
const spec = (over: object = {}) => parseDeploySpec({ ...base, ...over });
// The Nginx part of a deploy, in the order of the deploy script.
const deploy = (over: object = {}) => {
  const s = spec(over);
  return run(`set -eo pipefail\n${nginxSite(s, '/var/www/shop')}\n${wantsSsl(s) ? 'site_ssl' : ''}`);
};

try {
  // Auto SSL off: Certbot never runs. On: once, and not again while the certificate is valid.
  let r = deploy();
  assert.ok(r.ok, r.out);
  assert.deepEqual(certbots(), []);
  assert.ok(/listen 80;/.test(file()) && file().includes('proxy_set_header Host $host;') && !file().includes('\\$'), file());
  r = deploy({ autoSsl: true });
  assert.ok(r.ok && certbots().length === 1 && file().includes('listen 443 ssl'), r.out);
  const secured = file();
  r = deploy({ autoSsl: true });
  assert.ok(r.ok && r.out.includes('is unchanged') && r.out.includes('is valid'), r.out);
  assert.equal(file(), secured);
  assert.equal(certbots().length, 1);
  assert.equal(buildDeployScript(spec({ autoSsl: true })).split('certbot --nginx').length, 2, 'one place asks for a certificate');
  assert.ok(!wantsSsl(spec({ autoSsl: true, exposure: 'tunnel' })) && !wantsSsl(spec({ autoSsl: true, domain: '' })));

  // Edits by hand stay, and so does the app's own file.
  write(file().replace('  location / {', '  client_max_body_size 77m;\n  location / {'));
  const extra = at('nginx/7server/shop/extra.conf');
  fs.appendFileSync(extra, 'proxy_read_timeout 300s;\n');
  assert.ok(deploy().ok && file().includes('77m'));

  // A new port rewrites the file, keeps HTTPS without Certbot, and leaves the old file as a copy.
  fs.writeFileSync(at('nocert'), '');
  r = deploy({ port: 4000, autoSsl: true });
  assert.ok(r.ok, r.out);
  assert.match(file(), /listen 443 ssl;[\s\S]*proxy_pass http:\/\/127\.0\.0\.1:4000;/);
  assert.match(file(), /listen 80;[\s\S]*return 301 https:\/\/\$host\$request_uri;/);
  assert.equal(certbots().length, 1);
  assert.ok(fs.readFileSync(at('nginx/7server/shop/previous.bak'), 'utf8').includes('77m'));
  assert.ok(fs.readFileSync(extra, 'utf8').includes('300s') && file().includes('/nginx/7server/shop/*.conf;'));

  // An expired certificate is not used, nor one for another domain; a certificate of another authority is.
  execFileSync(at('cert'), ['shop.example.com', '-2']);
  r = deploy({ port: 4001 });
  assert.ok(r.ok && r.out.includes('no valid certificate') && !file().includes('ssl_certificate'), r.out);
  execFileSync(at('cert'), ['own.example.com', '30']);
  write(file().replace('listen 80;', `listen 443 ssl;\n  ssl_certificate "${at('le/live/own.example.com/fullchain.pem')}";\n  ssl_certificate_key ${at('le/live/own.example.com/privkey.pem')};`));
  assert.ok(deploy({ port: 4002 }).ok && !file().includes('ssl_certificate'));
  fs.rmSync(at('le/live/shop.example.com'), { recursive: true });
  fs.renameSync(at('le/live/own.example.com'), at('le/own'));
  write(file().replace('listen 80;', `listen 443 ssl;\n  ssl_certificate "${at('le/own/fullchain.pem')}";\n  ssl_certificate_key ${at('le/own/privkey.pem')};`));
  assert.ok(deploy({ port: 4003, domain: 'own.example.com' }).ok && file().includes(`ssl_certificate ${at('le/own/fullchain.pem')};`), file());

  // Files from before configs had an id: same domain and port stay as they are, anything else is rewritten.
  reset();
  assert.ok(deploy().ok);
  const legacy = file().replace(/^# 7server-config.*\n/, '').replace(/ *include .*\n/, '').replace('server_name shop.example.com;', 'server_name shop.example.com _;\n  gzip on;');
  write(legacy);
  assert.ok(deploy().ok && file().includes('gzip on;') && file().includes('7server/shop/*.conf;'), file());
  write(legacy);
  assert.ok(deploy({ port: 3001 }).ok && !file().includes('gzip on;'));

  // Rejected by Nginx: the previous config is back and the deploy fails.
  const before = file();
  fs.writeFileSync(at('nginx/7server/shop/extra.conf'), 'BROKEN;\n');
  r = deploy({ port: 3002 });
  // The extra file breaks the old config too, so this one is not the deploy's fault.
  assert.ok(r.ok && r.out.includes('error in another config'), r.out);
  fs.writeFileSync(at('nginx/7server/shop/extra.conf'), '');
  write(before);
  const bad = nginxSite(spec({ port: 3003 }), '/var/www/shop').replace('proxy_http_version 1.1;', 'BROKEN 1.1;');
  r = run(`set -eo pipefail\n${bad}`);
  assert.ok(!r.ok && r.out.includes('The previous config is back'), r.out);
  assert.equal(file(), before);
  reset();
  r = run(`set -eo pipefail\n${bad}`);
  assert.ok(!r.ok, r.out);
  assert.deepEqual([fs.readdirSync(at('nginx/sites-available')), fs.readdirSync(at('nginx/sites-enabled'))], [[], []]);

  // Static sites: the port for the health check answers without a redirect, before and after Certbot.
  reset();
  const st = { startCmd: '', engine: 'static', autoSsl: true };
  assert.ok((r = deploy(st)).ok, r.out);
  assert.match(file(), /server \{\n  listen 3000;\n  server_name _;\n  root .*\/dist;/);
  assert.ok(certbots().length === 1 && deploy(st).out.includes('is unchanged'));
  assert.ok(deploy({ ...st, domain: '' }).ok && !/listen 80;|443/.test(file()));

  // An output folder of its own; the site is rewritten when it changes.
  fs.mkdirSync(at('www/shop/dist/my-app/browser'), { recursive: true });
  r = deploy({ ...st, outputDir: './dist/my-app/browser/' });
  assert.ok(r.ok && r.out.includes('folder or options changed') && file().includes(`root ${at('www/shop/dist/my-app/browser')};`), r.out);
  assert.ok(deploy({ ...st, outputDir: '.' }).ok && file().includes(`root ${at('www/shop')};`), file());
  const kept = file();
  r = deploy({ ...st, outputDir: 'nope' });
  assert.ok(!r.ok && r.out.includes('The output folder nope does not exist'), r.out);
  assert.equal(file(), kept);

  // Point Domain writes the site a redeploy would write, also over an existing HTTPS site.
  reset();
  r = run(buildPointDomainScript({ appName: 'shop', domain: 'new.example.com', port: 9999, spec: spec({ domain: 'new.example.com' }) }));
  assert.ok(r.ok && r.out.includes('https://new.example.com') && file().includes(':3000;'), r.out);
  const pointed = file();
  assert.ok((r = deploy({ domain: 'new.example.com' })).out.includes('is unchanged'), r.out);
  assert.equal(file(), pointed);
  fs.writeFileSync(at('nginx/sites-enabled/other'), 'BROKEN');
  r = run(buildPointDomainScript({ appName: 'shop', domain: 'x.example.com', port: 3000, enableSsl: false }));
  assert.ok(!r.ok && r.out.includes('already had an error'), r.out);
  assert.equal(file(), pointed);
  fs.rmSync(at('nginx/sites-enabled/other'));

  // An app on another port than configured: proxied there, and back again on the next deploy.
  r = run(`set -eo pipefail\n${nginxSite(spec({ domain: 'new.example.com' }), '/var/www/shop')}\nsite_remap 4567`);
  assert.ok(r.ok && file().includes('127.0.0.1:4567;') && file().includes('ssl_certificate'), r.out);
  assert.ok(deploy({ domain: 'new.example.com' }).ok);
  assert.equal(file(), pointed);

  // ---- Several domains
  const www = [{ domain: 'www.example.com', redirect: true }];
  const site = { domain: 'example.com', autoSsl: true };
  const certFor = (n: string) => execFileSync('openssl', ['x509', '-noout', '-checkhost', n, '-in', at('le/live/example.com/fullchain.pem')], { encoding: 'utf8' }).includes('does match');
  // The server blocks with this name, without what is only there for the app.
  const blocks = (n: string) => file().split(/^(?=server \{)/m).filter((b) => new RegExp(`server_name[^;]* ${n.replaceAll('.', '\\.')}[ ;]`).test(b));
  reset();
  r = deploy({ ...site, aliases: www });
  assert.ok(r.ok && r.out.includes('Nginx: example.com www.example.com configured'), r.out);
  assert.match(certbots()[0], /-d example\.com -d www\.example\.com --expand /);
  assert.ok(certFor('example.com') && certFor('www.example.com'));
  assert.ok(blocks('www.example.com').some((b) => b.includes('listen 443 ssl') && b.includes('://example.com$request_uri') && !b.includes('proxy_pass')), file());
  const both = file();
  r = deploy({ ...site, aliases: www });
  assert.ok(r.out.includes('is unchanged') && r.out.includes('certificate for example.com www.example.com is valid') && file() === both, r.out);
  // Written again with the certificate: one block that redirects both HTTP and HTTPS.
  r = deploy({ ...site, aliases: www, port: 4000 });
  assert.ok(r.ok && certbots().length === 1, r.out);
  assert.equal(blocks('www.example.com').length, 1);
  assert.match(blocks('www.example.com')[0], /listen 80;\n  listen 443 ssl;[\s\S]*return 301 https:\/\/example\.com\$request_uri;/);

  // www is added to a site that already has HTTPS, but its DNS is not right yet: the main domain keeps HTTPS.
  reset();
  deploy(site);
  fs.writeFileSync(at('wrongdns-www.example.com'), '');
  r = deploy({ ...site, aliases: www });
  assert.ok(r.ok && r.out.includes('DNS records of example.com www.example.com'), r.out);
  assert.ok(blocks('example.com').some((b) => b.includes('listen 443 ssl') && b.includes('proxy_pass')), file());
  assert.match(blocks('www.example.com').join(), /^server \{\n  listen 80;\n  server_name www\.example\.com;\n  location \/ \{ return 301 https:\/\/example\.com\$request_uri; \}\n\}\n$/);
  assert.equal(certbots().length, 2, 'the certificate of the main domain is still valid, so no second try');
  // Without any record it is left out of the request; once there is one, a redeploy adds it.
  fs.rmSync(at('wrongdns-www.example.com'));
  fs.writeFileSync(at('nodns-www.example.com'), '');
  r = deploy({ ...site, aliases: www });
  assert.ok(r.out.includes('www.example.com has no DNS record') && certbots().length === 2, r.out);
  fs.rmSync(at('nodns-www.example.com'));
  r = deploy({ ...site, aliases: www });
  assert.ok(r.ok && certbots().length === 3 && certFor('www.example.com') && blocks('www.example.com').some((b) => b.includes('listen 443 ssl')), r.out);
  // A new site whose www points elsewhere still gets HTTPS for the main domain.
  reset();
  fs.writeFileSync(at('wrongdns-www.example.com'), '');
  r = deploy({ ...site, aliases: www });
  assert.ok(r.ok && r.out.includes('Trying again with only example.com') && certbots().length === 2 && blocks('example.com').some((b) => b.includes('listen 443 ssl')), r.out);

  // A domain that serves the app too.
  reset();
  r = deploy({ domain: 'example.com', aliases: [{ domain: 'shop.example.com' }] });
  assert.ok(r.ok && certbots().length === 0 && /server_name example\.com shop\.example\.com;/.test(file()), r.out);
  // Removed again.
  assert.ok(deploy({ domain: 'example.com' }).ok && !file().includes('shop.example.com'));
  // Point Domain keeps the others, and drops the one that is now the main domain.
  r = run(buildPointDomainScript({ appName: 'shop', domain: 'www.example.com', enableSsl: false, spec: spec({ domain: 'example.com', aliases: [...www, { domain: 'b.example.com' }] }) }));
  assert.ok(r.ok && /server_name www\.example\.com b\.example\.com;/.test(file()), file());

  // ---- Options: they survive a redeploy, and the same directive in the app's own file is no conflict.
  reset();
  const tuned = { maxUploadMb: 50, requestTimeout: 300, streaming: true, assetCaching: true };
  assert.ok(deploy().ok);
  fs.appendFileSync(extra, 'client_max_body_size 20m;\nproxy_read_timeout 100s;\ngzip on;\n');
  r = deploy(tuned);
  assert.ok(r.ok && !r.out.includes('Warning'), r.out);
  for (const line of ['client_max_body_size 50m;', 'proxy_read_timeout 300s;', 'proxy_buffering off;', 'gzip on;', 'expires $cache_shop;', 'map "$upstream_http_cache_control|']) assert.ok(file().includes(line), line);
  assert.ok(deploy(tuned).out.includes('is unchanged') && file().includes('client_max_body_size 50m;'));
  assert.ok(deploy().ok && !file().includes('client_max_body_size'));
  r = deploy({ ...tuned, startCmd: '', engine: 'static' });
  assert.ok(r.ok && /try_files [^;]*; client_max_body_size 50m; gzip on;.* expires \$cache_shop; \}/.test(file()) && !file().includes('proxy_'), r.out);

  // ---- Cloudflare Tunnel: the app's domains go to the app, the others to Nginx, which redirects them to HTTPS.
  const tunnel = nginxSite(spec({ domain: 'example.com', exposure: 'tunnel', aliases: [...www, { domain: 'b.example.com' }] }), '/var/www/shop');
  assert.ok(tunnel.includes("cf_route 'example.com' 'http://localhost:3000'") && tunnel.includes("cf_route 'b.example.com' 'http://localhost:3000'") && tunnel.includes("cf_route 'www.example.com' http://localhost:80"));
  reset();
  r = deploy({ domain: 'example.com', exposure: 'tunnel', aliases: www });
  assert.ok(r.ok && blocks('www.example.com')[0].includes('return 301 https://example.com$request_uri'), r.out);
  console.log('nginx ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
