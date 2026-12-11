#!/usr/bin/env bash
set -u
bad=$(grep -noE 'game\.html\?game=/[^"]*/game"' index.html || true)
if [ -n "$bad" ]; then
  echo "home links open a game path with no .html, which answers 404 on nginx:"
  echo "$bad"
  exit 1
fi
echo "ok: no home link opens a /game path without .html"
