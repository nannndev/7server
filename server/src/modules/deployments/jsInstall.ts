// Installs Node.js dependencies exactly as the lockfile says, with the package manager version the project asks for.
import { sq } from '../../databases/shell.js';
import { commandsOf } from './processes.js';
import { NODE_TOOLS_DIR as TOOLS_DIR, putOnAppPath } from './nodeVersion.js';
import type { DeploySpec } from './types.js';

export const usesJsTools = (s: DeploySpec) =>
  s.engine !== 'docker' && s.engine !== 'nixpacks' && /\b(npm|npx|pnpm|pnpx|yarn|bun|bunx)\b/.test(commandsOf(s));

interface JsInstall {
  manager: string;
  flags: string;
  /** What follows "&&". */
  rest: string;
}

/** Null for anything but a plain install of the project, such as `npm install some-package`: that runs as typed. */
export function parseJsInstall(cmd: string): JsInstall | null {
  const m = /^(npm|pnpm|yarn|bun)(\s+(?:ci|install|i))?((?:\s+--?[\w=./:@-]+)*)\s*(?:&&\s*([\s\S]+))?$/.exec(cmd.trim());
  if (!m || (!m[2] && m[1] !== 'yarn')) return null;
  // Another folder, or not the project at all.
  if (/\s(-g|--global|-C|--dir|--cwd|--prefix|--location|--version|-v|--help|-h)\b/.test(m[3])) return null;
  return { manager: m[1], flags: m[3].trim(), rest: m[4]?.trim() ?? '' };
}

/** A command that says itself whether the lockfile may change keeps that choice. */
const LOOSE = /--(no-frozen-lockfile|no-immutable|frozen-lockfile=false|immutable=false|no-package-lock|no-lockfile)\b/;
const LOCK_FLAGS = /--(no-)?(frozen-lockfile|immutable|prefer-frozen-lockfile)(=\w+)?(?=\s|$)/g;

/**
 * Bash that finds the package manager (JS_PM), its lockfile (JS_LOCK, empty without one) and puts the right version first
 * on PATH of the app. Runs in the app's folder.
 */
