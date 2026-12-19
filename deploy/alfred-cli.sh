#!/bin/sh
# Alfred's command line on an install.sh machine, run as the alfred user with Alfred's settings:
#   alfred set-password      alfred logout-everywhere      alfred help
set -a
# shellcheck source=/dev/null
. /etc/alfred/alfred.env
set +a
cd @APP_DIR@/apps/server && exec runuser -u alfred -- @NODE@ dist/cli.js "$@"
