import { sq } from '../../databases/shell.js';
import { envLoaderFile } from './dotenv.js';
import type { DeploySpec } from './types.js';

/** Shared by the Python apps of a server: tools they install with, and the Python versions uv downloads. */
const TOOLS_DIR = '/opt/7server/python';
const TOOLS = ['uv', 'poetry', 'pipenv'];

export const isPython = (s: DeploySpec) => s.engine === 'native_python';

/** For the start script: the same Python and tools as during the deploy. */
export const pythonRunnerEnv = `export VIRTUAL_ENV="$PWD/.venv" UV_PROJECT_ENVIRONMENT="$PWD/.venv" PATH="$PWD/.venv/bin:$PATH:${TOOLS_DIR}/bin"
export PYTHONUNBUFFERED=1 # PM2 would otherwise show the output late`;

/**
 * Bash that gives the app its own virtualenv in .venv and puts it first on PATH for the rest of the deploy. Distributions
 * refuse pip outside of one (PEP 668), and apps would share package versions. Runs in the app's folder.
 */
export function pythonSetup(s: DeploySpec): string {
  const commands = [s.installCmd, s.buildCmd, s.startCmd, s.postDeployCmd].join('\n');
  const tools = TOOLS.filter((t) => new RegExp(`(^|[\\s;&|(])${t}\\s`, 'm').test(commands));
  return `command -v python3 >/dev/null 2>&1 || { echo "python3 not found: install Python from Software first, then retry."; exit 1; }
# Debian and Ubuntu ship Python without the part that creates virtualenvs.
if ! python3 -c 'import ensurepip, venv' 2>/dev/null; then
  if command -v apt-get >/dev/null 2>&1 && [ "$(id -u)" = 0 ]; then
    echo "Installing python3-venv..."
    run_step 'apt-get update -qq -o DPkg::Lock::Timeout=60; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq -o DPkg::Lock::Timeout=60 python3-venv'
  else
    echo "Python on this server cannot create virtualenvs. Install python3-venv, then retry."; exit 1
  fi
fi
export PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_INPUT=1 PIP_PROGRESS_BAR=off PYTHONUNBUFFERED=1
# Not in the home folder: this runs as root with the HOME of the SSH user.
export PIP_CACHE_DIR=${TOOLS_DIR}/cache/pip UV_CACHE_DIR=${TOOLS_DIR}/cache/uv POETRY_CACHE_DIR=${TOOLS_DIR}/cache/poetry PIPENV_CACHE_DIR=${TOOLS_DIR}/cache/pipenv
# Copies: a hard link to the cache would share its owner and content with other apps.
export UV_PYTHON_INSTALL_DIR=${TOOLS_DIR}/versions UV_LINK_MODE=copy PIPENV_VERBOSITY=-1
mkdir -p ${TOOLS_DIR}/bin 2>/dev/null || true
${tools.map((t) => `if ! command -v ${t} >/dev/null 2>&1 && [ ! -x ${TOOLS_DIR}/bin/${t} ]; then
  echo "Installing ${t}..."
  # One at a time: another app's deploy may be installing it too.
  run_step ${sq(`flock ${TOOLS_DIR}/lock bash -c '[ -x ${TOOLS_DIR}/bin/${t} ] || { python3 -m venv --clear ${TOOLS_DIR}/${t} && ${TOOLS_DIR}/${t}/bin/pip install -q ${t} && ln -sf ${TOOLS_DIR}/${t}/bin/${t} ${TOOLS_DIR}/bin/${t}; }'`)}
fi
`).join('')}# Packages belong to one Python version, so an OS upgrade makes the old environment useless.
venv_ok() {
  local v
  v=$(.venv/bin/python -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null) || return 1
  grep -qE "^version(_info)? *= *\${v//./\\\\.}(\\\\.|$)" .venv/pyvenv.cfg 2>/dev/null || return 1
  # Moved or copied from another folder: its scripts still point there.
  ${tools.includes('uv') ? 'true' : `[ -x .venv/bin/pip ] && head -n 1 .venv/bin/pip | grep -qF "$PWD/.venv/"`}
}
if ! venv_ok; then
  echo "Creating a virtualenv for this app in $PWD/.venv ($(python3 --version))"
  rm -rf .venv
  python3 -m venv .venv
fi
${pythonRunnerEnv}
${envLoaderFile}`;
}

/** Build and post-deploy commands (collectstatic, migrate) load the settings of the app, which reads its environment. */
export const withPythonEnv = (s: DeploySpec, cmd: string) => (isPython(s) ? `. ./.7server-env.sh || exit 1; ${cmd}` : cmd);
