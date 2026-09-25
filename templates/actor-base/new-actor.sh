#!/usr/bin/env bash
# Usage: templates/actor-base/new-actor.sh <kebab-name> "<Store title>"
# Copies this template to actors/<kebab-name> and fills in the placeholders.
set -euo pipefail

name="${1:?usage: new-actor.sh <kebab-name> \"<Store title>\"}"
title="${2:?usage: new-actor.sh <kebab-name> \"<Store title>\"}"
apify_user="${APIFY_USERNAME:-harvestworks}"

[[ "$name" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "name must be kebab-case: $name" >&2; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"
dest="$here/../../actors/$name"
[[ -e "$dest" ]] && { echo "already exists: actors/$name" >&2; exit 1; }

# PascalCase token for robots.txt matching and the user agent: sec-filings-monitor -> SecFilingsMonitor
token="$(echo "$name" | awk -F- '{ for (i = 1; i <= NF; i++) printf "%s%s", toupper(substr($i, 1, 1)), substr($i, 2) }')"

mkdir -p "$dest"
rsync -a --exclude node_modules --exclude dist --exclude storage --exclude new-actor.sh --exclude TEMPLATE.md "$here/" "$dest/"

esc() { printf '%s' "$1" | sed -e 's/[\/&|]/\\&/g'; }
grep -rlE '__(ACTOR_NAME|ACTOR_TITLE|ROBOTS_TOKEN|APIFY_USERNAME)__' "$dest" | while read -r f; do
    sed -i.bak \
        -e "s|__ACTOR_NAME__|$(esc "$name")|g" \
        -e "s|__ACTOR_TITLE__|$(esc "$title")|g" \
        -e "s|__ROBOTS_TOKEN__|$(esc "$token")|g" \
        -e "s|__APIFY_USERNAME__|$(esc "$apify_user")|g" \
        "$f" && rm "$f.bak"
done

echo "Created actors/$name. Next: cd actors/$name && npm install && npm test, then clear every TODO."
