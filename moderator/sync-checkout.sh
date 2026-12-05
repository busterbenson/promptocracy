#!/bin/bash
# Fast-forward the moderator's own checkout (moderator/ and the engine in src/) to origin/main before a night or a dry run starts,
# so a platform change merged in the day is the one the night runs. Night 11 (2026-12-05) ran 5 commits behind main: the Worker had
# the `newsletter` effect and the night's check did not, so rule 208's test failed there and commission W21's build failed with it.
# Never forces and never fails the night: a tracked edit, a local commit, another branch or a failed fetch leaves the checkout as it
# is, says why on stderr, and exits 0. MODERATOR_NO_SYNC=1 switches it off. Usage: sync-checkout.sh <repo dir>
set -u
DIR="${1:?usage: sync-checkout.sh <repo dir>}"
say() { echo "moderator: $*" >&2; }
[ "${MODERATOR_NO_SYNC:-0}" = 1 ] && { say "checkout sync off (MODERATOR_NO_SYNC=1)"; exit 0; }
g() { git -C "$DIR" "$@"; }
g rev-parse --git-dir >/dev/null 2>&1 || { say "checkout NOT synced: $DIR is not a git checkout"; exit 0; }
branch="$(g symbolic-ref --short -q HEAD || echo detached)"
[ "$branch" = main ] || { say "checkout NOT synced: on $branch, not main"; exit 0; }
[ -z "$(g status --porcelain --untracked-files=no)" ] || { say "checkout NOT synced: uncommitted changes to tracked files"; exit 0; }
# The fetch is bounded (MODERATOR_SYNC_TIMEOUT seconds, default 60): an origin that accepts the connection and then stalls must not
# hold the night's start. Plain bash, no `timeout` binary (launchd's PATH may not have one): the fetch runs in the background and a
# watcher kills it (and the upload-pack it started) when time is up.
limit="${MODERATOR_SYNC_TIMEOUT:-60}"
g fetch -q origin main >/dev/null 2>&1 &
fetch=$!
waited=0
while kill -0 "$fetch" 2>/dev/null && [ "$waited" -lt "$limit" ]; do sleep 1; waited=$((waited + 1)); done
# Every descendant, deepest first (git -> sh -c '<upload-pack>' -> the stalled process), so nothing is left behind.
tree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do tree "$c"; done; echo "$1"; }
if kill -0 "$fetch" 2>/dev/null; then
  pids="$(tree "$fetch")"
  kill -TERM $pids 2>/dev/null; sleep 1; kill -KILL $pids 2>/dev/null
  wait "$fetch" 2>/dev/null
  say "checkout NOT synced: fetch from origin timed out after $limit s"; exit 0
fi
wait "$fetch" || { say "checkout NOT synced: fetch from origin failed"; exit 0; }
before="$(g rev-parse --short=7 HEAD)"
g merge -q --ff-only origin/main >/dev/null 2>&1 || { say "checkout NOT synced: main can't fast-forward to origin/main (local commits?)"; exit 0; }
after="$(g rev-parse --short=7 HEAD)"
if [ "$before" = "$after" ]; then say "checkout current at $after"; else say "checkout synced $before..$after"; fi
exit 0
