#!/bin/sh
# Starts as root only to make sure the app can write to /data (the project's ./data folder): if Docker created
# that folder itself it belongs to root. Then runs the app as the unprivileged `node` user.
set -e
if [ "$(id -u)" = 0 ]; then
  mkdir -p /data
  if ! setpriv --reuid=node --regid=node --init-groups test -w /data; then
    chown -R node:node /data
  fi
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
