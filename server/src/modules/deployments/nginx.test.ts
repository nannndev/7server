// Runs the generated Nginx and SSL steps against a temporary folder with fake nginx and certbot commands (Linux only).
// Run: npx tsx src/modules/deployments/nginx.test.ts      (REAL_NGINX=/usr/sbin/nginx also checks every config with it)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDeployScript, buildPointDomainScript, nginxSite, parseDeploySpec, wantsSsl } from './deploy.js';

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
d=$3; ${at('cert')} "$d" 90; f=${at('nginx/sites-available/7server-shop')}; live=${at('le/live')}/$d
sed -i "0,/  listen 80;/s||  listen 443 ssl; # managed by Certbot\\n  ssl_certificate $live/fullchain.pem; # managed by Certbot\\n  ssl_certificate_key $live/privkey.pem; # managed by Certbot|" $f
printf 'server {\\n  if ($host = %s) { return 301 https://$host$request_uri; } # managed by Certbot\\n  listen 80;\\n  server_name %s;\\n  return 404;\\n}\\n' "$d" "$d" >> $f`);
fs.writeFileSync(at('cert'), `#!/bin/bash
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
subjectAltName=DNS:$1
E
: > db; echo 01 > serial
openssl req -new -newkey rsa:2048 -nodes -keyout privkey.pem -out r.csr -subj "/CN=$1" 2>/dev/null
openssl ca -batch -selfsign -config c.cnf -extensions e -in r.csr -keyfile privkey.pem -out fullchain.pem -startdate $from -enddate $to -notext 2>/dev/null
`, { mode: 0o755 });

const file = () => fs.readFileSync(at('nginx/sites-available/7server-shop'), 'utf8');
const write = (text: string) => fs.writeFileSync(at('nginx/sites-available/7server-shop'), text);
const certbots = () => (fs.existsSync(at('log')) ? fs.readFileSync(at('log'), 'utf8') : '').split('\n').filter((l) => l.startsWith('certbot'));
const reset = () => { for (const f of ['nginx', 'le/live', 'log', 'nocert']) fs.rmSync(at(f), { recursive: true, force: true }); };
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
  assert.ok(r.ok && r.out.includes('folder changed') && file().includes(`root ${at('www/shop/dist/my-app/browser')};`), r.out);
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
  console.log('nginx ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
