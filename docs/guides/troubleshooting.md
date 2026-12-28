# Troubleshooting Guide

Common issues and solutions for Kindred.

The addresses below are the development ones (a worktree has its own ports, in its `.env`). In
production `docker-compose.yml` publishes no port on the host: use the site's own address instead.
`$TOKEN` is an administrator's user token, and a PocketBase superuser's is refused: sign in to the
app as an administrator and copy `token` from the `pocketbase_auth` entry in the browser's local
storage.

## Quick Fixes

### Service Won't Start

#### Port Already in Use
```bash
# Check what's using the port
lsof -i :8090  # PocketBase
lsof -i :8000  # API (solver)
lsof -i :3000  # Frontend
lsof -i :8080  # Caddy

# Stop the process
kill [PID]
```
`./scripts/start_dev.sh` frees its own four ports before it starts. To use others, set
`POCKETBASE_PORT`, `FASTAPI_PORT`, `VITE_PORT` and `CADDY_PORT` in `.env`.

#### Permission Denied
```bash
# Make scripts executable
chmod +x scripts/*.sh

# Fix PocketBase permissions
chmod +x pocketbase/pocketbase
```

#### Module Not Found
```bash
# Reinstall dependencies (uv manages the virtualenv)
uv sync
```

### Sync Issues

CampMinder sync runs in PocketBase (`pocketbase/sync/`). Start it from **Manage › Sync** or with the
commands below.

#### Authentication Failed
```bash
# List the CampMinder settings that have a value in .env, without printing the values
grep -oE '^CAMPMINDER_[A-Z_]+=.' .env | cut -d= -f1

# Test the Go sync's CampMinder connection
curl "http://localhost:8090/api/custom/sync/test-connection" -H "Authorization: $TOKEN"
```

#### Rate Limit Exceeded
- The sync waits and tries again by itself, up to 10 times for one request
- If it still fails, check whether another copy of Kindred is syncing with the same API key

#### No Data Synced
```bash
# Check for a season override in .env (unset is normal: the season rolls over on Oct 15 Pacific)
grep CAMPMINDER_SEASON_ID .env

# See which seasons the sync covers: _configured_year (primary), _synced_years, _season_source
curl -s "http://localhost:8090/api/custom/sync/status" -H "Authorization: $TOKEN" \
  | jq '{_configured_year, _synced_years, _season_source}'

# Run with verbose output: set LOG_LEVEL=DEBUG in .env, restart ./scripts/start_dev.sh, then trigger the sync
curl -X POST "http://localhost:8090/api/custom/sync/run?year=2026&service=all" -H "Authorization: $TOKEN"
```
`docker-compose.yml` passes `LOG_LEVEL` to the API container only, so this does not change PocketBase
in Docker.

### Database Issues

#### Database is Locked
```bash
# Check which processes have the database open
lsof pocketbase/pb_data/data.db

# Restart the development services, PocketBase included
./scripts/start_dev.sh
```

#### Migration Failed
```bash
# Check migration files
ls pocketbase/pb_migrations/

# Run migrations by hand (PocketBase also applies them each time it starts); errors print here
cd pocketbase
./pocketbase migrate up
```
How to write a migration, and how to recover after renumbering one:
[PocketBase Migrations](../reference/pocketbase-migrations.md).

### Frontend Issues

#### Blank Page / Won't Load
```bash
# Check console for errors (F12 in browser)

# Clear and rebuild
cd frontend
rm -rf node_modules dist
npm install
npm run dev
```

#### Can't Connect to Backend
- Verify PocketBase is running: `curl http://localhost:8090/api/health`
- Verify the API is running: `curl http://localhost:8000/health`
- Verify Caddy is running: the Vite dev server sends every `/api` request to it (port `CADDY_PORT`,
  8080 by default)
- For a CORS error, check `POCKETBASE_ALLOWED_ORIGINS` and the other origin settings in the
  [Configuration Reference](../reference/configuration.md)

#### Drag and Drop Not Working
- Choose a scenario: the board is read-only while it shows production
- Check that the user has the `bunking.manage` permission
- Read the message the board shows: it refuses a cabin that is at its maximum or for another gender
- Check browser console for errors

### Solver Issues

#### Solver Timeout
A run stops at its time limit. The level chosen beside the board's run button sets it, from 30 seconds
(Quick Check) to 5 minutes (Deep Think). A direct call to `POST /api/solver/run` takes `time_limit` in
seconds, from 1 to 600; without it the limit is 60. See the [Solver API](../api/solver-api.md).

#### No Feasible Solution
- Check constraint violations
- Verify bunk capacities
- Ensure enough bunks for campers
- Review locked cabins

#### Solver Won't Start
```bash
# Check OR-Tools installation
uv run python -c "from ortools.sat.python import cp_model"

# Reinstall dependencies (includes OR-Tools)
uv sync

# Check the API's log (start_dev.sh writes it)
tail -f solver_service.log
```

## Common Error Messages

### "UNIQUE constraint failed"
**Cause**: Trying to insert duplicate record  
**Fix**: 
- Check for existing records first
- Use upsert operations
- Validate unique constraints

