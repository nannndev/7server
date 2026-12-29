// Every error the dashboard can show in the user's language: a stable code and its English text.
// The client translates the code ('error.<code>' in client/src/shared/i18n). The English text is for
// scripts, logs and older clients. The client's i18n test keeps both lists the same.
export const MESSAGES = {
  // Sign-in and access
  AUTH_REQUIRED: 'Sign in first.',
  SESSION_EXPIRED: 'Your session has ended. Sign in again.',
  INVALID_CREDENTIALS: 'Wrong username or password.',
  ACCOUNT_DISABLED: 'This account is turned off. Ask an admin to turn it on again.',
  RATE_LIMITED: 'Too many attempts. Try again in {seconds} seconds.',
  INVALID_2FA: 'This code is wrong or has expired. Try the newest code, or a recovery code.',
  MFA_EXPIRED: 'Entering the code took too long. Sign in again.',
  MFA_BROKEN: 'The two-factor setup of this account cannot be read. Ask an admin for help.',
  PERMISSION_DENIED: 'Your role does not allow this. It needs the permission {permission}.',
  SERVER_NOT_ALLOWED: 'Your account has no access to this server.',
  SERVER_NOT_FOUND: 'Server not found.',
  CONNECTION_NOT_FOUND: 'Database connection not found.',
  CSRF_BLOCKED: 'This request was blocked because it did not come from the address of this dashboard. Behind a proxy, set ALLOWED_ORIGINS.',

  // First start
  SETUP_DONE: 'The admin account was already created. Reload the page to sign in.',
  SETUP_CODE_WRONG: 'Wrong setup code. 7Server prints a new one each time it starts, so use the latest.',
  USERNAME_INVALID: 'The username needs 2 to 32 letters, digits, dots, dashes or underscores, starting with a letter or digit.',

  // Users
  PASSWORD_TOO_SHORT: 'The password needs at least {min} characters.',
  PASSWORD_WRONG: 'Your current password is wrong.',
  USER_FIELDS_REQUIRED: 'Fill in the username, password and role.',
  USERNAME_TAKEN: 'The username "{username}" is already in use.',
  USER_NOT_FOUND: 'User not found.',
  USER_IS_YOU: 'You cannot delete your own account.',
  USER_IS_MAIN_ADMIN: 'The main admin account cannot be deleted.',
  TOTP_NOT_STARTED: 'Start the two-factor setup again.',
  TOTP_CODE_WRONG: 'Wrong code. Check that the time on your phone is right.',
  SESSION_NOT_FOUND: 'This session has already ended.',
  SESSION_NOT_YOURS: 'You can only end your own sessions.',

  // Git
  GITHUB_CLIENT_MISSING: 'The GitHub Client ID and Secret are not set. Add them on the Integrations page.',
  GITHUB_TOKEN_REQUIRED: 'Enter a personal access token.',
  GITHUB_NOT_CONNECTED: 'No GitHub account is connected. Connect one on the Integrations page.',
  GITHUB_TOKEN_UNREADABLE: 'The saved GitHub token cannot be read. Connect the GitHub account again.',
  GITHUB_TOKEN_REJECTED: 'GitHub rejected the token. Connect the GitHub account again with a valid token.',
  GITHUB_UNREACHABLE: 'GitHub could not be reached: {detail}',
  GITHUB_NOT_VISIBLE: 'GitHub cannot find {repo}, or the connected account may not see it.',
  GITHUB_FAILED: 'GitHub answered with an error: {detail}',
  GITHUB_HOOK_DENIED: 'The connected GitHub account may not manage the webhooks of {repo}. It needs admin access to the repository and a token with the admin:repo_hook scope (fine-grained tokens: Webhooks, read and write). {detail}',
  GITHUB_HOOK_FAILED: 'GitHub did not accept the webhook: {detail}',
  GITHUB_REPO_REQUIRED: 'Choose a repository and a branch.',
  GIT_ACCOUNT_NOT_FOUND: 'This Git account is no longer connected.',

  // Firewall
  FIREWALL_SUDO: 'Could not run ufw: sudo needs a password. Save it in Edit server → Sudo password.',
  FIREWALL_EXIT: 'ufw failed (exit {exit}).',
  FIREWALL_NOT_INSTALLED: 'UFW is not installed on this server.',
  FIREWALL_UNREADABLE: 'Could not read the UFW status: {detail}',
  FIREWALL_ACTION: 'The action must be allow or deny.',
  FIREWALL_PORT: 'The port must be a number from 1 to 65535.',
  FIREWALL_PROTOCOL: 'The protocol must be tcp, udp or any.',
  FIREWALL_SOURCE: 'The source must be an IP address or a CIDR range.',
  FIREWALL_RULE_COUNT: 'Give 1 to {max} rules at a time.',
  FIREWALL_BLOCKS_SSH: 'Port {port} is the SSH port 7Server uses. Blocking it would cut the dashboard off from this server.',
  FIREWALL_RULE_NOT_FOUND: 'Rule #{rule} does not exist.',
  FIREWALL_LAST_SSH_RULE: 'Rule #{rule} is the only one that allows SSH on port {port}. Add another allow rule for that port first.',
  FIREWALL_RULE_BLOCKS_SSH: 'Remove this rule first, it blocks SSH port {port}: {rule}',
  FIREWALL_REVERTED: 'The change was undone: with it, 7Server could no longer log in to this server over SSH. The previous rules are back.',
  FIREWALL_NOT_REVERTED: 'With this change, 7Server can no longer log in to this server over SSH, and it could not check that the change was undone. Look at the server through the console of your provider.',

  // Monitoring
  WEBHOOK_URL_INVALID: 'The webhook URL must be a full http:// or https:// address.',
  DISCORD_URL_INVALID: 'Not a Discord webhook URL. It starts with https://discord.com/api/webhooks/',
  TELEGRAM_FIELDS: 'Enter the bot token and the chat ID.',
  EMAIL_HOST: 'Enter the host name of the mail server, such as smtp.example.com.',
  EMAIL_PORT: 'The port must be a number between 1 and 65535.',
  EMAIL_ADDRESS: 'This is not a valid email address: {address}',
  EMAIL_TO: 'Enter 1 to {max} recipients.',
  EMAIL_PASSWORD: 'Enter the password for this username.',
  EMAIL_PASSWORD_AGAIN: 'The mail server changed. Enter its password again.',
  EMAIL_LOGIN: 'The mail server did not accept the username or password: {detail}',
  EMAIL_REFUSED: 'The mail server did not accept the message: {detail}',
  EMAIL_UNREACHABLE: 'The mail server could not be reached: {detail}',
  CHANNEL_NOT_FOUND: 'This channel no longer exists.',
  CHANNEL_LIMIT: 'You can have at most {max} channels.',
  CHANNEL_SERVERS: 'Pick at least one server.',
  NOTIFY_REFUSED: '{channel} did not accept the message: {detail}',
  NOTIFY_UNREACHABLE: '{channel} could not be reached: {detail}',
  MONITOR_EXISTS: 'This address is already monitored.',
  MONITOR_NOT_FOUND: 'This monitor no longer exists.',
  MONITOR_LIMIT: 'You can have at most {max} monitors.',
  MONITOR_ADDRESS_LONG: 'The address is too long.',
  MONITOR_HOST_PORT: 'Enter a host and a port, such as db.example.com:5432.',
  MONITOR_URL_INVALID: 'Enter a full http:// or https:// address.',
  MONITOR_URL_LOGIN: 'The URL must not contain a username or password.',
  MONITOR_TIMEOUT: 'The timeout must be between {min} and {max} seconds.',
  MONITOR_INTERVAL: 'The interval must be between {min} and {max} minutes.',
  MONITOR_STATUS: 'The expected status is not valid. Use for example 200, 2xx or 200-399, separated by commas.',
  MONITOR_KEYWORD_LONG: 'The keyword can have at most {max} characters.',
  STATUS_TITLE_REQUIRED: 'Enter a title.',

  // Findings about a repository, shown before a deploy. <code>_FIX says what to do about it.
  COMPAT_PHP_TITLE: 'PHP version too old',
  COMPAT_PHP_DEV_TITLE: 'Dev packages need a newer PHP',
  COMPAT_GO_TITLE: 'Go version too old',
  COMPAT_CGO_TITLE: 'SQLite driver needs CGO',
  COMPAT_NODE_TITLE: 'Node.js version too old',
  COMPAT_LOCALHOST_TITLE: 'Not reachable from outside the container',
  COMPAT_PYTHON_TITLE: 'Python version too old',
  COMPAT_JAVA_TITLE: 'Java version too old',
  COMPAT_NO_EXPOSE_TITLE: 'No port in the Dockerfile',
  COMPAT_NO_COPY_TITLE: 'App code is not in the image',
  COMPAT_PHP: 'The project needs PHP {required} or newer, but the Dockerfile uses PHP {provided}. composer install will refuse to run.',
  COMPAT_PHP_FIX: 'Change the base image in the Dockerfile to: FROM php:{required}-fpm-alpine',
  COMPAT_PHP_DEV: 'The project has dev packages that need a newer PHP (Pest or PHPUnit 12). Let Composer skip that check so they do not stop the build.',
  COMPAT_PHP_DEV_FIX: 'Use: composer install --no-dev --ignore-platform-req=php+ --optimize-autoloader',
  COMPAT_GO: 'go.mod asks for Go {required}, but the Dockerfile uses golang:{provided}, which is too old for it.',
  COMPAT_GO_FIX: 'Change the build image in the Dockerfile to: FROM golang:{required}-alpine',
  COMPAT_CGO: 'The project uses mattn/go-sqlite3, which needs CGO, but the Dockerfile turns CGO off (CGO_ENABLED=0). The build will fail.',
  COMPAT_CGO_FIX: 'Set CGO_ENABLED=1 and install build-base in Alpine, or use the driver modernc.org/sqlite.',
  COMPAT_NODE: 'The project needs Node.js {required} or newer{because}, but the Dockerfile uses node:{provided}.',
  COMPAT_NODE_FIX: 'Change the base image in the Dockerfile to: FROM node:{required}-alpine',
  COMPAT_LOCALHOST: 'The app listens on 127.0.0.1 / localhost, so nothing outside its container can reach it, not even Nginx.',
  COMPAT_LOCALHOST_FIX: 'Start it with: --host 0.0.0.0 --port $PORT',
  COMPAT_PYTHON: 'The project needs Python {required} or newer, but the Dockerfile uses python:{provided}.',
  COMPAT_PYTHON_FIX: 'Change the base image in the Dockerfile to: FROM python:{required}-slim',
  COMPAT_JAVA: 'The project is built for Java {required}, but the Dockerfile uses JDK {provided}.',
  COMPAT_JAVA_FIX: 'Change the base image in the Dockerfile to: FROM eclipse-temurin:{required}-jdk-alpine',
  COMPAT_NO_EXPOSE: 'The Dockerfile does not name a port with EXPOSE. Make sure the internal port in 7Server is right.',
  COMPAT_NO_EXPOSE_FIX: 'Add: EXPOSE 8080 (or the port of your app)',
  COMPAT_NO_COPY: 'The Dockerfile does not copy the app code into the image (no "COPY . /var/www/html"). 7Server mounts the code from the server instead.',
  COMPAT_NO_COPY_FIX: 'Add "COPY . /var/www/html" to the Dockerfile so the image contains the app.'
} as const;

