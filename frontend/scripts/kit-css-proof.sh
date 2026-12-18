#!/usr/bin/env bash
# Prove two commits emit byte-identical production CSS.
# Usage: kit-css-proof.sh <base-sha> <head-sha>   (exit 0 EQUAL, 1 DIFFERENT, 2 bad usage or build failure)
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: kit-css-proof.sh <base-sha> <head-sha>" >&2
  exit 2
fi

root=$(git rev-parse --show-toplevel)
cd "$root"

for sha in "$1" "$2"; do
  if ! git rev-parse --verify --quiet "$sha^{commit}" >/dev/null; then
    echo "kit-css-proof: cannot resolve '$sha'" >&2
    exit 2
  fi
done
base=$(git rev-parse "$1^{commit}")
head=$(git rev-parse "$2^{commit}")

head_lock=$(git rev-parse "$head:frontend/package-lock.json")
if [ "$head_lock" != "$(git hash-object frontend/package-lock.json)" ]; then
  echo "kit-css-proof: the installed tree is not the head's (package-lock.json differs); check out the head and npm ci" >&2
  exit 2
fi
if [ "$(git rev-parse "$base:frontend/package-lock.json")" != "$head_lock" ]; then
  echo "kit-css-proof: base lockfile differs; both sides build with the head's installed node_modules"
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/kit-css-proof.XXXXXX")
keep=0
cleanup() {
  if [ "$keep" -eq 0 ]; then rm -rf "$work"; fi
}
trap cleanup EXIT

digest_of() {
  local dist="$1"
  find "$dist" -name '*.css' -type f -print0 | xargs -0 -r sha256sum | awk '{print $1}' | sort | sha256sum | awk '{print $1}'
}
count_of() {
  find "$1" -name '*.css' -type f | wc -l | tr -d ' '
}

build_side() {
  local side="$1" sha="$2"
  mkdir -p "$work/$side"
  git archive "$sha" frontend config | tar -x -C "$work/$side"
  ln -s "$root/frontend/node_modules" "$work/$side/frontend/node_modules"
  # Chained with &&: bash suspends set -e inside a subshell whose status `if !` tests, so a failed
  # vite build would otherwise run on and the subshell would report fix-css-infinity's status.
  if ! (
    cd "$work/$side/frontend" &&
      USE_DEFAULT_BRANDING=true VITE_APP_VERSION=proof VITE_APP_BUILD_DATE=1970-01-01T00:00:00Z \
        npx vite build --logLevel error &&
      node scripts/fix-css-infinity.js
  ) >"$work/$side.log" 2>&1; then
    echo "kit-css-proof: $side build failed; log tail:" >&2
    tail -n 30 "$work/$side.log" >&2
    exit 2
  fi
}

build_side base "$base"
build_side head "$head"

base_digest=$(digest_of "$work/base/frontend/dist")
head_digest=$(digest_of "$work/head/frontend/dist")
echo "kit-css-proof base ${base:0:9} css $base_digest ($(count_of "$work/base/frontend/dist") files)"
echo "kit-css-proof head ${head:0:9} css $head_digest ($(count_of "$work/head/frontend/dist") files)"

if [ "$base_digest" = "$head_digest" ]; then
  echo "kit-css-proof: EQUAL"
  exit 0
fi
keep=1
echo "kit-css-proof: DIFFERENT — builds kept in $work"
exit 1
