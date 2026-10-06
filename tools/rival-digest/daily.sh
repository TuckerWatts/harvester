#!/bin/zsh
# Daily run (launchd: ~/Library/LaunchAgents/com.harvester.pricewake-digest.plist).
# Builds today's digests and pops a notification when there are any to send.
export PATH=/opt/homebrew/bin:/usr/bin:/bin
cd "${0:A:h}" || exit 1
out=$(npx tsx src/digest.ts 2>&1)
echo "$(date) $out"
n=$(print -r -- "$out" | grep -c ' -> ')
if (( n > 0 )); then
  osascript -e "display notification \"$n digest(s) ready to send\" with title \"Pricewake\""
  open "../../data/rival-digest/out/$(date +%F)"
fi