export function jsToolsSetup(s: DeploySpec, appDir: string): string {
  const parsed = parseJsInstall(s.installCmd);
  const named = parsed?.manager ?? /\b(npm|pnpm|yarn|bun)\b/.exec(s.installCmd)?.[1];
  // "npm ci" is also the default for projects that use something else, so it does not decide.
  const wanted = named && named !== 'npm' ? named : '';
  return `export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 COREPACK_ENABLE_AUTO_PIN=0
JS_ROOT=${sq(appDir)} JS_WANTED=${sq(wanted)} JS_PM= JS_LOCK= JS_VERSION=
js_declared() { sed -nE 's/.*"packageManager"[[:space:]]*:[[:space:]]*"(npm|pnpm|yarn|bun)@([0-9][0-9A-Za-z.-]*).*/\\1 \\2/p' "$PWD/package.json" "$JS_ROOT/package.json" 2>/dev/null | head -n 1; }
read -r JS_DECLARED JS_DECLARED_VERSION <<< "$(js_declared)" || true
# The lockfile in $1 of the package manager to use, as "manager file". Only a committed one: an install without a
# lockfile leaves one behind that belongs to that deploy.
js_find_lock() {
  local f pm found=""
  for f in pnpm-lock.yaml yarn.lock bun.lock bun.lockb npm-shrinkwrap.json package-lock.json; do
    [ -f "$1/$f" ] && git -C "$1" ls-files --error-unmatch "$f" >/dev/null 2>&1 || continue
    case $f in pnpm*) pm=pnpm ;; yarn*) pm=yarn ;; bun*) pm=bun ;; *) pm=npm ;; esac
    if [ -n "$JS_WANTED" ]; then
      if [ "$pm" = "$JS_WANTED" ]; then echo "$pm $1/$f"; return; fi
      continue
    fi
    if [ "$pm" = "$JS_DECLARED" ]; then echo "$pm $1/$f"; return; fi
    [ -n "$found" ] || found="$pm $1/$f"
  done
  echo "$found"
}
read -r JS_PM JS_LOCK <<< "$(js_find_lock "$PWD")" || true
if [ -z "$JS_LOCK" ] && [ "$PWD" != "$JS_ROOT" ]; then
  read -r JS_PM JS_LOCK <<< "$(js_find_lock "$JS_ROOT")" || true
fi
if [ -z "$JS_PM" ]; then
  JS_PM=\${JS_WANTED:-\${JS_DECLARED:-npm}}
  if [ -z "$JS_WANTED$JS_DECLARED" ] && [ -f "$JS_ROOT/pnpm-workspace.yaml" ]; then JS_PM=pnpm; fi
fi
if [ "$JS_PM" = "$JS_DECLARED" ]; then
  JS_VERSION=$JS_DECLARED_VERSION
elif [ -n "$JS_LOCK" ]; then
  # Frozen installs reject the lockfile format of another major version.
  case $JS_PM in
    pnpm)
      case $(sed -nE "s/^lockfileVersion: *'?([0-9]+).*/\\1/p" "$JS_LOCK" | head -n 1) in 5) JS_VERSION=7 ;; 6) JS_VERSION=8 ;; esac
      case "$(cd / && pnpm --version 2>/dev/null || true)" in "$JS_VERSION".*) JS_VERSION= ;; esac ;;
    yarn)
      case $(grep -A1 '^__metadata:' "$JS_LOCK" | sed -nE 's/^ *version: *([0-9]+).*/\\1/p') in
        '') case "$(cd / && yarn --version 2>/dev/null || true)" in 1.*) ;; *) JS_VERSION=1 ;; esac ;;
        [1-7]) JS_VERSION=3 ;;
        # 4.0 writes checksums without the cache key that 4.1 and later put in front.
        8) if grep -qE '^ *checksum: [0-9a-f]+$' "$JS_LOCK"; then JS_VERSION=4.0.2; else JS_VERSION=4.12.0; fi ;;
        *) JS_VERSION=4 ;;
      esac ;;
  esac
fi
if [ "$JS_PM" = yarn ] && command -v yarn >/dev/null 2>&1 && grep -qs '^yarnPath:' "$PWD/.yarnrc.yml" "$JS_ROOT/.yarnrc.yml"; then
  JS_VERSION= # the repository brings its own Yarn, which any installed one runs
elif [ -z "$JS_VERSION" ] && ! (cd / && "$JS_PM" --version) >/dev/null 2>&1; then
  # Not installed, or too new for the Node.js version of this app.
  JS_VERSION=latest
  if [ "$JS_PM" = pnpm ]; then
    case "$(node -v 2>/dev/null || true)" in v16.*|v17.*) JS_VERSION=8 ;; v14.*|v15.*) JS_VERSION=7 ;; esac
  fi
fi
if [ -n "$JS_VERSION" ]; then
  JS_TOOL=${TOOLS_DIR}/$JS_PM-$JS_VERSION
  if [ ! -d "$JS_TOOL" ]; then
    command -v npm >/dev/null 2>&1 || { echo "npm not found: install Node.js from Software first, then retry."; exit 1; }
    JS_PACKAGE=$JS_PM
    if [ "$JS_PM" = yarn ]; then case $JS_VERSION in 1|1.*|latest) ;; *) JS_PACKAGE=@yarnpkg/cli-dist ;; esac; fi
    echo "Installing $JS_PM $JS_VERSION..."
    export JS_TOOL JS_PACKAGE JS_VERSION
    # Built aside and moved into place, so another app's deploy never sees half of it.
    run_step 'umask 022; mkdir -p ${TOOLS_DIR} && new=$(mktemp -d ${TOOLS_DIR}/.new.XXXXXX) && chmod 755 "$new" && cd "$new" || exit 1
npm_config_cache=${TOOLS_DIR}/.cache npm install --prefix "$new" --no-audit --no-fund --loglevel=error "$JS_PACKAGE@$JS_VERSION" || { rm -rf "$new"; echo "Could not install $JS_PACKAGE $JS_VERSION, the version this project uses."; exit 1; }
if [ -d "$JS_TOOL" ]; then rm -rf "$new"; else mv -T "$new" "$JS_TOOL" 2>/dev/null || rm -rf "$new"; fi'
  fi
  ${putOnAppPath('$JS_TOOL/node_modules/.bin')}
fi`;
}

