#!/usr/bin/env bash
# Vendors the shared design base (packages/brand of the private aricummings.com repository) into
# apps/web/vendor/brand at a pinned commit, and records the commit and a hash in
# apps/web/vendor/brand/PINNED. The copy is committed here: the source repository is private, so
# CI can't fetch it. Rules: design-system/shared/MASTER.md in that repository (docs/spec/design.md).
#
#   scripts/sync-brand.sh <commit> [<aricummings.com checkout>]   copy that commit, write PINNED
#   scripts/sync-brand.sh --check                                  fail if the copy drifted from PINNED,
#                                                                  or is behind the current brand
#
# The checkout defaults to $BRAND_REPO, else ../aricummings.com next to this repository.
# Never edit the copy by hand: change packages/brand there, commit, and sync again.
# The current brand's hash is published at https://www.aricummings.com/brand.json ($BRAND_URL); --check
# (CI and every release) fails when PINNED's differs, so a stale copy can't ship. There,
# deploy/tools/brand-sync-all.sh re-syncs and redeploys every site. SYNC_BRAND_OFFLINE=1 skips the
# comparison (an unreachable brand.json is only a warning).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/apps/web/vendor/brand"

# sha256 over every vendored file (path and content), PINNED itself excluded.
tree_hash() {
  (cd "$dest" && find . -type f ! -name PINNED -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) | sha256sum | cut -d' ' -f1
}

if [ "${1:-}" = "--check" ]; then
  [ -f "$dest/PINNED" ] || { echo "sync-brand: $dest/PINNED is missing" >&2; exit 1; }
  want="$(sed -n 's/^sha256=//p' "$dest/PINNED")"
  have="$(tree_hash)"
  if [ "$want" != "$have" ]; then
    echo "sync-brand: apps/web/vendor/brand drifted from PINNED (want $want, have $have)." >&2
    echo "Don't edit the vendored copy; run scripts/sync-brand.sh <commit> instead." >&2
    exit 1
  fi
  echo "sync-brand: vendored brand matches PINNED ($(sed -n 's/^commit=//p' "$dest/PINNED"))"
  [ "${SYNC_BRAND_OFFLINE:-0}" = 1 ] && exit 0
  url="${BRAND_URL:-https://www.aricummings.com/brand.json}"
  current="$(curl -fsS --max-time 20 "$url" 2>/dev/null | sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' || true)"
  if [ -z "$current" ]; then
    echo "::warning title=sync-brand::couldn't read $url; the copy wasn't compared with the current brand" >&2
  elif [ "$current" != "$want" ]; then
    echo "sync-brand: apps/web/vendor/brand is behind the current brand ($url: $current, PINNED: $want)." >&2
    echo "In aricummings.com: deploy/tools/brand-sync-all.sh (or here: scripts/sync-brand.sh <commit>)." >&2
    exit 1
  else
    echo "sync-brand: vendored brand is the current one ($url)"
  fi
  exit 0
fi

commit="${1:?usage: scripts/sync-brand.sh <commit> [<aricummings.com checkout>] | --check}"
repo="${2:-${BRAND_REPO:-$root/../aricummings.com}}"
git -C "$repo" rev-parse --verify --quiet "$commit^{commit}" >/dev/null || { echo "sync-brand: no commit $commit in $repo" >&2; exit 1; }
full="$(git -C "$repo" rev-parse "$commit^{commit}")"

rm -rf "$dest"
mkdir -p "$dest"
git -C "$repo" archive "$full" packages/brand | tar -x -C "$dest" --strip-components=2
[ -f "$dest/tokens.css" ] || { echo "sync-brand: $full has no packages/brand/tokens.css" >&2; exit 1; }
printf 'commit=%s\nsha256=%s\n' "$full" "$(tree_hash)" > "$dest/PINNED"
echo "sync-brand: vendored packages/brand at $full"
