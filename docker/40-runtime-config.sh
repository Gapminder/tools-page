#!/bin/sh
set -eu

fail() { printf '%s\n' "$1" >&2; exit 1; }

: "${SUPABASE_URL:?SUPABASE_URL is required}"
: "${SUPABASE_ANON_KEY:?SUPABASE_ANON_KEY is required}"
case "$SUPABASE_URL" in
  http://?*|https://?*) ;;
  *) fail "SUPABASE_URL must be an HTTP(S) URL" ;;
esac

# Everything written here is downloadable by the browser.
case "$SUPABASE_ANON_KEY" in
  sb_publishable_?*) ;;
  ey*)
    role=$(jq -nr --arg token "$SUPABASE_ANON_KEY" \
      '$token | split(".")[1] | gsub("-"; "+") | gsub("_"; "/") | @base64d | fromjson | .role' 2>/dev/null) \
      || fail "SUPABASE_ANON_KEY is not a valid public anon key"
    [ "$role" = "anon" ] || fail "Only an anon/publishable key may be exposed to browsers"
    ;;
  *) fail "Only an anon/publishable key may be exposed to browsers" ;;
esac

case "${VIZABI_APP:-}" in
  tools-page)
    : "${TOOLS_SITE:?TOOLS_SITE is required}"
    : "${VERKSTAD_URL:?VERKSTAD_URL is required}"
    case "$VERKSTAD_URL" in
      http://?*|https://?*) ;;
      *) fail "VERKSTAD_URL must be an HTTP(S) URL" ;;
    esac
    ;;
  verkstad) ;;
  *) fail "VIZABI_APP must be tools-page or verkstad" ;;
esac

target=${RUNTIME_CONFIG_PATH:-/usr/share/nginx/html/runtime-config.js}
temporary="${target}.tmp"
trap 'rm -f "$temporary"' EXIT HUP INT TERM
printf 'window.VIZABI_CONFIG = ' > "$temporary"
jq -cn \
  --arg url "$SUPABASE_URL" \
  --arg key "$SUPABASE_ANON_KEY" \
  --arg app "$VIZABI_APP" \
  --arg site "${TOOLS_SITE:-}" \
  --arg verkstad "${VERKSTAD_URL:-}" \
  --arg callback "${AUTH_REDIRECT_PATH:-auth/}" \
  '{S_URL: $url, S_KEY: $key, auth_redirect_path: $callback}
   + (if $app == "tools-page" then {site: $site, verkstad_url: $verkstad, fallback_path: "installation-config/"} else {} end)' >> "$temporary"
printf ';\n' >> "$temporary"
mv "$temporary" "$target"
