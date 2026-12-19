#!/usr/bin/env bash
# Installs or updates Alfred on Debian or Ubuntu, such as a Proxmox LXC.
# Run it as root from a copy of the repository:
#   git clone <repository address> /opt/alfred
#   cd /opt/alfred && ./deploy/install.sh
# Running it again after `git pull` updates Alfred and keeps your settings and data.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE=/etc/alfred/alfred.env
DATA_DIR=/var/lib/alfred
NODE_MAJOR=22

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root, for example: sudo $0" >&2
  exit 1
fi

# This script installs nothing itself: it checks for what Alfred needs and says what's missing.
missing=0
# The service runs as the alfred user, who can't see into home folders, so a system-wide
# Node.js is used over one from nvm in /root.
NODE="$(command -v node || true)"
for system_node in /usr/local/bin/node /usr/bin/node; do
  if [ -x "$system_node" ]; then NODE="$system_node"; fi
done
if [ -z "$NODE" ] || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt "$NODE_MAJOR" ]; then
  echo "Alfred needs Node.js $NODE_MAJOR or newer: https://nodejs.org/en/download" >&2
  missing=1
fi
case "$NODE" in
  /root/* | /home/*)
    echo "Alfred needs Node.js installed for the whole system. The one at $NODE is in a home" >&2
    echo "folder, which the alfred service can't use (nvm installs it there)." >&2
    missing=1
    ;;
esac
if ! command -v pnpm >/dev/null; then
  echo "Alfred needs pnpm: https://pnpm.io/installation" >&2
  missing=1
fi
if ! command -v curl >/dev/null; then
  echo "Alfred needs curl: apt-get install -y curl" >&2
  missing=1
fi
if [ "$missing" -eq 1 ]; then
  echo "Install what's missing, then run this script again. docs/setup.md shows how." >&2
  exit 1
fi

echo "==> Building Alfred in $APP_DIR"
cd "$APP_DIR"
pnpm install --frozen-lockfile
pnpm build

echo "==> Setting up the alfred user, settings and data folder"
id alfred >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin alfred
install -d -o alfred -g alfred -m 700 "$DATA_DIR"
install -d -m 755 /etc/alfred
if [ ! -f "$ENV_FILE" ]; then
  address="$(hostname -I | awk '{print $1}')"
  sed "s|^PUBLIC_URL=.*|PUBLIC_URL=http://${address}:4111|" deploy/alfred.env.example >"$ENV_FILE"
  echo "    Wrote $ENV_FILE"
fi
chown root:alfred "$ENV_FILE"
chmod 640 "$ENV_FILE"

echo "==> Starting Alfred"
sed -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@NODE@|$NODE|g" deploy/alfred.service >/etc/systemd/system/alfred.service
sed -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@NODE@|$NODE|g" deploy/alfred-cli.sh >/usr/local/bin/alfred
chmod 755 /usr/local/bin/alfred
systemctl daemon-reload
systemctl enable alfred >/dev/null 2>&1
systemctl restart alfred

port="$(sed -n 's/^PORT=//p' "$ENV_FILE")"
url="$(sed -n 's/^PUBLIC_URL=//p' "$ENV_FILE")"
for _ in $(seq 1 30); do
  curl -fsS "http://127.0.0.1:${port:-4111}/api/health" >/dev/null 2>&1 && break
  sleep 1
done
if ! curl -fsS "http://127.0.0.1:${port:-4111}/api/health" >/dev/null 2>&1; then
  echo "Alfred didn't start. See what it said with: journalctl -u alfred -n 50" >&2
  exit 1
fi

echo
echo "Alfred is running. Open ${url:-http://localhost:${port:-4111}}"
if [ -f "$DATA_DIR/setup-code" ]; then
  echo "First-time setup code: $(cat "$DATA_DIR/setup-code")"
fi
echo "Settings live in $ENV_FILE. After changing them: systemctl restart alfred"
echo "Forgot the password? Run: alfred set-password"