export type MessageCode = keyof typeof MESSAGES;

/** The {names} in a text, so TypeScript notices a missing value. */
type NamesIn<S extends string> = S extends `${string}{${infer N}}${infer Rest}` ? N | NamesIn<Rest> : never;
export type VarsFor<C extends MessageCode> = [NamesIn<(typeof MESSAGES)[C]>] extends [never]
  ? []
  : [vars: Record<NamesIn<(typeof MESSAGES)[C]>, string | number>];

export const messageText = <C extends MessageCode>(code: C, ...[vars]: VarsFor<C>): string =>
  MESSAGES[code].replace(/\{(\w+)\}/g, (_, name) => String((vars as Record<string, unknown> | undefined)?.[name] ?? '')).trim();

/** HTTP status of the codes that are not a plain 400. Only the sign-in codes may use 401: it signs the user out. */
export const STATUS: Partial<Record<MessageCode, number>> = {
  AUTH_REQUIRED: 401, SESSION_EXPIRED: 401, INVALID_CREDENTIALS: 401, INVALID_2FA: 401, MFA_EXPIRED: 401, MFA_BROKEN: 401,
  ACCOUNT_DISABLED: 403, PERMISSION_DENIED: 403, SERVER_NOT_ALLOWED: 403, CSRF_BLOCKED: 403, SETUP_CODE_WRONG: 403, SESSION_NOT_YOURS: 403,
  SERVER_NOT_FOUND: 404, CONNECTION_NOT_FOUND: 404, USER_NOT_FOUND: 404, SESSION_NOT_FOUND: 404, GIT_ACCOUNT_NOT_FOUND: 404, MONITOR_NOT_FOUND: 404, CHANNEL_NOT_FOUND: 404,
  SETUP_DONE: 409, MONITOR_EXISTS: 409, FIREWALL_REVERTED: 409, FIREWALL_NOT_REVERTED: 409, RATE_LIMITED: 429
};
