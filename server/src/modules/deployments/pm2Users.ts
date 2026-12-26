/**
 * Bash functions for PM2 with more than one user. PM2 keeps a daemon and a process list per home folder. Deploys run as
 * root through "sudo -E", which keeps $HOME of the SSH user, so a plain "pm2" there would start a root daemon inside that
 * user's ~/.pm2 and lock the user out of it. Always go through pm2_as.
 */
export const pm2Functions = `# Whose PM2 runs the apps: the user behind sudo, or "self", the user running this script.
PM2_USER=self
if [ "$(id -u)" = 0 ] && [ -n "$SUDO_USER" ] && [ "$SUDO_USER" != root ]; then PM2_USER=$SUDO_USER; fi
# PM2 is shared by all apps, so it never runs on the Node.js version of one of them.
PM2_PATH=$PATH
user_home() { getent passwd "$1" | cut -d: -f6; }
pm2_as() {
  local u=$1; shift
  if [ "$PM2_USER" = self ]; then env "PATH=$PM2_PATH" pm2 "$@"
  elif [ "$u" = self ]; then env -u PM2_HOME "PATH=$PM2_PATH" "HOME=$(user_home root)" pm2 "$@"
  else sudo -u "$u" -H env -u PM2_HOME "PATH=$PM2_PATH" pm2 "$@"; fi
}
# Older versions could also start an app in root's PM2. Asking would start root's daemon, so only when it runs.
pm2_users() {
  if [ "$PM2_USER" != self ] && kill -0 "$(cat "$(user_home root)/.pm2/pm2.pid" 2>/dev/null)" 2>/dev/null; then echo self; fi
  echo "$PM2_USER"
}
# Gives ~/.pm2 back to its user when root wrote in it. That also lets the user control a daemon that root started there.
pm2_own_home() {
  [ "$PM2_USER" != self ] || return 0
  local d
  d=$(user_home "$PM2_USER")/.pm2
  [ -d "$d" ] && [ ! -L "$d" ] || return 0
  if [ -n "$(find "$d" -xdev ! -user "$PM2_USER" -print -quit 2>/dev/null)" ]; then chown -hR "$PM2_USER:" "$d" || true; fi
}`;

/** Bash functions for the end of a deploy. */
export const pm2BootFunctions = `# A daemon that root started for this user is replaced once no other app runs in it.
pm2_drop_root_daemon() {
  [ "$PM2_USER" != self ] || return 0
  local pid
  pid=$(cat "$(user_home "$PM2_USER")/.pm2/pm2.pid" 2>/dev/null) || return 0
  [ -n "$pid" ] && [ "$(stat -c %u "/proc/$pid" 2>/dev/null)" = 0 ] && grep -qa 'God Daemon' "/proc/$pid/cmdline" || return 0
  if [ "$(pm2_as "$PM2_USER" jlist 2>/dev/null | tail -n 1)" = '[]' ]; then
    pm2_as "$PM2_USER" kill >/dev/null 2>&1 || true
  else
    echo "Note: an earlier deploy started PM2 of $PM2_USER as root. Its apps run as root until the next reboot, then as $PM2_USER."
  fi
}
# <user> <home>: the service is enabled, reads this user's list, and its pm2 still exists.
pm2_boot_ready() {
  local unit bin
  systemctl is-enabled --quiet "pm2-$1" 2>/dev/null || return 1
  unit=$(systemctl cat "pm2-$1" 2>/dev/null) || return 1
  grep -qxF "Environment=PM2_HOME=$2/.pm2" <<< "$unit" || return 1
  bin=$(sed -n 's/^ExecStart=\\([^ ]*\\) .*/\\1/p' <<< "$unit" | head -n 1)
  [ -x "$bin" ]
}
# Makes the saved list come back after a reboot, or says why it won't.
pm2_boot() {
  local user=$PM2_USER home out="" root_dump
  [ "$user" != self ] || user=$(id -un)
  home=$(user_home "$user")
  pm2_as "$PM2_USER" save >/dev/null 2>&1 || echo "Warning: PM2 could not save its process list (pm2 save), so $APP_NAME may not start after a reboot."
  pm2_own_home
  # The app moved from root's PM2 to this user's: root's saved list would start a second copy on boot.
  root_dump=$(user_home root)/.pm2/dump.pm2
  if [ "$PM2_USER" != self ] && [ "$(pm2_users | head -n 1)" = self ] && grep -qsF "\\"name\\": \\"$APP_NAME\\"" "$root_dump"; then
    pm2_as self save --force >/dev/null 2>&1 || true
  fi
  if [ ! -d /run/systemd/system ]; then
    echo "Warning: this server does not use systemd, so PM2 apps do not start after a reboot."
    return 0
  fi
  if ! pm2_boot_ready "$user" "$home"; then
    if [ "$(id -u)" = 0 ]; then
      out=$(env -u PM2_HOME "PATH=$PM2_PATH" "HOME=$(user_home root)" pm2 startup systemd -u "$user" --hp "$home" 2>&1) || true
    fi
    if ! pm2_boot_ready "$user" "$home"; then
      [ -z "$out" ] || tail -n 5 <<< "$out"
      echo "Warning: PM2 is not set to start on boot, so $APP_NAME stays down after a reboot. Run this on the server:"
      echo "  sudo env PATH=\\$PATH pm2 startup systemd -u $user --hp $home"
      return 0
    fi
  fi
  echo "PM2: starts on boot (service pm2-$user)"
}`;