### "No such table: bunks"
**Cause**: Migrations haven't run  
**Fix**:
```bash
cd pocketbase
./pocketbase migrate up
```

### "Maximum call stack size exceeded"
**Cause**: Circular dependency in frontend  
**Fix**:
- Check for circular imports
- Review component dependencies
- Clear node_modules and reinstall

## Performance Issues

### Slow Sync Operations
```bash
# Run one sync instead of all of them, for example:
curl -X POST "http://localhost:8090/api/custom/sync/sessions" -H "Authorization: $TOKEN"
curl -X POST "http://localhost:8090/api/custom/sync/attendees" -H "Authorization: $TOKEN"
```

### Frontend Lag
```bash
# Check browser performance (F12 → Performance)

# Reduce data loaded
# Implement pagination
# Use React.memo for expensive components
```

### Database Queries Slow
```bash
# Check a table's indexes
sqlite3 pocketbase/pb_data/data.db ".indexes persons"

# Check query plans
sqlite3 pocketbase/pb_data/data.db "EXPLAIN QUERY PLAN SELECT * FROM persons WHERE year = 2026;"

# Vacuum database (stop PocketBase first)
sqlite3 pocketbase/pb_data/data.db "VACUUM;"
```

## Data Recovery

### Restore from Backup
In the PocketBase admin (`/_/`), open **Settings › Backups** and choose **Restore** on the backup.
PocketBase replaces its data with the backup's and restarts. To make a backup, see
[Backup PocketBase Data](./docker-deployment.md#backup-pocketbase-data).

If PocketBase doesn't start, unpack the zip by hand. In development, with the services stopped:

```bash
# Keep the current data aside: old data.db-wal and data.db-shm files must not stay beside the restored data.db
mv pocketbase/pb_data pocketbase/pb_data_old

# The backups moved with it: unpack one (or a zip kept elsewhere), then move the backups back
unzip pocketbase/pb_data_old/backups/[BACKUP].zip -d pocketbase/pb_data \
    && mv pocketbase/pb_data_old/backups pocketbase/pb_data/

# Only if that worked: without a database, PocketBase starts on a new, empty one
./scripts/start_dev.sh
```

### Recover Lost Assignments
Production cabin assignments come from CampMinder, so a sync brings them back:

```bash
curl -X POST "http://localhost:8090/api/custom/sync/bunk-assignments" -H "Authorization: $TOKEN"
```

A scenario's assignments exist only in Kindred, and no history of them is kept: restore a backup.

## Debugging Techniques

### Enable Debug Logging
```bash
# API and PocketBase: set LOG_LEVEL=DEBUG in .env (TRACE, very verbose, is for the API only), then restart
./scripts/start_dev.sh

# Bunk request processing, run directly: it takes --debug or --trace, not LOG_LEVEL. --dry-run writes
# nothing, but still calls the paid AI for every unprocessed answer; --test-limit N reads only a few.
# It reads the PocketBase sign-in from the environment, so --env-file passes it .env
uv run --env-file .env python -m bunking.sync.bunk_request_processor.process_requests \
    --year 2026 --session all --dry-run --test-limit 5 --trace
```

### Inspect Network Traffic
```bash
# Use browser DevTools Network tab

# Or use curl for API testing
curl "http://localhost:8090/api/collections/persons/records?perPage=1" -H "Authorization: $TOKEN"
```

### Database Inspection
```bash
# Open SQLite console
sqlite3 pocketbase/pb_data/data.db

# Useful queries
.tables
.schema persons
SELECT COUNT(*) FROM persons WHERE year = 2026;
SELECT * FROM persons LIMIT 10;
```

### Check Process Status
```bash
# All processes
ps aux | grep -E "pocketbase|python|node"

# Docker containers (compose names its services pocketbase, api, caddy and init)
docker ps
docker compose logs api --tail=50

# System resources
top
df -h
```

## Getting Help

### Before Asking for Help
1. Check this troubleshooting guide
2. Search existing documentation
3. Check component logs
4. Try common fixes

### Information to Provide
- Error messages (full text)
- Steps to reproduce
- Environment details (OS, versions)
- Recent changes made
- Relevant log files

### Log Locations
- PocketBase and sync logs: the terminal running `start_dev.sh`, or `docker compose logs pocketbase`
- API logs: `solver_service.log` in development, or `docker compose logs api`
- Solver runs: JSON files in `logs/solver/` (`/app/logs/solver/` in the API container)
- PocketBase request logs: **Logs** in the PocketBase admin (`/_/`)
- Frontend logs: Browser console

## Preventive Measures

### Regular Maintenance
```bash
# Monthly (stop PocketBase before the vacuum)
sqlite3 pocketbase/pb_data/data.db "VACUUM;"
docker system prune -a
```
Before major changes, make a backup:
[Backup PocketBase Data](./docker-deployment.md#backup-pocketbase-data).

### Monitoring
- Set up alerts for sync failures
- Monitor disk space usage
- Track API response times
- Review error logs regularly

### Best Practices
- Run Python through `uv run`
- Commit changes frequently
- Run tests before deploying
- Keep backups current
- Document custom changes
