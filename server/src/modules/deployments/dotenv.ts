// Reading and writing .env files. One .env is read by many parsers (dotenv, phpdotenv, Docker Compose, a shell), so
// values are written with the quoting all of them agree on. What the app finally receives does not depend on that:
// readEnvFunctions() reads the file on the server, without executing it, and passes the exact values on.
import { badRequest } from '../../http/errors.js';

const DOUBLE = /^"((?:\\[\s\S]|[^"\\])*)"/;
const SINGLE = /^'([^']*)'/;
const BACKTICK = /^`([^`]*)`/;
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', $: '$', '`': '`' };

const unescape = (v: string) => v.replace(/\\([\s\S])/g, (all, c) => ESCAPES[c] ?? all);

/** A value typed with quotes around it means its content, as it does in a .env file. */
export function unquoteEnvValue(val: string): string {
  const v = val.trim();
  const double = DOUBLE.exec(v);
  if (double?.[0].length === v.length) return unescape(double[1]);
  const single = SINGLE.exec(v);
  return single?.[0].length === v.length ? single[1] : val;
}

/** ${NAME} is a reference when `keys` has that name (Laravel: MAIL_FROM_NAME="${APP_NAME}"). Any other $ is literal. */
export function formatDotenvValue(val: string, keys: ReadonlySet<string> = new Set()): string {
  const v = unquoteEnvValue(val).replace(/\r\n?/g, '\n');
  if (/^[\w./:@%+,=-]*$/.test(v)) return v;
  const refs = [...v.matchAll(/\$\{([A-Za-z_]\w*)\}/g)].some((m) => keys.has(m[1]));
  if (!/["$`\\]/.test(v)) return `"${v}"`;
  if (!refs && !/['\n]|\\$/.test(v)) return `'${v}'`;
  const escaped = v.replace(/["\\]/g, '\\$&').replace(/\$(?:\{([A-Za-z_]\w*)\})?/g, (all, name) => (name && keys.has(name) ? all : `\\${all}`));
  return `"${escaped}"`;
}

/** The variables of a .env file. Keep in step with client/src/features/deployments/lib/dotenv.ts and the shell version below. */
export function parseDotenv(text: string): Array<{ key: string; value: string }> {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const vars = new Map<string, string>();
  const head = /^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=/gm;
  for (let m = head.exec(src); m; m = head.exec(src)) {
    const rest = src.slice(head.lastIndex);
    const line = rest.split('\n', 1)[0];
    const quoted = rest.slice(line.length - line.trimStart().length);
    let value = line.replace(/\s#.*$/, '').trim();
    let end = line.length;
    if (/^["'`]/.test(quoted)) {
      const q = DOUBLE.exec(quoted) || SINGLE.exec(quoted) || BACKTICK.exec(quoted);
      if (!q) throw badRequest(`.env line ${src.slice(0, m.index).split('\n').length}: the quote of ${m[1]} is not closed`);
      value = quoted[0] === '"' ? unescape(q[1]) : q[1];
      end = rest.length - quoted.length + q[0].length;
    }
    // Still wrapped in quotes after parsing: they belong to the value, so they need a pair around them.
    vars.set(m[1], unquoteEnvValue(value) === value ? value : `"${value.replace(/["\\]/g, '\\$&')}"`);
    const next = src.indexOf('\n', head.lastIndex + end);
    if (next < 0) break;
    head.lastIndex = next + 1;
  }
  return [...vars].map(([key, value]) => ({ key, value }));
}

/**
 * Bash functions. _7s_read_env <file> fills _7S_KEYS (in order), _7S_ENV (values) and _7S_RAW (the original text), and
 * fails with a message on a file it cannot read. _7s_export_env exports the result. Names are prefixed because a variable
 * of the app could otherwise overwrite one of ours.
 */
export const readEnvFunctions = `# Decodes \\ escapes (when $2 is 1) and \${NAME} of variables read before; anything else stays as it is.
_7s_env_text() {
  local s=$1 re='^([^\\$]*)([\\$])(.*)$' ref='^\\{([A-Za-z_][A-Za-z0-9_]*)\\}(.*)$'
  _7S_OUT=
  while [[ $s =~ $re ]]; do
    _7S_OUT+=\${BASH_REMATCH[1]}
    s=\${BASH_REMATCH[3]}
    if [[ \${BASH_REMATCH[2]} == '$' ]]; then
      if [[ $s =~ $ref && -n \${_7S_ENV[\${BASH_REMATCH[1]}]+set} ]]; then
        _7S_OUT+=\${_7S_ENV[\${BASH_REMATCH[1]}]}
        s=\${BASH_REMATCH[2]}
      else
        _7S_OUT+='$'
      fi
    elif [[ $2 == 1 ]]; then
      case \${s:0:1} in
        n) _7S_OUT+=$'\\n' ;;
        r) _7S_OUT+=$'\\r' ;;
        t) _7S_OUT+=$'\\t' ;;
        '"' | '$' | '\`' | '\\') _7S_OUT+=\${s:0:1} ;;
        *) _7S_OUT+="\\\\\${s:0:1}" ;;
      esac
      s=\${s:1}
    else
      _7S_OUT+='\\'
    fi
  done
  _7S_OUT+=$s
}
_7s_read_env() {
  local LC_ALL=C line rest key raw re q start n=0
  local head='^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$'
  _7S_KEYS=()
  declare -gA _7S_ENV=() _7S_RAW=()
  [ -r "$1" ] || { echo "$1 cannot be read"; return 1; }
  while IFS= read -r line || [[ -n $line ]]; do
    n=$((n + 1))
    [[ \${line%$'\\r'} =~ $head ]] || continue
    key=\${BASH_REMATCH[2]} rest=\${BASH_REMATCH[3]} raw=\${line%$'\\r'} start=$n
    q=\${rest#"\${rest%%[![:space:]]*}"}
    case \${q:0:1} in
      '"') re='^[[:space:]]*"(([^"\\]|\\\\.)*)"' ;;
      "'") re="^[[:space:]]*'([^']*)'" ;;
      '\`') re='^[[:space:]]*\`([^\`]*)\`' ;;
      *) re= ;;
    esac
    if [[ -n $re ]]; then
      until [[ $rest =~ $re ]]; do
        IFS= read -r line || [[ -n $line ]] || { echo "$1 line $start: the quote of $key is not closed"; return 1; }
        n=$((n + 1))
        rest+=$'\\n'\${line%$'\\r'} raw+=$'\\n'\${line%$'\\r'}
      done
      _7S_OUT=\${BASH_REMATCH[1]}
      if [[ \${q:0:1} == '"' ]]; then _7s_env_text "$_7S_OUT" 1; fi
    else
      re='^(.*)[[:space:]]#.*$'
      while [[ $rest =~ $re ]]; do rest=\${BASH_REMATCH[1]}; done
      rest=\${rest#"\${rest%%[![:space:]]*}"}
      _7s_env_text "\${rest%"\${rest##*[![:space:]]}"}" 0
    fi
    [[ -n \${_7S_ENV[$key]+set} ]] || _7S_KEYS+=("$key")
    _7S_ENV[$key]=$_7S_OUT
    _7S_RAW[$key]=$raw
  done < "$1"
}
_7s_export_env() {
  for _7S_K in "\${_7S_KEYS[@]}"; do export "$_7S_K=\${_7S_ENV[$_7S_K]}" || true; done
}`;

/** Bash that writes .7server-env.sh in the current folder. */
export const envLoaderFile = `# Loads .env without executing it. Also sourced by the restart and build actions of the Apps tab.
cat > .7server-env.sh <<'EOF_7SERVER_ENV'
${readEnvFunctions}
[ ! -e .env ] || { _7s_read_env .env && _7s_export_env; } || return 1
# The package manager version this app was installed with.
[ ! -f .7server-path.sh ] || . ./.7server-path.sh
EOF_7SERVER_ENV`;
