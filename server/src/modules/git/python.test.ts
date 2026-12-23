// Run: npx tsx src/modules/git/python.test.ts
import assert from 'node:assert/strict';
import { detectPython, pythonFilesToRead } from './python.js';
import { detectFrameworkFromFiles } from './githubService.js';

/** Detects from a repo given as path -> content, reading only the files the server would fetch. */
const detect = (repo: Record<string, string>) => {
  const paths = Object.keys(repo);
  const { framework, config } = detectPython(paths, Object.fromEntries(pythonFilesToRead(paths).map((p) => [p, repo[p]])));
  return [framework, config.install_command, config.start_command];
};
const FASTAPI = 'from fastapi import FastAPI\napp = FastAPI(title="x")\n';
const SERVE = 'uvicorn --host 0.0.0.0 --port $PORT';
const WSGI = 'gunicorn --bind 0.0.0.0:$PORT --workers 2';

// FastAPI: the server is added only when the project does not bring it.
assert.deepEqual(detect({ 'requirements.txt': 'fastapi==0.110.0\n', 'main.py': FASTAPI }), ['FastAPI', 'pip install -r requirements.txt uvicorn', `${SERVE} main:app`]);
assert.deepEqual(detect({ 'requirements.txt': 'fastapi\nuvicorn[standard]>=0.30\n', 'app/main.py': FASTAPI, 'app/__init__.py': '' }), ['FastAPI', 'pip install -r requirements.txt', `${SERVE} app.main:app`]);
assert.equal(detect({ 'requirements.txt': 'fastapi[standard]\n', 'main.py': FASTAPI })[1], 'pip install -r requirements.txt');
assert.equal(detect({ 'requirements.txt': '# uvicorn is installed elsewhere\nfastapi\n', 'main.py': FASTAPI })[1], 'pip install -r requirements.txt uvicorn', 'comments are not dependencies');
assert.equal(detect({ 'requirements.txt': 'fastapi\n', 'src/main.py': 'import fastapi\napi: fastapi.FastAPI = fastapi.FastAPI()\n' })[2], 'uvicorn --app-dir src --host 0.0.0.0 --port $PORT main:api');
assert.equal(detect({ 'requirements.txt': 'fastapi\n', 'main.py': 'def create_app():\n    app = FastAPI()\n    return app\n' })[2], `${SERVE} --factory main:create_app`);

// Flask
assert.deepEqual(detect({ 'requirements.txt': 'Flask==3.0\n', 'app.py': 'from flask import Flask\napp = Flask(__name__)\n' }), ['Flask', 'pip install -r requirements.txt gunicorn', `${WSGI} app:app`]);
assert.equal(detect({ 'requirements.txt': 'flask\ngunicorn\n', 'app/__init__.py': 'def create_app():\n    app = Flask(__name__)\n    return app\n' })[2], `${WSGI} 'app:create_app()'`);

// Django: also with settings split over several files.
const manage = (settings: string) => `os.environ.setdefault("DJANGO_SETTINGS_MODULE", "${settings}")`;
assert.deepEqual(detect({ 'requirements.txt': 'Django==5.0\n', 'manage.py': manage('mysite.settings'), 'mysite/wsgi.py': '' }), ['Django', 'pip install -r requirements.txt gunicorn', `${WSGI} mysite.wsgi:application`]);
assert.equal(detect({ 'requirements.txt': 'django\n', 'manage.py': manage('config.settings.local'), 'blog/wsgi.py': '', 'config/wsgi.py': '' })[2], `${WSGI} config.wsgi:application`);
assert.equal(detect({ 'requirements.txt': 'django\n', 'manage.py': '' })[2], '', 'no wsgi.py: the user is asked');

// Lockfiles
const PROJECT = '[project]\ndependencies = ["fastapi>=0.110"]\n';
assert.equal(detect({ 'uv.lock': '', 'pyproject.toml': PROJECT, 'main.py': FASTAPI })[1], 'uv sync --frozen --no-dev && uv pip install uvicorn');
assert.equal(detect({ 'uv.lock': '', 'requirements.txt': 'fastapi\nuvicorn\n', 'main.py': FASTAPI })[1], 'uv sync --frozen --no-dev');
assert.equal(detect({ 'poetry.lock': '', 'pyproject.toml': '[tool.poetry.dependencies]\nfastapi = "*"\nuvicorn = "*"\n', 'main.py': FASTAPI })[1], 'poetry install --only main --no-root');
assert.equal(detect({ Pipfile: '[packages]\nfastapi = "*"\n', 'Pipfile.lock': '{}', 'main.py': FASTAPI })[1], 'pipenv sync && pip install uvicorn');
assert.equal(detect({ Pipfile: '[packages]\nflask = "*"\ngunicorn = "*"\n' })[1], 'pipenv install --skip-lock');
assert.equal(detect({ 'pyproject.toml': PROJECT })[1], 'pip install -e .');

// Plain scripts, and nothing to start from.
assert.deepEqual(detect({ 'main.py': 'print(1)\n' }), ['Python', '', 'python main.py']);
assert.deepEqual(detect({ 'requirements.txt': 'requests\n', 'bot.py': '' }), ['Python', 'pip install -r requirements.txt', '']);
assert.equal(detect({ 'requirements.txt': 'fastapi\n', 'odd/place.py': FASTAPI })[2], '', 'an app in an unusual file is not guessed');

const viaServer = detectFrameworkFromFiles(['requirements.txt', 'manage.py'], null, null, null, null, [], {
  paths: ['requirements.txt', 'manage.py', 'shop/wsgi.py'],
  sources: { 'requirements.txt': 'django', 'manage.py': manage('shop.settings') }
});
assert.equal(viaServer.detected_engine, 'native_python');
assert.equal(viaServer.suggested_config.start_command, `${WSGI} shop.wsgi:application`);
assert.equal(detectFrameworkFromFiles(['uv.lock'], null, null).detected_engine, 'native_python');
console.log('python detection ok');