export function jsInstallBlock(s: DeploySpec, install: JsInstall): string {
  const loose = s.allowLockfileChanges === true || LOOSE.test(install.flags);
  const flags = install.flags.replace(LOCK_FLAGS, '').replace(/\s+/g, ' ').trim();
  return `JS_FLAGS=
if [ "$JS_PM" = ${install.manager} ]; then JS_FLAGS=${sq(flags)}; fi
JS_FROZEN=${loose ? '' : '1'}
if [ -z "$JS_LOCK" ]; then
  JS_FROZEN=
  echo "Warning: no lockfile is committed, so the next deploy may install other versions. Commit the one that $JS_PM creates."
elif [ "$(dirname "$JS_LOCK")" != "$PWD" ]; then
  # The lockfile of the repository only covers this folder when it is one of its workspaces.
  case $JS_PM in
    pnpm) [ -f "$JS_ROOT/pnpm-workspace.yaml" ] || JS_FROZEN= ;;
    npm) [ "$(npm prefix 2>/dev/null)" = "$JS_ROOT" ] || JS_FROZEN= ;;
    *) grep -qs '"workspaces"' "$JS_ROOT/package.json" || JS_FROZEN= ;;
  esac
  ${loose ? ':' : '[ -n "$JS_FROZEN" ] || echo "Warning: $JS_LOCK does not cover this folder, so the next deploy may install other versions."'}
fi
case $JS_PM in
  npm) if [ -n "$JS_FROZEN" ]; then JS_CMD="npm ci"; else JS_CMD="npm install"; fi
    JS_CMD="$JS_CMD $JS_FLAGS --no-audit --no-fund --loglevel=http" ;;
  pnpm) if [ -n "$JS_FROZEN" ]; then JS_CMD="pnpm install --frozen-lockfile $JS_FLAGS"; else JS_CMD="pnpm install --no-frozen-lockfile $JS_FLAGS"; fi ;;
  yarn)
    case "$(yarn --version 2>/dev/null || true)" in
      1.*) JS_CMD="yarn install \${JS_FROZEN:+--frozen-lockfile} $JS_FLAGS" ;;
      *) if [ -n "$JS_FROZEN" ]; then JS_CMD="yarn install --immutable $JS_FLAGS"; else JS_CMD="yarn install --no-immutable $JS_FLAGS"; fi ;;
    esac ;;
  bun) JS_CMD="bun install \${JS_FROZEN:+--frozen-lockfile} $JS_FLAGS" ;;
esac
JS_CMD=$(echo $JS_CMD) # single spaces
echo "$ $JS_CMD"
JS_LOG=$(mktemp)
export JS_PM JS_LOCK JS_FROZEN JS_CMD JS_LOG
run_step 'set -o pipefail
eval "$JS_CMD" 2>&1 | tee "$JS_LOG"; rc=$?
if [ $rc -ne 0 ] && [ -n "$JS_FROZEN" ] && grep -qE "are in sync|OUTDATED_LOCKFILE|is not up to date with|lockfile needs to be updated|YN0028|lockfile is frozen" "$JS_LOG"; then
  f=$(basename "$JS_LOCK")
  echo
  echo "The lockfile does not match package.json: $JS_LOCK"
  echo "Run \\"$JS_PM install\\" on your computer, commit $f, and deploy again."
  echo "To deploy without matching versions, turn on \\"Allow installs to change the lockfile\\" in the settings of this app."
fi
rm -f "$JS_LOG"
exit $rc'${install.rest ? `\necho ${sq(`$ ${install.rest}`)}\nrun_step ${sq(install.rest)}` : ''}`;
}
