# Seeding Dev Database from Production

Load production data into your local dev environment while keeping dev auth working.

## How It Works

1. `start_dev.sh` creates a clean dev DB with correct superuser, OAuth, and migrations
2. The seed script ATTACHes a prod DB copy and copies **only data tables** (persons, attendees, bunks, etc.)
3. System/auth tables (`_superusers`, `_collections`, `users`, `_migrations`, etc.) are never touched

This means your dev login credentials stay intact while you get real production data.

## Steps

### 1. Start dev services (creates clean dev DB)

```bash
./scripts/start_dev.sh
```

Wait for PocketBase to initialize, then stop services (Ctrl+C) or leave them running.

### 2. Place the prod database

Copy your production `data.db` to `pocketbase/pb_data/data-prod.db`:

```bash
cp /path/to/prod/data.db pocketbase/pb_data/data-prod.db
```

If you also have WAL/SHM files, copy those too — the script handles cleanup:

```bash
cp /path/to/prod/data.db-wal pocketbase/pb_data/data-prod.db-wal
cp /path/to/prod/data.db-shm pocketbase/pb_data/data-prod.db-shm
```

Copy prod's `pb_data/bunk_requests/` folder too if you want the bunk requests to keep syncing here (see [The uploaded bunk notes files belong with the database](#the-uploaded-bunk-notes-files-belong-with-the-database)):

```bash
mkdir -p pocketbase/pb_data/bunk_requests-prod
cp -rp /path/to/prod/bunk_requests/. pocketbase/pb_data/bunk_requests-prod/   # the /. replaces an earlier copy's files
```

### 3. Run the seed script

```bash
uv run python scripts/setup/seed_from_prod.py
```

With a copy of prod's `bunk_requests` folder:

```bash
uv run python scripts/setup/seed_from_prod.py --prod-bunk-requests pocketbase/pb_data/bunk_requests-prod
```

Or preview first (report only, nothing modified):

```bash
uv run python scripts/setup/seed_from_prod.py --dry-run
```

### 4. Verify

```bash
# Check data is present
sqlite3 pocketbase/pb_data/data.db "SELECT COUNT(*) FROM persons;"

# Check auth is untouched
sqlite3 pocketbase/pb_data/data.db "SELECT email FROM _superusers;"
# Should show: admin@camp.local

# Login at http://localhost:8090/_/ with dev credentials
```

## The uploaded bunk notes files belong with the database

When staff upload the bunk request CSV, the notes in it become rows in `data.db`, but the file itself stays on disk:

| File in `pb_data/bunk_requests/` | What it is |
|------|-----|
| `<year>_latest.csv` | The season's last uploaded file |
| `upload_metadata.json` | When each season's file was uploaded |
| `<year>_backup_*.csv` | Earlier uploads; nothing reads them |

Every nightly sync reads `<year>_latest.csv` again and treats it as the season's whole truth: a note the file leaves out is deleted, and so are the requests of a camper it does not name (all but the ones staff made by hand for an enrolled camper). So a copied database needs the folder it came with. With prod's rows beside this machine's older file, everything uploaded since would disappear at the next sync, not at the copy, which is why it used to happen only sometimes.

Two things now prevent that:

- **The seed script** moves this machine's `*_latest.csv` and `upload_metadata.json` into `bunk_requests/set-aside-<date>/` after seeding and says so. With no file, the sync leaves the notes alone. With `--prod-bunk-requests`, prod's files then take their place.
- **The sync** records in the database which upload it filled each season from, and refuses a file that was uploaded earlier. It changes nothing, logs one warning with both upload times and shows them on the Intake Requests card (Manage > Sync); the scheduled request processing after it stands down too. This also covers a database copied by hand and a server whose disk was restored from an older backup. The record is written by the first sync after this shipped, so a copy of a database that has never recorded one is not protected.

If the sync refuses your file, upload the current one again, or copy the folder from the server the database came from. To go back to an older export on purpose, upload it again: what counts is when it was uploaded, not how old its contents are.

## Custom paths

```bash
uv run python scripts/setup/seed_from_prod.py \
    --dev-db path/to/data.db \
    --prod-db path/to/data-prod.db
```

The uploaded bunk notes files are looked for in the `bunk_requests/` folder beside `--dev-db`.

## What gets copied

Every application data table (any table whose name does not start with `_` or `sqlite_`, and is not `users`), for example `persons`, `attendees`, `bunks`, `bunk_assignments`, `camp_sessions`, `config`, etc.

## What stays untouched

| Table | Why |
|-------|-----|
| `_superusers` | Dev admin credentials |
| `_collections` | Schema definitions with OAuth config |
| `_externalAuths`, `_authOrigins`, `_mfas`, `_otps` | Auth session state |
| `_migrations` | Migration tracking |
| `_params` | PocketBase internal config |
| `users` | OAuth user records (re-created on first login) |
| `sqlite_stat*` | SQLite internal stats |

## Schema mismatches

If prod and dev differ (from migration drift), **the script fails by default**. A dropped column or table silently seeding as empty hid a real bug (#1338), so drift is a hard error:

- **Extra tables or columns in prod** (removed migrations): reported as `WARNING`, then the run stops
- **Extra tables or columns in dev** (new migrations): reported the same way
- **Common tables**: copied with an explicit column list

Re-run with `--allow-skip` when the drift is intentional. The script then warns and carries on: shared columns are copied and drifted columns or tables are skipped.

```bash
uv run python scripts/setup/seed_from_prod.py --allow-skip
```

## Worktree usage

In a worktree, `new.sh` seeds the DB from main. To test with real data, copy `data-prod.db` into the worktree's `pocketbase/pb_data/` directory and run the script there.
