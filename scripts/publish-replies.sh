#!/usr/bin/env bash
# Publish tariff files that retailers sent to a personal mailbox. CI only reads
# the dedicated one. data/public-mailbox holds the address.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ -f data/public-mailbox ]] || exit 0
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
gh release download public-tariffs --pattern public-tariffs.sqlite --dir "$work/live"
result=$(./bin/powerslop public-pipeline import-mail "$(<data/public-mailbox)" "$work/live/public-tariffs.sqlite" "$work/public-tariffs.sqlite")
if [[ "$result" == changed ]]; then
  gh release upload public-tariffs "$work/public-tariffs.sqlite" --clobber
  gh workflow run pages.yml
fi
echo "Emailed tariffs: $result"
