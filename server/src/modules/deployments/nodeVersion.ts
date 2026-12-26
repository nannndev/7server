// A Node.js version of its own for one app, next to the server's. The app's package manager builds on the same folders.
import { sq } from '../../databases/shell.js';
import { badRequest } from '../../http/errors.js';
import type { DeploySpec } from './types.js';

/** Node.js and package manager versions. Shared by the apps of a server, but never changed once installed. */
export const NODE_TOOLS_DIR = '/opt/7server/node';

/** "22", "22.11" or "22.11.0"; anything shorter than three parts means the newest release of it. */
export function parseNodeVersion(raw: unknown): string {
  const version = typeof raw === 'string' ? raw.trim().replace(/^v/i, '') : '';
  if (version && (!/^\d{1,2}(\.\d{1,3}){0,2}$/.test(version) || parseInt(version, 10) < 4)) {
    throw badRequest('Invalid Node.js version (use e.g. 22, 22.11 or 22.11.0)');
  }
  return version;
}

/**
 * Bash: puts a folder first on PATH, for this deploy and for everything of the app that runs later. The start script, the
 * workers and the scheduled jobs read .7server-path.sh, and a failed deploy brings the old one back.
 */
export const putOnAppPath = (dir: string) => `echo "export PATH=${dir}:\\$PATH" >> .7server-path.sh
export PATH="${dir}:$PATH"`;

/** Bash that installs the version the app asks for when it is not there yet. Runs in the app's folder. */
export function nodeSetup(s: DeploySpec): string {
  if (!s.nodeVersion) return '';
  return `NODE_WANTED=${sq(s.nodeVersion)}
case $(uname -m) in x86_64) NODE_ARCH=linux-x64 ;; aarch64|arm64) NODE_ARCH=linux-arm64 ;; *) NODE_ARCH=linux-$(uname -m) ;; esac
case "$(ldd --version 2>&1 || true)" in *musl*) NODE_ARCH=$NODE_ARCH-musl ;; esac
# stdin: "v22.11.0", then optionally its date and files. Prints the newest one that is wanted, without the "v".
node_newest() {
  awk -F'\\t' -v want="v$NODE_WANTED." -v file=",$NODE_ARCH," '$1 ~ /^v[0-9]+\\.[0-9]+\\.[0-9]+$/ && index($1 ".", want) == 1 && (NF < 3 || index("," $3 ",", file)) { print substr($1, 2) }' | sort -V | tail -n 1
}
NODE_HAVE=$(ls -1 ${NODE_TOOLS_DIR} 2>/dev/null | sed -n 's/^node-v/v/p' | node_newest || true)
NODE_VERSION=
if [ "$NODE_HAVE" = "$NODE_WANTED" ]; then
  NODE_VERSION=$NODE_HAVE
elif ! command -v curl >/dev/null 2>&1; then
  echo "curl is needed to install Node.js $NODE_WANTED. Install it on this server, then retry."; exit 1
elif NODE_INDEX=$(curl -fsSL --retry 2 --connect-timeout 10 --max-time 60 https://nodejs.org/dist/index.tab); then
  NODE_VERSION=$(node_newest <<< "$NODE_INDEX")
  [ -n "$NODE_VERSION" ] || { echo "nodejs.org has no Node.js $NODE_WANTED for this server ($NODE_ARCH). Choose another version in the settings of this app."; exit 1; }
elif [ -n "$NODE_HAVE" ]; then
  echo "Warning: nodejs.org cannot be reached. Using Node.js $NODE_HAVE, which is already on this server."
  NODE_VERSION=$NODE_HAVE
else
  echo "Node.js $NODE_WANTED could not be installed: nodejs.org cannot be reached from this server."; exit 1
fi
NODE_DIR=${NODE_TOOLS_DIR}/node-v$NODE_VERSION
if [ ! -d "$NODE_DIR" ]; then
  echo "Installing Node.js $NODE_VERSION next to the server's own version..."
  export NODE_DIR NODE_VERSION NODE_ARCH
  # Built aside and moved into place, so another app's deploy never sees half of it.
  run_step 'umask 022; mkdir -p ${NODE_TOOLS_DIR} && new=$(mktemp -d ${NODE_TOOLS_DIR}/.new.XXXXXX) && chmod 755 "$new" && cd "$new" || exit 1
fail() { cd /; rm -rf "$new"; echo "$1"; exit 1; }
f=node-v$NODE_VERSION-$NODE_ARCH.tar.gz
for x in "$f" SHASUMS256.txt; do
  curl -fsSL --retry 2 --connect-timeout 10 --max-time 900 -o "$x" "https://nodejs.org/dist/v$NODE_VERSION/$x" || fail "Could not download Node.js $NODE_VERSION from nodejs.org."
done
awk -v f="$f" "\\$2 == f" SHASUMS256.txt | sha256sum -c --status - || fail "The download of Node.js $NODE_VERSION is damaged (wrong checksum). Deploy again."
tar -xzf "$f" --strip-components=1 --no-same-owner || fail "Could not unpack Node.js $NODE_VERSION."
rm -f "$f" SHASUMS256.txt
why=$(./bin/node -v 2>&1) || fail "Node.js $NODE_VERSION does not run on this server: $(head -n 1 <<< "$why")"
cd /
if [ -d "$NODE_DIR" ]; then rm -rf "$new"; else mv -T "$new" "$NODE_DIR" 2>/dev/null || rm -rf "$new"; fi'
fi
touch "$NODE_DIR" # in use: see prune_node_versions
${putOnAppPath('$NODE_DIR/bin')}
hash -r
echo "This app uses Node.js $NODE_VERSION"`;
}

/** Bash: says so when package.json asks for another Node.js than the app gets. npm brings the code that compares versions. */
export const nodeRangeCheck = (s: DeploySpec) => `if [ -f package.json ] && command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
  node -e 'try {
    const range = (JSON.parse(require("fs").readFileSync("package.json", "utf8")).engines || {}).node;
    if (range && !require(process.argv[1]).satisfies(process.version, range)) console.log("Warning: package.json asks for Node.js " + range + ", but this app uses " + process.version.slice(1) + "." + process.argv[2]);
  } catch (e) {}' "$(dirname "$(readlink -f "$(command -v npm)")")/../node_modules/semver" ${sq(s.nodeVersion ? '' : ' Choose a version in the settings of this app.')} || true
fi`;

/**
 * Bash function for the end of a deploy: deletes the Node.js versions that no app uses any more. One that was used in the
 * last day stays: the deploy of another app may be about to start with it.
 */
export const pruneNodeVersions = `prune_node_versions() {
  local old used d
  old=$(find ${NODE_TOOLS_DIR} -mindepth 1 -maxdepth 1 -type d \\( -name 'node-v*' -o -name '.new.*' \\) -mtime +0 2>/dev/null || true)
  [ -n "$old" ] || return 0
  # Also the saved copies of apps that are being deployed, and whatever still runs.
  used=$(find /var/www -name node_modules -prune -o -name .git -prune -o -type f -name .7server-path.sh -exec cat {} + 2>/dev/null; readlink /proc/[0-9]*/exe 2>/dev/null || true)
  for d in $old; do
    case "$used" in *"$d/"*) ;; *) rm -rf "\${d:?}"; echo "Removed \${d##*/}: no app uses it" ;; esac
  done
}`;
