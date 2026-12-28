#!/bin/bash
# Complete reset - backup and start fresh

set -e

# Get project root relative to script location
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "=== Complete PocketBase Reset ==="
echo "WARNING: This will delete all data and start fresh!"
echo "Press Ctrl+C to cancel, or wait 5 seconds to continue..."
sleep 5

# Stop everything
echo "1. Stopping all services..."
pkill -f pocketbase || true
pkill -f "npm run dev" || true
pkill -f "python.*solver" || true
sleep 2

# Backup
BACKUP_DIR="$PROJECT_ROOT/backups"
mkdir -p "$BACKUP_DIR"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

cd "$PROJECT_ROOT/pocketbase"

if [ -d "pb_data" ]; then
    echo "2. Creating backup..."
    cp -r pb_data "$BACKUP_DIR/pb_data_complete_$TIMESTAMP"
    echo "   Backup saved to: $BACKUP_DIR/pb_data_complete_$TIMESTAMP"
fi

# Complete reset
echo "3. Removing old database..."
rm -rf pb_data

echo "4. Starting PocketBase fresh..."
./pocketbase serve --http=0.0.0.0:8090 &
PB_PID=$!

echo "5. Waiting for PocketBase to initialize..."
sleep 15

# Check if it started
if ps -p $PB_PID > /dev/null; then
    echo "✓ PocketBase is running"

    echo
    echo "=== Reset Complete ==="
    echo
    echo "Next: cd $PROJECT_ROOT && ./scripts/start_dev.sh"
    echo "It creates the admin user (sign-in from .env) and starts everything else."
else
    echo "✗ PocketBase failed to start"
    echo "Check for errors above"
fi