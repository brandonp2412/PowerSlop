#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/wattsnipe"
mkdir -p reports data/incoming
# A second invocation must not race imports or publish over an active refresh.
exec 9>data/report.lock
if ! flock -n 9; then
  echo "Wattsnipe refresh already running; skipping" >&2
  exit 0
fi
browser_pid=
browser_profile=
public_cdp="${WATTSNIPE_CDP:-http://127.0.0.1:9223}"
out=
cleanup() {
  if [[ -n "$browser_pid" ]]; then
    kill "$browser_pid" 2>/dev/null || true
    wait "$browser_pid" 2>/dev/null || true
  fi
  # Brave's child processes can still be writing just after the parent exits. A
  # leftover temporary profile must not fail a finished report.
  if [[ -n "$browser_profile" ]]; then
    rm -rf -- "$browser_profile" 2>/dev/null ||
      { sleep 2; rm -rf -- "$browser_profile" || true; }
  fi
  if [[ -n "$out" ]]; then rm -f -- "$out"; fi
}
trap cleanup EXIT
if [[ -n "${WATTSNIPE_REFRESH_BRAVE:-}" ]]; then
  mkdir -p "$HOME/slop/wattsnipe"
  browser_profile=$(mktemp -d "$HOME/slop/wattsnipe/refresh-brave.XXXXXX")
  # The default headless window is small enough to get cut-down page layouts.
  "$WATTSNIPE_REFRESH_BRAVE" --headless --no-first-run --disable-dev-shm-usage \
    --window-size=1920,1080 \
    --remote-debugging-address=127.0.0.1 --remote-debugging-port=0 \
    --user-data-dir="$browser_profile" about:blank > reports/refresh-browser.log 2>&1 &
  browser_pid=$!
  for ((attempt=0; attempt<50; attempt++)); do
    if [[ -s "$browser_profile/DevToolsActivePort" ]]; then break; fi
    if ! kill -0 "$browser_pid" 2>/dev/null; then break; fi
    sleep .2
  done
  if [[ -s "$browser_profile/DevToolsActivePort" ]] &&
      read -r port < "$browser_profile/DevToolsActivePort" &&
      [[ "$port" =~ ^[0-9]+$ ]]; then
    public_cdp="http://127.0.0.1:$port"
  else
    echo 'Scheduled Brave startup failed; see reports/refresh-browser.log' >&2
    exit 1
  fi
fi
# Bills already imported are kept, so a failed import must not stop the report.
./bin/wattsnipe bills || echo 'Bill import failed; using bills already imported' >&2
if ! ./bin/wattsnipe incoming > reports/incoming-files.txt; then
  echo 'Mailbox scan failed; processing previously archived attachments' >&2
fi
# Quote-by-request retailers get one request per household, then their emailed
# offers are archived by the mailbox scan above on the next run.
timeout 300 node quote-requests.mjs || echo 'Quote requests incomplete; see the output above' >&2
scripts/publish-replies.sh || echo 'Publishing emailed tariffs failed; the public data is unchanged' >&2
shopt -s nullglob
for file in data/incoming/*.eiep; do
  if [[ ! -f "$file.ok" ]]; then
    if ./bin/wattsnipe import-eiep "$file" > "$file.log.tmp" 2>&1; then
      mv "$file.log.tmp" "$file.log"
      touch "$file.ok"
    else
      mv "$file.log.tmp" "$file.log"
      printf 'EIEP file requires review: %s\n' "$(basename "$file")" >&2
    fi
  fi
done
shopt -u nullglob
./bin/wattsnipe convert-tariffs
# Refresh the user's existing Billy results and public retail price pages.
# Use a new comparison profile when the invoice or supplier changes.
WATTSNIPE_CDP="$public_cdp" timeout 210 node scripts/refresh-market.mjs || echo 'Market refresh failed. Keeping the previous evidence with its original source dates.' >&2
# Refresh provider evidence independently without initiating a switch.
WATTSNIPE_CDP="$public_cdp" timeout 150 node scripts/refresh-major-terms.mjs || echo "Public offer terms refresh incomplete" >&2
WATTSNIPE_CDP="$public_cdp" timeout 150 node scripts/refresh-remaining-nine.mjs || echo "Additional retailer refresh incomplete" >&2
WATTSNIPE_CDP="$public_cdp" timeout 150 node scripts/refresh-wholesale-six.mjs || echo "Wholesale retailer evidence refresh incomplete" >&2
WATTSNIPE_CDP="$public_cdp" timeout 150 node scripts/refresh-public-scraping-a.mjs || echo "Assigned public pricing scrape incomplete; previous evidence retained" >&2
# The daily timer uses an existing authenticated session for API refreshes
# and never starts an email login.
if [[ -f data/enable-meter-api ]]; then
  if timeout 180 node meter.mjs --full; then
    meter_csv="${WATTSNIPE_PRIVATE_DATA_DIR:-$HOME/slop/wattsnipe/meter-data}/powershop-half-hour.csv"
    if [[ -f "$meter_csv" ]] && ./bin/wattsnipe check-meter-manifest "${meter_csv%/*}/powershop-meter-manifest.json"; then
      ./bin/wattsnipe import-meter "$meter_csv" || echo 'Meter import needs review' >&2
    else
      echo 'Fresh actual half-hour export unavailable; no import performed' >&2
    fi
  else
    echo 'Portal data unavailable; existing meter history retained' >&2
  fi
fi
# The rate card is matched against the account's own Powershop agreement.
if grep -qiE '"CurrentRetailer": *"Powershop"' data/household.json; then
  WATTSNIPE_CDP="$public_cdp" timeout 120 node scripts/refresh-powershop-ratecard.mjs || echo "Powershop ratecard refresh incomplete" >&2
fi
out=$(mktemp reports/.report.XXXXXX)
./bin/wattsnipe report > "$out"
mv "$out" reports/latest.md
./bin/wattsnipe render-html
./bin/wattsnipe notify
