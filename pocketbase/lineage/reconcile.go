package lineage

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

const collectionName = "session_lineages"

// Counts is what one Reconcile did to the table.
type Counts struct {
	Created, Updated, Deleted, Unchanged int
}

type rowKey struct{ year, cmID int }

// Reconcile makes the session_lineages table equal to f: a row per file row, upserted by
// (year, session_cm_id), and every table row the file does not name deleted. It runs in one
// transaction, so a failure anywhere leaves the table as it was. The caller validates f
// first; Reconcile does not, and an empty file would delete every row, so it is refused here too.
func Reconcile(app core.App, f *File) (Counts, error) {
	var counts Counts
	if f == nil || len(f.Rows) == 0 {
		return counts, errors.New("refusing to reconcile to an empty file")
	}
	err := app.RunInTransaction(func(txApp core.App) error {
		var err error
		counts, err = reconcileIn(txApp, f)
		return err
	})
	if err != nil {
		return Counts{}, fmt.Errorf("reconcile transaction: %w", err)
	}
	return counts, nil
}

// reconcileIn does Reconcile's work against the transaction's app.
func reconcileIn(txApp core.App, f *File) (Counts, error) {
	var counts Counts
	col, err := txApp.FindCollectionByNameOrId(collectionName)
	if err != nil {
		return counts, fmt.Errorf("finding %s collection: %w", collectionName, err)
	}
	existing, err := txApp.FindAllRecords(collectionName)
	if err != nil {
		return counts, fmt.Errorf("reading %s: %w", collectionName, err)
	}
	byKey := make(map[rowKey]*core.Record, len(existing))
	for _, rec := range existing {
		byKey[rowKey{rec.GetInt("year"), rec.GetInt("session_cm_id")}] = rec
	}

	wanted := make(map[rowKey]bool, len(f.Rows))
	for i := range f.Rows {
		row := f.Rows[i]
		key := rowKey{row.Year, row.SessionCMID}
		wanted[key] = true
		rec, found := byKey[key]
		if !found {
			rec = core.NewRecord(col)
		} else if cur := rowFromRecord(rec); sameRow(&cur, &row) {
			counts.Unchanged++
			continue
		}
		setRow(rec, &row)
		if err := txApp.Save(rec); err != nil {
			return counts, fmt.Errorf("saving row %d: %w", i, err)
		}
		if found {
			counts.Updated++
		} else {
			counts.Created++
		}
	}
	for key, rec := range byKey {
		if wanted[key] {
			continue
		}
		if err := txApp.Delete(rec); err != nil {
			return counts, fmt.Errorf("deleting a row the file no longer names: %w", err)
		}
		counts.Deleted++
	}
	return counts, nil
}

// setRow copies a Row onto a record. A nil LineageSeason is stored as 0, which is how a
// PocketBase number field holds "unset".
func setRow(rec *core.Record, r *Row) {
	rec.Set("year", r.Year)
	rec.Set("session_cm_id", r.SessionCMID)
	rec.Set("lineage_key", r.LineageKey)
	rec.Set("role", r.Role)
	season := 0
	if r.LineageSeason != nil {
		season = *r.LineageSeason
	}
	rec.Set("lineage_season", season)
	rec.Set("note", r.Note)
	rec.Set("reviewed_name", r.ReviewedName)
}

// rowFromRecord is setRow's inverse; a stored 0 lineage_season reads back as nil.
func rowFromRecord(rec *core.Record) Row {
	r := Row{
		Year:         rec.GetInt("year"),
		SessionCMID:  rec.GetInt("session_cm_id"),
		LineageKey:   rec.GetString("lineage_key"),
		Role:         rec.GetString("role"),
		Note:         rec.GetString("note"),
		ReviewedName: rec.GetString("reviewed_name"),
	}
	if s := rec.GetInt("lineage_season"); s != 0 {
		r.LineageSeason = &s
	}
	return r
}

func sameRow(a, b *Row) bool {
	if (a.LineageSeason == nil) != (b.LineageSeason == nil) {
		return false
	}
	if a.LineageSeason != nil && *a.LineageSeason != *b.LineageSeason {
		return false
	}
	return a.Year == b.Year && a.SessionCMID == b.SessionCMID && a.LineageKey == b.LineageKey &&
		a.Role == b.Role && a.Note == b.Note && a.ReviewedName == b.ReviewedName
}

// SeedIfEmpty fills an empty session_lineages table from the private lineage file and reports
// whether it did. The database is the master copy: a table with any row is never changed,
// whatever the file says, because its rows may be staff's own edits. It never fails the boot:
// a file that cannot be used is one ERROR and an empty table. No message quotes a value from
// the file.
func SeedIfEmpty(app core.App) bool {
	path, found := FindFile()
	return seedIfEmpty(app, path, found)
}

func seedIfEmpty(app core.App, path string, found bool) bool {
	rows, err := app.CountRecords(collectionName)
	switch {
	case err != nil && !found:
		// A binary booted against an older migration set, as the consolidation guard's
		// drift self-test does.
		slog.Warn("session lineage file not found; table not readable", "err", err)
		return false
	case err != nil:
		slog.Error("session lineages not seeded: table not readable", "err", err)
		return false
	case !found:
		slog.Info("session lineage file not found; table left as is", "rows", rows)
		return false
	case rows > 0:
		slog.Info("session lineage file ignored; the database is the master copy", "rows", rows)
		return false
	}
	if err := seedFrom(app, path); err != nil {
		slog.Error("session lineages not seeded; the table is empty", "err", err)
		return false
	}
	return true
}

// seedFrom writes the file's rows to a table the caller has found empty.
func seedFrom(app core.App, path string) error {
	data, err := os.ReadFile(path) //nolint:gosec // path comes from FindFile's fixed candidates
	if err != nil {
		return fmt.Errorf("reading session lineage file: %w", err)
	}
	f, err := ParseFile(data)
	if err != nil {
		return fmt.Errorf("parsing session lineage file: %w", err)
	}
	if err := f.Validate(); err != nil {
		return fmt.Errorf("session lineage file invalid: %w", err)
	}
	if len(f.UnknownFields) > 0 {
		slog.Warn("session lineage file has fields this build does not know",
			"fields", strings.Join(f.UnknownFields, ","))
	}
	counts, err := Reconcile(app, f)
	if err != nil {
		return fmt.Errorf("writing session lineages: %w", err)
	}
	sum := sha256.Sum256(data)
	slog.Info("session lineages seeded",
		"rows", counts.Created, "hash", hex.EncodeToString(sum[:])[:12])
	return nil
}
