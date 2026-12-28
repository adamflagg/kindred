# Docker Production Deployment Guide

This guide explains how to deploy Kindred using Docker Compose in a production environment.

## Architecture Overview

The production deployment uses a **multi-container architecture** with 4 Docker containers:

```text
Traefik (external) ─┐
                    │
                    ▼
┌─────────────────────────────────────────────────────────┐
│  kindred-caddy :8080                                    │
│  Reverse proxy + frontend static files                  │
│  Routes via docker/Caddyfile                            │
├─────────────────────────────────────────────────────────┤
│  kindred-pocketbase :8090                               │
│  ├── /api/collections/* (Database API)                  │
│  ├── /api/custom/* (Go sync)                            │
│  └── /_/* (Admin UI)                                    │
├─────────────────────────────────────────────────────────┤
│  kindred-api :8000                                      │
│  ├── /api/solver/*                                      │
│  ├── /api/scenarios/*                                   │
│  ├── /api/social-graph/*                                │
│  └── /api/config                                        │
├─────────────────────────────────────────────────────────┤
│  kindred-init (one-shot)                                │
│  Admin user + OIDC setup on first run                   │
└─────────────────────────────────────────────────────────┘
```

| Container | Image | Technology | Purpose |
|-----------|-------|------------|---------|
| **kindred-caddy** | `ghcr.io/adamflagg/kindred-caddy` | Caddy (distroless) | Reverse proxy, frontend |
| **kindred-pocketbase** | `ghcr.io/adamflagg/kindred-pocketbase` | Go (distroless) | Database, auth, sync |
| **kindred-api** | `ghcr.io/adamflagg/kindred-api` | Python + Wolfi | Solver, social graphs |
| **kindred-init** | `ghcr.io/adamflagg/kindred-init` | Go + Wolfi | One-shot admin/OIDC setup |

## Prerequisites

- Docker and Docker Compose installed
- Traefik (or other reverse proxy) configured for HTTPS
- CampMinder API credentials
- AI provider API key (OpenAI)

## Configuration Setup

### 1. Environment Variables

Copy `.env.example` to `.env` and configure:

```bash
cp .env.example .env
```

Edit `.env` with your values:
```env
# CampMinder API Credentials
CAMPMINDER_API_KEY=your_api_key_here
CAMPMINDER_PRIMARY_KEY=your_primary_key_here
CAMPMINDER_CLIENT_ID=337
# Optional override; unset, the season rolls over on Oct 15 Pacific
# CAMPMINDER_SEASON_ID=2026

# AI Provider Configuration
AI_PROVIDER=openai
AI_API_KEY=your_openai_api_key_here
AI_MODEL=gpt-6-luna

# Jotform (Optional)
JOTFORM_API_KEY=your_jotform_api_key_here
# JOTFORM_API_BASE=https://api.jotform.com  # only for an enterprise account

# Adult aid Google Form (Optional): <year>:<formId>, needs GOOGLE_SHEETS_ENABLED=true
AID_GOOGLE_FORM_IDS=

# PocketBase Admin (first-run setup): Kindred's SERVICE superuser, see
# "Service superuser and the admin audit log" below
POCKETBASE_ADMIN_EMAIL=kindred-service@kindred.invalid
POCKETBASE_ADMIN_PASSWORD=secure_password_here

# OIDC (OAuth2 auto-discovery) - optional
OIDC_ISSUER=https://your-pocket-id.com
OIDC_CLIENT_ID=your-client-id
OIDC_CLIENT_SECRET=your-client-secret

# Docker deployment
IMAGE_TAG=latest
PROXY_NETWORK=web-proxy
APPDATA_DIR=/path/to/appdata
DOMAIN_NAME=yourdomain.com
SUB_BUNKING=bunking
TZ=America/Los_Angeles
```

### Service superuser and the admin audit log

