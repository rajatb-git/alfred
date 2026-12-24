#!/usr/bin/env bash
# Installs what was merged to main since the last time, and goes back if it doesn't start.
# alfred-update.timer runs this every ten minutes once `install.sh --auto-update` has turned it on.
set -euo pipefail

# In a function, as git changes this file while it runs.
main() {
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  # The new version that didn't work, so it isn't tried again until there's another.
  local failed_file=.git/alfred-failed-update
  local old new title version

  if [ "$(git rev-parse --abbrev-ref HEAD)" != main ]; then
    echo "Not updating: this copy is on another branch. To go back: git switch main" >&2
    exit 1
  fi
  git fetch --quiet origin main
  old="$(git rev-parse HEAD)"
  new="$(git rev-parse origin/main)"
  [ "$old" != "$new" ] || exit 0
  [ "$new" != "$(cat "$failed_file" 2>/dev/null)" ] || exit 0
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "Not updating: files here were changed by hand. See them with: git status" >&2
    exit 1
  fi

  # What a merge is about is on the line after "Merge pull request".
  title="$(git log -1 --format=%b origin/main | head -n 1)"
  [ -n "$title" ] || title="$(git log -1 --format=%s origin/main)"
  echo "==> Updating to ${new:0:7}: $title"
  git merge --quiet --ff-only origin/main
  if ./deploy/install.sh; then
    # Settings, About shows the same number, with what changed.
    version="$(curl -fsS "http://127.0.0.1:$(sed -n 's/^PORT=//p' /etc/alfred/alfred.env)/api/health" | sed 's/.*"version":"\([^"]*\)".*/\1/' || true)"
    alfred notify "Alfred was updated to $version" "$title" || true
    exit 0
  fi

  echo "==> That didn't work. Going back to ${old:0:7}" >&2
  echo "$new" >"$failed_file"
  git reset --quiet --hard "$old"
  ./deploy/install.sh
  alfred notify "Alfred couldn't update" "Still on the version before \"$title\". To see why: journalctl -u alfred-update" || true
  exit 1
}

main "$@"
