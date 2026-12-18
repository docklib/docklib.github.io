#!/usr/bin/env bash
set -u
conf="${1:-nginx.conf}"
if ! grep -qE '^[[:space:]]*absolute_redirect[[:space:]]+off;' "$conf"; then
  echo "$conf: absolute_redirect off; is missing, so directory redirects go to http://"
  exit 1
fi
echo "ok: $conf sends relative redirects"
