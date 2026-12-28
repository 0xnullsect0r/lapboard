#!/usr/bin/env bash
# Lapboard's durable watcher (systemd user timer lapboard-watch.timer, units next to this script).
# Checks what can change while the project waits on the owner's drives: the site answers, CI on
# main, the latest release, open issues and PRs (a drive report or tester feedback may arrive as
# one), and new commits. Writes STATUS.md under ~/.local/state/lapboard-watch/ and, when anything
# differs from the last run, appends to watch.log and puts up a desktop notification.
set -uo pipefail
repo=0xnullsect0r/lapboard
state=~/.local/state/lapboard-watch; mkdir -p "$state"
code() { curl -s -o /dev/null -m 20 -w '%{http_code}' "$1" || echo 000; }

health=$(code https://lapboard.nullsect0r.dev/api/health)
site=$(code https://lapboard.aricummings.com/)
ci=$(gh run list -R "$repo" --branch main --workflow ci --limit 1 --json conclusion,status,headSha -q '.[0] | (.conclusion // .status) + " " + .headSha[0:7]' 2>/dev/null || echo "?")
release=$(gh release view -R "$repo" --json tagName -q .tagName 2>/dev/null || echo "?")
issues=$(gh issue list -R "$repo" --state open --json number,title -q '[.[] | "#\(.number) \(.title)"] | join("; ")' 2>/dev/null || echo "?")
prs=$(gh pr list -R "$repo" --state open --json number,title -q '[.[] | "#\(.number) \(.title)"] | join("; ")' 2>/dev/null || echo "?")

summary="health=$health site=$site ci=[$ci] release=$release issues=[${issues}] prs=[${prs}]"
alarm=""
[[ $health != 200 || $site != 200 ]] && alarm="site down"
[[ $ci == failure* ]] && alarm="${alarm:+$alarm, }CI failing on main"

cat > "$state/STATUS.md" <<MD
# Lapboard watch  $(date -Is)
- api/health: $health, lapboard.aricummings.com: $site
- CI on main: $ci
- latest release: $release
- open issues: ${issues:-none}
- open PRs: ${prs:-none}
- waiting on the owner: Android Auto drive in a real car in daylight; Assetto Corsa drive on a
  Windows PC with a GPU (HANDOFF.md "Waiting on the owner")
MD

last=$(cat "$state/last" 2>/dev/null || true)
if [[ $summary != "$last" || -n $alarm ]]; then
  echo "$(date -Is) ${alarm:+ALARM $alarm: }$summary" >> "$state/watch.log"
  printf '%s' "$summary" > "$state/last"
  if [[ -n $last || -n $alarm ]]; then
    notify-send -a Lapboard "Lapboard watch${alarm:+: $alarm}" "$summary" 2>/dev/null || true
  fi
fi
