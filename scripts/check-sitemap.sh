#!/usr/bin/env bash
set -u
base="https://sz-games.com/"
bad=0
count=0
while read -r url; do
  count=$((count + 1))
  path="${url#"$base"}"
  [ -z "$path" ] && path="index.html"
  if [ ! -f "$path" ]; then
    echo "sitemap URL has no file: $url"
    bad=1
    continue
  fi
  if grep -qiE '<meta[^>]*name="robots"[^>]*noindex' "$path"; then
    echo "sitemap URL is noindex: $url"
    bad=1
  fi
  canon=$(grep -oiE '<link[^>]*rel="canonical"[^>]*>' "$path" | grep -oE 'href="[^"]*"' | head -n 1 | cut -d'"' -f2)
  if [ "$canon" != "$url" ]; then
    echo "sitemap URL is not its own canonical: $url (canonical: ${canon:-none})"
    bad=1
  fi
done < <(grep -oE '<loc>[^<]+</loc>' sitemap.xml | sed -E 's#</?loc>##g')
if [ "$count" -eq 0 ]; then
  echo "sitemap.xml has no URLs"
  exit 1
fi
if [ "$bad" -ne 0 ]; then
  exit 1
fi
echo "all $count sitemap URLs are indexable and self-canonical"
