#!/bin/bash
# Local-dev values start_dev.sh generates when none is set. A generated value is saved, never printed.
#
# INTERNAL_API_SECRET: the shared secret PocketBase sends and FastAPI checks on
# /api/internal/* (X-Kindred-Internal-Secret header). Sourced by start_dev.sh after load_env.
#
# ensure_internal_api_secret <project_root>
#   - Already in the environment (from .env, Infisical or Doppler): leaves it alone.
#   - Otherwise generates 64 hex characters, appends them to <project_root>/.env (gitignored), and
#     exports them for this run. PocketBase and uvicorn are both children of start_dev.sh, so they share it.
#   - A value that came from a vault is never written to .env.
# Worktrees copy main's .env at creation, so they inherit main's value; one made earlier generates its own.
#
# ensure_admin_password <project_root>
#   - The same for POCKETBASE_ADMIN_PASSWORD, on a first run. Read the password in .env.

# _save_env_value <project_root> <name> <value>
_save_env_value() {
    local env_file="$1/.env" name="$2" value="$3"
    if [ -f "$env_file" ] && grep -qE "^$name=[[:space:]]*$" "$env_file"; then
        # A blank line (copied from .env.example): fill it in rather than leave two keys to disagree.
        sed -i -E "s/^$name=[[:space:]]*$/$name=$value/" "$env_file"
    else
        # A new .env holds a password, so only its owner may read it.
        [ -e "$env_file" ] || (umask 077 && : > "$env_file")
        # Start on a fresh line when the file lacks a trailing newline.
        if [ -s "$env_file" ] && [ -n "$(tail -c1 "$env_file")" ]; then
            echo >> "$env_file"
        fi
        echo "$name=$value" >> "$env_file"
    fi
    echo "Generated $name into $env_file (add it to your vault for a stable value)" >&2
}

ensure_internal_api_secret() {
    local project_root="${1:-.}"
    if [ -n "${INTERNAL_API_SECRET:-}" ]; then
        return 0
    fi
    local value
    value="$(openssl rand -hex 32)"
    _save_env_value "$project_root" INTERNAL_API_SECRET "$value"
    export INTERNAL_API_SECRET="$value"
}

ensure_admin_password() {
    if [ -n "${POCKETBASE_ADMIN_PASSWORD:-}" ]; then
        return 0
    fi
    local value
    value="$(openssl rand -hex 16)"
    _save_env_value "${1:-.}" POCKETBASE_ADMIN_PASSWORD "$value"
    export POCKETBASE_ADMIN_PASSWORD="$value"
}
