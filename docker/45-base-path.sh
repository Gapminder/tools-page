#!/bin/sh
set -eu

[ "${VIZABI_APP:-}" = "tools-page" ] || exit 0
base=${TOOLS_BASE:-/}
if [ "$base" != "./" ]; then
  jq -en --arg base "$base" \
    '$base | test("^/([A-Za-z0-9_~.-]+/)*$") and (split("/") | all(. != "." and . != ".."))' > /dev/null \
    || { printf '%s\n' 'TOOLS_BASE must be ./ or an absolute path ending in /, such as /tools/' >&2; exit 1; }
fi

template=${INDEX_TEMPLATE_PATH:-/opt/vizabi/index.html}
target=${INDEX_OUTPUT_PATH:-/usr/share/nginx/html/index.html}
nginx_config=${NGINX_BASE_CONFIG_PATH:-/etc/nginx/vizabi-base-rewrite.conf}
sed "s|<base href=\"[^\"]*\">|<base href=\"$base\">|" "$template" > "${target}.tmp"
mv "${target}.tmp" "$target"

printf '# Installation base: %s\n' "$base" > "$nginx_config"
if [ "$base" != "/" ] && [ "$base" != "./" ]; then
  prefix=$(printf '%s' "$base" | sed 's/\./\\./g')
  # Internal rewriting keeps the browser URL, including its page slug, intact.
  printf 'rewrite ^%s(.*)$ /$1 last;\n' "$prefix" >> "$nginx_config"
fi
