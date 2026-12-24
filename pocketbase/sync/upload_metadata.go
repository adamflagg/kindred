package sync

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"
)

// BunkRequestsUploadMetadata is what the top bar says about one season's newest bunk-request CSV.
type BunkRequestsUploadMetadata struct {
	Filename   string `json:"filename"`
	UploadedAt string `json:"uploaded_at"`
}

// bunkRequestsUploadFile is bunk_requests/upload_metadata.json: the newest upload of any season at
// the top, and every season's own newest under Seasons. A file written before Seasons existed has
// the top part alone.
type bunkRequestsUploadFile struct {
	BunkRequestsUploadMetadata
	Size        int                                `json:"size"`
	HeaderCount int                                `json:"header_count"`
	Year        int                                `json:"year"`
	Seasons     map[int]BunkRequestsUploadMetadata `json:"seasons,omitempty"`
}

func bunkRequestsUploadPath(dataDir string) string {
	return filepath.Join(dataDir, "bunk_requests", "upload_metadata.json")
}

// readBunkRequestsUploads is each season's newest CSV upload, by season year. A season that never
// had one is absent; the map is nil when no season has.
func readBunkRequestsUploads(dataDir string) (map[int]BunkRequestsUploadMetadata, error) {
	data, err := os.ReadFile(bunkRequestsUploadPath(dataDir)) //nolint:gosec // path is composed from controlled dataDir
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("read upload metadata: %w", err)
	}

	var file bunkRequestsUploadFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("parse upload metadata: %w", err)
	}
	uploads := file.Seasons
	if uploads == nil {
		uploads = map[int]BunkRequestsUploadMetadata{}
	}
	if file.Year != 0 {
		uploads[file.Year] = file.BunkRequestsUploadMetadata
	}
	return uploads, nil
}

// recordBunkRequestsUpload files an upload as its season's newest, keeping every other season's.
func recordBunkRequestsUpload(dataDir string, year int, filename string, size, headerCount int, at time.Time) error {
	uploads, err := readBunkRequestsUploads(dataDir)
	if err != nil {
		// Unreadable, so there is nothing to keep; this upload's own date still is.
		slog.Warn("Replacing unreadable bunk_requests upload metadata", "error", err)
	}
	if uploads == nil {
		uploads = map[int]BunkRequestsUploadMetadata{}
	}
	upload := BunkRequestsUploadMetadata{Filename: filename, UploadedAt: at.Format(time.RFC3339)}
	uploads[year] = upload

	data, err := json.MarshalIndent(bunkRequestsUploadFile{
		BunkRequestsUploadMetadata: upload,
		Size:                       size,
		HeaderCount:                headerCount,
		Year:                       year,
		Seasons:                    uploads,
	}, "", "  ")
	if err != nil {
		return fmt.Errorf("encode upload metadata: %w", err)
	}
	if err := os.WriteFile(bunkRequestsUploadPath(dataDir), data, 0600); err != nil {
		return fmt.Errorf("write upload metadata: %w", err)
	}
	return nil
}