`POCKETBASE_ADMIN_EMAIL` / `POCKETBASE_ADMIN_PASSWORD` name **Kindred's service superuser**: the
account FastAPI, the sync and `kindred-init` use. The admin audit log (Manage > Audit Log) never
records that account, except when it impersonates someone (a change it makes for a person is logged
as that person's), and records everything any other
superuser does, so it must not be a person's account. People sign in to the PocketBase admin (`/_/`) with their own superuser.

- `docker/init-entrypoint.sh` runs `pocketbase superuser upsert` for the env account on every
  deploy, so changing the two variables and redeploying creates the new service account (step 3
  below says what that command does and does not touch).
- The pocketbase container receives `POCKETBASE_ADMIN_EMAIL` only (never the password), to tell the
  service apart. If it is blank, nothing is treated as the service, every superuser action is
  logged, and PocketBase says so at startup.
- On a fresh database, init creates the service superuser; the owner creates their own personal
  superuser once, either in the admin UI or with
  `docker exec kindred-pocketbase /usr/local/bin/pocketbase superuser upsert <email> <password> --dir=/pb_data`.
  One-time-code MFA can be turned on for it in the admin UI.

**Before the audit log goes live** (one-off, owner):

1. Choose a service email and a long random password — e.g. `kindred-service@kindred.invalid`
   (needs no mailbox; the view-as stand-ins already use `.invalid`).
2. Set `POCKETBASE_ADMIN_EMAIL` and `POCKETBASE_ADMIN_PASSWORD` to them in the production stack's
   `.env` (and in the vault, if kept there), then redeploy.
3. Done — `docker/init-entrypoint.sh` runs `pocketbase superuser upsert` for the env account on
   every deploy, so the service superuser is created automatically. It touches no other superuser,
   so the owner's own named account is kept.

### Verify the real client IP after deploy

Sign in to Kindred, open Manage > Audit Log, turn on the Sign-ins chip, and hover the time on your
own sign-in row: the IP must be your external address, not a private/Docker address (`172.x`,
`10.x`, `192.168.x`). If it is private, `X-Real-IP` is not reaching PocketBase — check both
Caddyfiles' `header_up X-Real-IP {client_ip}` on every reverse_proxy block that targets PocketBase
(`handle @pocketbase`, the oauth2-redirect rewrite, and `handle /_/*` all carry one), and that
migration 1500000207 applied (PocketBase admin > Settings > trusted proxy headers shows
`X-Real-IP`).

### 2. Configuration

Runtime configuration (solver weights, AI thresholds, session hierarchy, budget goals) lives in
the PocketBase `config` collection and is edited in the app (**Summer › Setup** and
**Manage › Registration**); there are no
`config/*.json` settings files to copy. AI provider settings are the exception and come from the
environment (`AI_API_KEY`, `AI_MODEL`, `AI_PROVIDER`). The config directory
(`${APPDATA_DIR}/kindred/config`, mounted at `/config`) holds only files you place, such as the
Google service-account key and `lodging_registry.json` (see "File permissions" below).

### 3. Changing `.env` and the season override

- **`docker compose restart` does not re-read `.env`.** It restarts the existing containers with
  the environment they were created with. After editing `.env`, run `docker compose up -d`, which
  recreates any container whose environment changed.
- **The season needs no variable.** It rolls over by itself every Oct 15 (Pacific,
  `pocketbase/sync/year.go`), and sync covers that season and the one before it.
  `CAMPMINDER_SEASON_ID` pins the season when set; `docker-compose.yml` passes it through as an
  empty string when it is absent from `.env`, and an empty value counts as unset. To pin or unpin,
  edit `.env` and run `docker compose up -d`.
- **Do not roll the pocketbase image back to a build older than #3211 with the variable unset.**
  Those builds require `CAMPMINDER_SEASON_ID`: without it the scheduler fails to start (one
  `Failed to start sync scheduler` error in the logs), so no scheduled sync runs while
  the app otherwise looks healthy. Set `CAMPMINDER_SEASON_ID` in `.env` before rolling back that
  far.
- **Manage › Registration saves its dates under the season being viewed.** Entering next season's
  dates while viewing the current one overwrites the current season's dates. Switch the year first.

## Deployment

### 1. Pull and Start Services

```bash
# Pull latest images
docker compose pull

# Start all services
docker compose up -d

# Check logs
docker compose logs -f
```

### 2. Initial Setup

After first deployment:

1. Run initial data sync, from **Manage › Sync** or with the command below. `year` is required; use
   the primary season, which `/api/custom/sync/status` reports as `_configured_year`. The command
   needs the token of an app **user** who is an administrator (a PocketBase superuser's token is
   refused): sign in to the app as one and copy `token` from the `pocketbase_auth` entry in the
   browser's local storage. Use your own address: `docker-compose.yml` publishes no port on the host.
```bash
TOKEN='<admin user token>'
curl -X POST "https://bunking.yourdomain.com/api/custom/sync/run?year=2026&service=all" -H "Authorization: $TOKEN"
```

2. Access the application:
- Frontend: <https://bunking.yourdomain.com>
- PocketBase Admin: <https://bunking.yourdomain.com/_/>

## Service URLs (internal)

These are internal container ports. Access via Traefik in production:

- Caddy proxy: <http://localhost:8080> (main entry point)
- PocketBase: <http://kindred-pocketbase:8090> (internal network)
- FastAPI: <http://kindred-api:8000> (internal network)

## Routing

Caddy routes requests based on path patterns (see `docker/Caddyfile`):

**PocketBase routes (8090):**
- `/api/collections/*` - Database API
- `/api/files/*` - File uploads
- `/api/realtime` - WebSocket subscriptions
- `/api/custom/*` - Go sync endpoints
- `/api/oauth2-redirect` - OAuth callbacks
- `/_/*` - Admin UI

**FastAPI routes (8000):**
- `/api/solver/*` - Solver endpoints
- `/api/scenarios/*` - Scenario management
- `/api/social-graph/*` - Social network graphs
- `/api/config` - Configuration
- `/api/*` - All other API routes (catch-all)

**Frontend:**
- `/` - React app served as static files from Caddy

## Data Management

### Backup PocketBase Data

In the PocketBase admin (`/_/`), open **Settings › Backups** and choose **Initialize new backup**.
It writes a zip to `/pb_data/backups`. Then copy it to the host:

```bash
mkdir -p ./backups
docker cp kindred-pocketbase:/pb_data/backups/. ./backups/
```

### Sync Schedules

Syncs are managed via Go scheduler in PocketBase. Trigger manually (`TOKEN` is an administrator's
user token, see "Initial Setup" above):

```bash
# Full sync for one season: N or N−1 runs every job; any other year is a historical replay
curl -X POST "https://bunking.yourdomain.com/api/custom/sync/run?year=2026&service=all" -H "Authorization: $TOKEN"

# Specific sync
curl -X POST "https://bunking.yourdomain.com/api/custom/sync/sessions" -H "Authorization: $TOKEN"
curl -X POST "https://bunking.yourdomain.com/api/custom/sync/attendees" -H "Authorization: $TOKEN"
```

## Health Checks

```bash
# Check all service status
docker compose ps

# Test health (via Caddy - validates entire stack)
curl https://bunking.yourdomain.com/health

# Test individual services
docker exec kindred-api curl -s http://127.0.0.1:8000/health
```

## Docker Images

Kindred uses **4 Docker images**:

| Image | Purpose |
|-------|---------|
| `ghcr.io/adamflagg/kindred-caddy` | Caddy reverse proxy + frontend static files |
| `ghcr.io/adamflagg/kindred-pocketbase` | PocketBase database + CampMinder sync |
| `ghcr.io/adamflagg/kindred-api` | FastAPI solver, metrics, social graphs |
| `ghcr.io/adamflagg/kindred-init` | One-shot admin user + OIDC configuration |

### Which commit is running

Every image carries the OCI labels `org.opencontainers.image.revision` (the full
commit SHA it was built from) and `org.opencontainers.image.created` (the build
time). Retagging never changes them, so an image promoted from `:test-<sha>` to
`:latest` and a release tag still names the commit it was built from:

```bash
docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' kindred-api
```

An image that a later run only retagged, rather than rebuilt, names the older
commit it was actually built from. Images built before the labels existed print
an empty line.

### File permissions

Every container runs as the same nonroot user, `65532:65532`. kindred-pocketbase,
kindred-init and kindred-api set a `0077` umask before they open anything, so
every file they create is `0600` and every directory `0700`: the PocketBase
databases and their `-wal`/`-shm`, `pb_data/storage`, `pb_data/backups`, the
bunk-request CSV uploads, and the solver logs. kindred-api reads PocketBase's
`data.db` across containers, as that same uid, so it needs no group access.

Two things the umask cannot do:

- **It does not change existing files.** Files created before it keep their
  modes. SQLite also gives a new `-wal` or `-shm` file the mode of its database,
  ignoring the umask, so an existing `data.db` left at `0644` keeps producing
  `0644` sidecars. It leaves a sidecar that already holds data at whatever mode
  it has. Restrict each database and its existing sidecars together:
  `data.db`, `data.db-wal`, `data.db-shm`, and the same three for `auxiliary.db`.
- **It does not cover files you place.** The Google service-account key and
  `lodging_registry.json` in the config directory are read, never written, by
  Kindred. Set their owner and mode yourself (`65532:65532`, `0600`).

## CI/CD Workflow

### CI (runs on every push)
- Linting and type checking
- Unit tests
- Fast feedback (~2-3 minutes)

### CD (runs on every merge to `main`)
Also weekly (Monday Trivy scan), by hand, and on PRs that touch `docker/` or the compose files.
- Builds all 4 Docker images
- Security scanning with Trivy
- Integration testing (full multi-container stack)
- Pushes to GitHub Container Registry

### Creating a Release

Release via GitHub Actions: **Actions → Release → Run workflow**. Leave version empty for auto-bump, or enter a version to override.

### Pulling Images

```bash
# Pull all latest images
docker compose pull

# Pull specific version (Docker tags don't have 'v' prefix)
docker pull ghcr.io/adamflagg/kindred-caddy:1.2.0
docker pull ghcr.io/adamflagg/kindred-pocketbase:1.2.0
docker pull ghcr.io/adamflagg/kindred-api:1.2.0
docker pull ghcr.io/adamflagg/kindred-init:1.2.0
```

## Security

### Network Isolation

- Only port 8080 (Caddy) is exposed to Traefik
- Internal services communicate via Docker bridge network (`kindred-internal`)
- PocketBase and API containers are not directly accessible from outside
- Caddy and PocketBase containers are distroless (no shell)

### Authentication

- PocketBase OAuth2 auto-configures from OIDC_ISSUER
- All API routes require authentication. The API accepts the PocketBase auth token the
  dashboard sends. It also accepts provider-issued JWTs, but only when the api container has
  `OIDC_CLIENT_ID`, and then only tokens whose audience is that client id. Without it the API
  takes PocketBase tokens only, which is all the dashboard needs. If your deployment's compose
  differs from this repo's, pass `OIDC_CLIENT_ID` to the api service there too.
- Admin and permissions come from the user's PocketBase `users` record (the provider-token
  path finds it through the user's `oidc` sign-in link, never by email). A token for someone
  with no record gets no access, whatever groups it claims.
- Admin UI requires superuser credentials

### Best Practices

- Never commit `.env` files to version control
- Use Traefik for TLS termination
- Regularly update Docker images for security patches
- Set up automated backups for PocketBase data

## Troubleshooting

### Service Won't Start

1. Check logs: `docker compose logs` (or one service: `docker compose logs api`). Compose names the services
   `pocketbase`, `api`, `caddy` and `init`; `kindred-…` are the container names, for `docker logs` and `docker exec`
2. Verify environment variables in `.env`
3. Ensure Traefik network exists: `docker network ls`

### Data Sync Failures

1. Verify CampMinder credentials in `.env`
2. Review sync logs: `docker compose logs pocketbase | grep sync`

### Routing Issues

1. Check all containers are healthy: `docker compose ps`
2. Check Caddy logs: `docker compose logs caddy`

### OAuth Not Working

1. Verify OIDC_ISSUER is accessible
2. Check redirect URI matches your domain
3. Review PocketBase logs: `docker compose logs pocketbase | grep oauth`
