package sync

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"time"
)

// BunkRequestsUploadMetadata is one season's newest bunk-request CSV upload: what the top bar says
// about it, and when the import takes its file to have been sent.
type BunkRequestsUploadMetadata struct {
	Filename   string `json:"filename"`
	UploadedAt string `json:"uploaded_at"`
}

// uploadMetadataFile is the whole of upload_metadata.json. The top-level fields describe the latest
// upload of any season. Seasons keeps each season's own, because the two synced seasons share this
// one file: the top bar shows the viewed season's, and the import has to know when each season's CSV
// was sent (bunk_upload_guard.go). Read it through uploads.
type uploadMetadataFile struct {
	BunkRequestsUploadMetadata
	Size        int                                `json:"size"`
	HeaderCount int                                `json:"header_count"`
	Year        int                                `json:"year"`
	Seasons     map[int]BunkRequestsUploadMetadata `json:"seasons,omitempty"`
}

// readUploadMetadataFile reads upload_metadata.json from the bunk_requests folder. Returns
// (nil, nil) when the file is absent — the typical state before the first CSV upload.
func readUploadMetadataFile(csvDir string) (*uploadMetadataFile, error) {
	data, err := os.ReadFile(filepath.Join(csvDir, uploadMetadataName)) //nolint:gosec // controlled dataDir
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("read upload metadata: %w", err)
	}

	var meta uploadMetadataFile
	if err := json.Unmarshal(data, &meta); err != nil {
		return nil, fmt.Errorf("parse upload metadata: %w", err)
	}
	return &meta, nil
}

const uploadMetadataName = "upload_metadata.json"

// uploads is each season's newest upload, by season year; a season that never had one is absent. A
// file written before Seasons existed has only the latest upload's, in its top-level fields.
func (m *uploadMetadataFile) uploads() map[int]BunkRequestsUploadMetadata {
	uploads := map[int]BunkRequestsUploadMetadata{}
	if m.Year != 0 {
		uploads[m.Year] = m.BunkRequestsUploadMetadata
	}
	maps.Copy(uploads, m.Seasons)
	return uploads
}

// readBunkRequestsUploads is every season's newest upload from the given data dir, nil before the first.
func readBunkRequestsUploads(dataDir string) (map[int]BunkRequestsUploadMetadata, error) {
	meta, err := readUploadMetadataFile(filepath.Join(dataDir, "bunk_requests"))
	if meta == nil || err != nil {
		return nil, err
	}
	return meta.uploads(), nil
}

// writeUploadMetadata records an upload in upload_metadata.json, keeping the other seasons' entries.
func writeUploadMetadata(csvDir string, meta *uploadMetadataFile) error {
	seasons := map[int]BunkRequestsUploadMetadata{}
	before, err := readUploadMetadataFile(csvDir)
	if err != nil {
		slog.Warn("Upload metadata unreadable, starting it again", "error", err)
	} else if before != nil {
		seasons = before.uploads()
	}
	seasons[meta.Year] = meta.BunkRequestsUploadMetadata
	meta.Seasons = seasons

	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return fmt.Errorf("encode upload metadata: %w", err)
	}
	if err := os.WriteFile(filepath.Join(csvDir, uploadMetadataName), data, 0600); err != nil {
		return fmt.Errorf("write upload metadata: %w", err)
	}
	return nil
}

// seasonUploadTime is when staff uploaded the season's CSV, false when the metadata cannot say.
func seasonUploadTime(csvDir string, year int) (time.Time, bool) {
	meta, err := readUploadMetadataFile(csvDir)
	if err != nil {
		slog.Warn("Upload metadata unreadable, dating the CSV by its own date", "year", year, "error", err)
	}
	if err != nil || meta == nil {
		return time.Time{}, false
	}
	own, ok := meta.uploads()[year]
	if !ok {
		return time.Time{}, false
	}
	at, err := time.Parse(time.RFC3339, own.UploadedAt)
	return at, err == nil
}
