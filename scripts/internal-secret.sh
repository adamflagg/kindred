#!/bin/bash
# Local-dev value for INTERNAL_API_SECRET, the shared secret PocketBase sends and FastAPI checks on
# /api/internal/* (X-Kindred-Internal-Secret header). Sourced by start_dev.sh after load_env.
#
# ensure_internal_api_secret <project_root>
#   - Already in the environment (from .env, Infisical or Doppler): leaves it alone.
#   - Otherwise generates 64 hex characters, appends them to <project_root>/.env (gitignored), and
#     exports them for this run. PocketBase and uvicorn are both children of start_dev.sh, so they share it.
#   - A value that came from a vault is never written to .env.
# Worktrees copy main's .env at creation, so they inherit main's value; one made earlier generates its own.

ensure_internal_api_secret() {
    local project_root="${1:-.}"
    if [ -n "${INTERNAL_API_SECRET:-}" ]; then
        return 0
    fi
    local value
    value="$(openssl rand -hex 32)"
    local env_file="$project_root/.env"
    if [ -f "$env_file" ] && grep -qE '^INTERNAL_API_SECRET=[[:space:]]*$' "$env_file"; then
        # A blank line (copied from .env.example): fill it in rather than leave two keys to disagree.
        sed -i -E "s/^INTERNAL_API_SECRET=[[:space:]]*$/INTERNAL_API_SECRET=$value/" "$env_file"
    else
        # Start on a fresh line when the file lacks a trailing newline.
        if [ -s "$env_file" ] && [ -n "$(tail -c1 "$env_file")" ]; then
            echo >> "$env_file"
        fi
        echo "INTERNAL_API_SECRET=$value" >> "$env_file"
    fi
    export INTERNAL_API_SECRET="$value"
    echo "Generated INTERNAL_API_SECRET into $env_file (add it to your vault for a stable value)" >&2
}
