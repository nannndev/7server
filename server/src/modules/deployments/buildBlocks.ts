import { sq } from '../../databases/shell.js';
import { DeploySpec } from './types.js';
import { jsInstallBlock, parseJsInstall } from './jsInstall.js';
import { withPythonEnv } from './python.js';

export function buildInstallBlock(s: DeploySpec): string {
  const cmd = s.installCmd.trim();
  const js = parseJsInstall(cmd);
  if (js) return jsInstallBlock(s, js);
  const echoed = cmd.replace(/[\\"$`]/g, '\\$&');
  return `echo "$ ${echoed}"
run_step ${sq(cmd)}`;
}

export function buildCompileBlock(s: DeploySpec, appDir: string): string {
  const cmd = s.buildCmd.trim();
  const echoed = cmd.replace(/[\\"$`]/g, '\\$&');
  return `export PATH="$PWD/node_modules/.bin:${sq(appDir)}/node_modules/.bin:$PATH"
echo "$ ${echoed}"
run_step ${sq(withPythonEnv(s, cmd))}`;
}

