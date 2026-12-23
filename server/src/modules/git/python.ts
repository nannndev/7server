// Suggests how to install and start a Python app from its dependencies and the file that creates it.
import type { SuggestedConfig } from './types.js';

/** Text of the files from pythonFilesToRead, by path. */
export type PythonSources = Record<string, string | null>;

const MANIFESTS = /^(requirements\.txt|pyproject\.toml|pipfile|requirements\/(production|prod|base)\.txt)$/i;
/** Where apps are usually created, most likely first. */
const ENTRIES = ['main', 'app', 'application', 'server', 'run', 'wsgi', 'asgi', 'api', '__init__'];
const FOLDERS = ['', 'app/', 'src/', 'api/', 'backend/', 'src/app/'];
const entryPaths = FOLDERS.flatMap((d) => ENTRIES.filter((e) => d || e !== '__init__').map((e) => `${d}${e}.py`));

export const isPythonProject = (files: Set<string>) =>
  ['requirements.txt', 'pipfile', 'pyproject.toml', 'uv.lock', 'poetry.lock', 'manage.py', 'main.py', 'app.py'].some((f) => files.has(f));

/** `paths` are relative to the app's folder. Few enough to read them all. */
export function pythonFilesToRead(paths: string[]): string[] {
  const all = new Set(paths);
  return [...paths.filter((p) => MANIFESTS.test(p)), ...['manage.py', ...entryPaths].filter((p) => all.has(p))].slice(0, 16);
}

export interface PythonApp {
  framework: string;
  config: Pick<SuggestedConfig, 'install_command' | 'start_command'>;
}

export function detectPython(paths: string[], sources: PythonSources): PythonApp {
  const lower = new Map(paths.map((p) => [p.toLowerCase(), p]));
  const manifests = Object.entries(sources).filter(([p]) => MANIFESTS.test(p)).map(([, text]) => (text ?? '').replace(/(^|\s)#.*$/gm, '')).join('\n');
  const dep = (name: string) => new RegExp(`(^|["'\\s,\\[])${name}(?=[\\s\\[<>=!~;,"'@]|$)`, 'im').test(manifests);

  // A server the project doesn't list itself is added to the install command.
  let start = '';
  let server: 'gunicorn' | 'uvicorn' | undefined;
  let framework = 'Python';

  const made = (factory: string) => {
    for (const path of entryPaths) {
      const text = sources[path];
      if (!text) continue;
      const variable = new RegExp(`^([A-Za-z_]\\w*)\\s*(?::[^=\\n]+)?=\\s*(?:\\w+\\.)?(?:${factory})\\s*\\(`, 'm').exec(text)?.[1];
      const maker = !variable && new RegExp(`\\b(?:${factory})\\s*\\(`).test(text) ? /^def\s+(create_app|make_app|get_app)\s*\(/m.exec(text)?.[1] : undefined;
      if (variable || maker) return { path, variable, maker };
    }
    return null;
  };
  /** src/ without __init__.py is a folder to start from, not a package. */
  const module = (path: string) => {
    const inSrc = path.startsWith('src/') && !lower.has('src/__init__.py');
    return { dir: inSrc ? 'src' : '', name: path.slice(inSrc ? 4 : 0).replace(/\.py$/, '').replace(/\/__init__$/, '').replace(/\//g, '.') };
  };
  const gunicorn = (target: string, dir = '') => `gunicorn ${dir ? `--chdir ${dir} ` : ''}--bind 0.0.0.0:$PORT --workers 2 ${target}`;

  if (lower.has('manage.py') || dep('django')) {
    framework = 'Django';
    const settings = /DJANGO_SETTINGS_MODULE["']\s*,\s*["']([\w.]+)["']/.exec(sources['manage.py'] ?? '')?.[1];
    // Usually next to the settings; with split settings (config.settings.production) in a parent package.
    const parts = settings?.split('.') ?? [];
    const near = parts.map((_, i) => `${parts.slice(0, parts.length - 1 - i).join('/')}/wsgi.py`).find((p) => lower.has(p));
    const wsgi = near ?? paths.filter((p) => /^[^/]+\/wsgi\.py$/.test(p))[0];
    if (wsgi) {
      start = gunicorn(`${module(wsgi).name}:application`);
      server = 'gunicorn';
    }
  } else {
    const asgi = dep('fastapi') || !dep('flask') ? made('FastAPI|Starlette') : null;
    const flask = asgi ? null : made('Flask');
    if (asgi) {
      framework = 'FastAPI';
      const m = module(asgi.path);
      start = `uvicorn ${m.dir ? `--app-dir ${m.dir} ` : ''}--host 0.0.0.0 --port $PORT ${asgi.maker ? `--factory ${m.name}:${asgi.maker}` : `${m.name}:${asgi.variable}`}`;
      server = 'uvicorn';
    } else if (flask) {
      framework = 'Flask';
      const m = module(flask.path);
      start = gunicorn(flask.maker ? `'${m.name}:${flask.maker}()'` : `${m.name}:${flask.variable}`, m.dir);
      server = 'gunicorn';
    } else if (dep('fastapi')) framework = 'FastAPI';
    else if (dep('flask')) framework = 'Flask';
    else if (lower.has('main.py')) start = 'python main.py';
    else if (lower.has('app.py')) start = 'python app.py';
  }

  const bundled = server === 'uvicorn' && /\bfastapi\[(standard|all)\b/i.test(manifests);
  const extra = server && !bundled && !dep(server) ? server : '';
  const requirements = ['requirements.txt', 'requirements/production.txt', 'requirements/prod.txt', 'requirements/base.txt'].find((p) => lower.has(p));
  const and = (cmd: string, add: string) => (extra ? `${cmd} && ${add} ${extra}` : cmd);
  let install: string;
  if (lower.has('uv.lock')) install = and('uv sync --frozen --no-dev', 'uv pip install');
  else if (lower.has('poetry.lock')) install = and('poetry install --only main --no-root', 'pip install');
  else if (lower.has('pipfile')) install = and(lower.has('pipfile.lock') ? 'pipenv sync' : 'pipenv install --skip-lock', 'pip install');
  else if (requirements) install = `pip install -r ${lower.get(requirements)}${extra ? ` ${extra}` : ''}`;
  else if (lower.has('pyproject.toml')) install = `pip install -e .${extra ? ` ${extra}` : ''}`;
  else install = extra ? `pip install ${extra}` : '';

  return { framework, config: { install_command: install, start_command: start } };
}
