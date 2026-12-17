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

// LoadAtBoot reconciles the table to the private lineage file. No file is not an error: a
// dev clone or CI has none, the table is left as it is and loaded is false. A file that is
// present but unreadable, unparseable or invalid IS an error, returned before anything is
// written, so the table keeps whatever the last good boot put there. No message quotes a
// value from the file.
func LoadAtBoot(app core.App) (loaded bool, err error) {
	path, found := FindFile()
	return loadAtBoot(app, path, found)
}

func loadAtBoot(app core.App, path string, found bool) (bool, error) {
	if !found {
		// Nothing to load, so nothing here may fail the boot: the row count is only for
		// the log line, and a table that cannot be read (a binary booted against an older
		// migration set, as the consolidation guard's drift self-test does) is logged too.
		n, err := app.CountRecords(collectionName)
		if err != nil {
			slog.Warn("session lineage file not found; table not readable", "err", err)
			return false, nil
		}
		slog.Info("session lineage file not found; table left as is", "rows", n)
		return false, nil
	}
	data, err := os.ReadFile(path) //nolint:gosec // path comes from FindFile's fixed candidates
	if err != nil {
		return false, fmt.Errorf("reading session lineage file: %w", err)
	}
	f, err := ParseFile(data)
	if err != nil {
		return false, fmt.Errorf("parsing session lineage file: %w", err)
	}
	if verr := f.Validate(); verr != nil {
		return false, fmt.Errorf("session lineage file invalid: %w", verr)
	}
	if len(f.UnknownFields) > 0 {
		slog.Warn("session lineage file has fields this build does not know",
			"fields", strings.Join(f.UnknownFields, ","))
	}
	counts, rerr := Reconcile(app, f)
	if rerr != nil {
		return false, fmt.Errorf("reconciling session lineages: %w", rerr)
	}
	sum := sha256.Sum256(data)
	slog.Info("session lineages loaded",
		"created", counts.Created, "updated", counts.Updated, "deleted", counts.Deleted,
		"unchanged", counts.Unchanged, "hash", hex.EncodeToString(sum[:])[:12])
	return true, nil
}
