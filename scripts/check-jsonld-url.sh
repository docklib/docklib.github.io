#!/usr/bin/env bash
set -u
base="https://sz-games.com/"
bad=0
while read -r page; do
  file="${page#"$base"}"
  [ -z "$file" ] && file="index.html"
  [ -f "$file" ] || continue
  while read -r url; do
    path="${url#"$base"}"
    [ -z "$path" ] && path="index.html"
    if [ ! -f "$path" ]; then
      echo "$file: JSON-LD url has no file: $url"
      bad=1
    fi
  done < <(grep -oE '"url": *"https://sz-games\.com/[^"]*"' "$file" | grep -oE 'https://[^"]*')
done < <(grep -oE '<loc>[^<]+</loc>' sitemap.xml | sed -E 's#</?loc>##g')
if [ "$bad" -ne 0 ]; then
  exit 1
fi
echo "ok: every JSON-LD url on a sitemap page points to a file"
