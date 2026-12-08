#!/usr/bin/env bash
# Publish the GitHub wiki. GitHub makes a wiki only once its first page is saved in the browser.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sha="$(git -C "$root" rev-parse --short HEAD)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
if ! git clone --quiet https://github.com/CodeMusic/the-tiiny-daemons.wiki.git "$tmp/wiki" 2>/dev/null; then
  echo "Save the wiki's first page first: https://github.com/CodeMusic/the-tiiny-daemons/wiki" >&2; exit 1
fi
mkdir "$tmp/src"; git -C "$root" archive HEAD | tar -x -C "$tmp/src"   # what is committed, nothing else
python3 "$tmp/src/wiki/build.py" "$tmp/wiki"
cd "$tmp/wiki"; git add -A
if git diff --cached --quiet; then echo "The wiki already matches $sha."; exit 0; fi
git commit --quiet -m "Wiki: from $sha"; git push --quiet
echo "Published the wiki from $sha."
