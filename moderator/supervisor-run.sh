#!/bin/bash
# launchd wrapper for the night supervisor's tick (com.chalant.promptocracy-supervisor.<slug>, every 5 minutes; moderator/supervisor.mjs). Reads ONLY the keys the
# tick needs from ~/chalantbot/.env (never prints them), like run.sh. What the tick may do (publish a guarded fix, restart a dead moderator run, carry what the night
# had no time for) is the game's "supervisor" entry in games.manifest.json; flags after the slug go to the tick and win over it (--no-publish, --no-restart, --no-carry).
set -u
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
ENV_FILE="$HOME/chalantbot/.env"
HERE="$(cd "$(dirname "$0")" && pwd)"
get() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | sed -e 's/^["'"'"']//' -e 's/["'"'"']$//'; }
[ -f "$ENV_FILE" ] || { echo "supervisor: no $ENV_FILE" >&2; exit 2; }
SLUG="${1:?usage: supervisor-run.sh <game slug> [--no-publish] [--no-restart] [--no-carry]}"; shift
oat="$(get CLAUDE_API_KEY)"
case "$oat" in sk-ant-oat01-*) export CLAUDE_CODE_OAUTH_TOKEN="$oat" ;; *) echo "supervisor: CLAUDE_API_KEY is not an oat01 subscription token; refusing to run" >&2; exit 2 ;; esac
unset ANTHROPIC_API_KEY
for k in CLOUDFLARE_WORKERS_TOKEN CLOUDFLARE_ACCOUNT_ID PROMPTOCRACY_BUILD_TRIGGER PROMPTOCRACY_API; do v="$(get "$k")"; [ -n "$v" ] && export "$k=$v"; done
key="PROMPTOCRACY_MODERATOR_TOKEN_$(echo "$SLUG" | tr '[:lower:]-' '[:upper:]_')"
v="$(get "$key")"
[ -n "$v" ] || { echo "supervisor: no $key in $ENV_FILE" >&2; exit 2; }
export "$key=$v"
exec /opt/homebrew/bin/node "$HERE/supervisor.mjs" --slug "$SLUG" --tick "$@"
