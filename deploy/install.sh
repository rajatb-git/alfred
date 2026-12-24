#!/usr/bin/env bash
# Installs or updates Alfred on Debian or Ubuntu, such as a Proxmox LXC.
# Run it as root from a copy of the repository:
#   git clone <repository address> /opt/alfred
#   cd /opt/alfred && ./deploy/install.sh
# Running it again after `git pull` updates Alfred and keeps your settings and data.
# With --auto-update, Alfred also updates itself from then on, whenever main changes.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE=/etc/alfred/alfred.env
DATA_DIR=/var/lib/alfred
NODE_MAJOR=26

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root, for example: sudo $0" >&2
  exit 1
fi

# This script installs no packages: it checks for what Alfred needs and says what's missing.
missing=0
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt "$NODE_MAJOR" ]; then
  echo "Alfred needs Node.js $NODE_MAJOR or newer: https://nodejs.org/en/download" >&2
  missing=1
fi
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

# The service runs as the alfred user, who can't see into home folders, where nvm keeps
# Node.js. So it runs a copy of the Node.js this script found, made afresh on every run.
NODE=/usr/local/lib/alfred/node
echo "==> Copying Node.js $(node -v) to $NODE for the service"
install -D -m 755 "$(command -v node)" "$NODE"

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
sed -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@PATH@|$PATH|g" deploy/alfred-update.service >/etc/systemd/system/alfred-update.service
cp deploy/alfred-update.timer /etc/systemd/system/alfred-update.timer
systemctl daemon-reload
systemctl enable alfred >/dev/null 2>&1

port="$(sed -n 's/^PORT=//p' "$ENV_FILE")"
# A restart cuts off a reply that's being written, so it waits for those, up to ten minutes.
for _ in $(seq 1 120); do
  health="$(curl -fsS "http://127.0.0.1:${port:-4111}/api/health" 2>/dev/null || true)"
  [[ "$health" =~ \"writing\":[1-9] ]] || break
  echo "    Waiting for a reply to finish"
  sleep 5
done
systemctl restart alfred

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
if [ "${1:-}" = "--auto-update" ]; then
  systemctl enable --now alfred-update.timer
  echo "Alfred now updates itself when main changes. To stop that: systemctl disable --now alfred-update.timer"
fi
echo "Settings live in $ENV_FILE. After changing them: systemctl restart alfred"
echo "Forgot the password? Run: alfred set-password"
