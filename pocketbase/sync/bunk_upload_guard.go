package sync

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// The bunk-request CSV staff upload is kept on disk (pb_data/bunk_requests/<year>_latest.csv), and
// every nightly import reads it as the season's whole truth: an answer it leaves out is deleted,
// and so are the requests of a camper it does not name (bar an enrolled camper's hand-made ones).
// The answers it fills live in the database. Copy a database down from another server, or restore a
// disk older than the database, and the two part company: an old file beside newer notes, which the
// next import deletes.
//
// So each import records which upload it filled the season from, on its own sync_runs row, which
// travels with the database (sub_stats.csv.upload; no column of its own). The next import compares
// the file on disk with that record and refuses an older one. "Older" is when staff sent it, never
// how old its contents are: an earlier export uploaded again on purpose is the newest upload.

// UploadStamp names one uploaded CSV: when staff sent it, and a hash of what is in it.
type UploadStamp struct {
	UploadedAt  time.Time `json:"uploaded_at"`
	ContentHash string    `json:"content_hash"`
}

// RefusedUpload is what a run that refused an older file says about it: when that file was uploaded, and
// when the upload whose notes were kept was. Manage > Sync shows both.
type RefusedUpload struct {
	FileUploadedAt time.Time `json:"file_uploaded_at"`
	KeptUploadedAt time.Time `json:"kept_uploaded_at"`
}

// csvSubStats is the bunk_requests run's SubStats key for the upload it imported, or refused.
const csvSubStats = "csv"

// bunkRequestsCSVPath is where the season's uploaded CSV is kept.
func bunkRequestsCSVPath(app core.App, year int) string {
	return filepath.Join(app.DataDir(), "bunk_requests", fmt.Sprintf("%d_latest.csv", year))
}

// storedUpload reads the season's CSV and says which upload it is. A nil stamp means there is no
// file, the normal state before a season's first upload.
func storedUpload(csvPath string, year int) (*UploadStamp, []byte, error) {
	data, err := os.ReadFile(csvPath) //nolint:gosec // G304: path from trusted internal source
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, fmt.Errorf("reading CSV file: %w", err)
	}
	stamp := &UploadStamp{ContentHash: calculateContentHash(string(data))}
	if at, ok := seasonUploadTime(filepath.Dir(csvPath), year); ok {
		stamp.UploadedAt = at
		return stamp, data, nil
	}
	info, err := os.Stat(csvPath)
	if err != nil {
		return nil, nil, fmt.Errorf("reading CSV file date: %w", err)
	}
	stamp.UploadedAt = info.ModTime().Truncate(time.Second) // as precise as a recorded upload time
	return stamp, data, nil
}

// olderThan reports whether this file must not be imported over held, the upload the database was
// last filled from. The very same file is never older, whatever date a copy gave it.
func (u *UploadStamp) olderThan(held *UploadStamp) bool {
	return held != nil && u.ContentHash != held.ContentHash && u.UploadedAt.Before(held.UploadedAt)
}

// heldUpload is the upload the season's notes were last filled from, nil when no run recorded one.
func heldUpload(app core.App, year int) (*UploadStamp, error) {
	runs, err := uploadRuns(app, year)
	if err != nil || len(runs) == 0 {
		return nil, err
	}
	var held UploadStamp
	if err := json.Unmarshal([]byte(runs[0].Upload), &held); err != nil {
		return nil, fmt.Errorf("decoding the recorded upload: %w", err)
	}
	return &held, nil
}

// uploadRun is the sync_runs row that says which upload a season's notes came from.
type uploadRun struct {
	ID     string `db:"id"`
	Upload string `db:"upload"`
}

// uploadRuns returns each season's newest bunk_requests run that imported a file: one season's, or
// every season's when year is 0. Its status is not asked: a run that failed partway had already
// started writing its file's answers.
func uploadRuns(app core.App, year int) ([]uploadRun, error) {
	var runs []uploadRun
	err := app.DB().NewQuery(`
		SELECT id, upload
		FROM (
			SELECT id, upload, ROW_NUMBER() OVER (PARTITION BY year ORDER BY started DESC, id DESC) AS rn
			FROM (
				SELECT id, year, started,
				       CASE WHEN json_valid(sub_stats)
				            THEN json_extract(sub_stats, '$.` + csvSubStats + `.upload') END AS upload
				FROM ` + syncRunsCollection + `
				WHERE service = 'bunk_requests' AND dry_run = 0 AND ({:year} = 0 OR year = {:year})
			)
			WHERE upload IS NOT NULL
		)
		WHERE rn = 1`).Bind(dbx.Params{"year": year}).All(&runs)
	if err != nil {
		return nil, fmt.Errorf("reading which upload the database holds: %w", err)
	}
	return runs, nil
}

// uploadTimeLayout is how a log line names an upload: West Coast time, as staff would.
const uploadTimeLayout = "2006-01-02 15:04 MST"

// uploadTimes are the two upload times a refusal's log line names.
func uploadTimes(file, held *UploadStamp) []any {
	return []any{
		"file_uploaded", file.UploadedAt.In(campLocation()).Format(uploadTimeLayout),
		"database_uploaded", held.UploadedAt.In(campLocation()).Format(uploadTimeLayout),
	}
}

// requestProcessingHeld reports whether request processing that follows the CSV import must stand
// down because the import refuses the file on disk. Processing reads only the database and deletes
// nothing on the file's account, so a file or record that cannot be read does not hold it.
func requestProcessingHeld(app core.App, year int) bool {
	file, _, err := storedUpload(bunkRequestsCSVPath(app, year), year)
	if err != nil || file == nil {
		return false
	}
	held, err := heldUpload(app, year)
	if err != nil {
		slog.Warn("process_requests: could not check the stored CSV against the database", "year", year, "error", err)
		return false
	}
	if !file.olderThan(held) {
		return false
	}
	slog.Info("process_requests: skipped, because the CSV import before it refused an older file",
		append([]any{"year", year}, uploadTimes(file, held)...)...)
	return true
}

// ── A file that leaves out most campers ────────────────────────────────────────────────────

// An import deletes the answers and requests of a camper the file does not name, so a report
// filtered to one session, or a file cut short, would empty the season. Owner, 2026-12-23: refuse a
// file that covers fewer than half the campers who already have answers.
func leavesOutMost(covered, stored int) bool {
	return covered*2 < stored
}

// enrolledCampersWithAnswers is who a season's next file is expected to name: every camper with a
// stored answer who is still enrolled. One who left is meant to be missing from it.
func enrolledCampersWithAnswers(app core.App, year int) (map[int]bool, error) {
	var ids []int
	err := app.DB().NewQuery(`
		SELECT DISTINCT p.cm_id
		FROM original_bunk_requests o
		JOIN persons p ON p.id = o.requester
		JOIN attendees a ON a.person_id = p.cm_id AND a.year = o.year AND a.status_id = 2
		WHERE o.year = {:year}`).Bind(dbx.Params{"year": year}).Column(&ids)
	if err != nil {
		return nil, fmt.Errorf("reading which campers have answers: %w", err)
	}
	out := make(map[int]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

// countCovered is how many of the wanted campers the file names.
func countCovered(inFile, wanted map[int]bool) int {
	covered := 0
	for id := range wanted {
		if inFile[id] {
			covered++
		}
	}
	return covered
}

// csvPersonIDsIn is every camper an uploaded file names.
func csvPersonIDsIn(csvData []byte) map[int]bool {
	reader := csv.NewReader(bytes.NewReader(csvData))
	reader.LazyQuotes = true
	reader.TrimLeadingSpace = true
	reader.FieldsPerRecord = -1
	ids := map[int]bool{}
	column := -1
	for {
		row, err := reader.Read()
		if err != nil {
			return ids // the end, or a row the import stops at too
		}
		if column < 0 {
			column = slices.IndexFunc(row, func(h string) bool {
				return strings.EqualFold(strings.TrimSpace(h), "PersonID")
			})
			if column < 0 {
				return ids
			}
			continue
		}
		if column < len(row) {
			if id, err := strconv.Atoi(strings.TrimSpace(row[column])); err == nil {
				ids[id] = true
			}
		}
	}
}
