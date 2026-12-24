package sync

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// BunkRequestsUploadMetadata is the subset of upload_metadata.json exposed to
// the frontend. The on-disk file may contain additional fields (size,
// header_count, year, seasons) that are intentionally ignored here.
type BunkRequestsUploadMetadata struct {
	Filename   string `json:"filename"`
	UploadedAt string `json:"uploaded_at"`
}

// uploadMetadataFile is the whole of upload_metadata.json. The top-level fields describe the latest
// upload of any season, which is what the frontend shows. Seasons keeps each season's own upload
// time, because the two synced seasons share this one file and the import has to know when each
// season's CSV was sent (bunk_upload_guard.go).
type uploadMetadataFile struct {
	BunkRequestsUploadMetadata
	Size        int                                   `json:"size"`
	HeaderCount int                                   `json:"header_count"`
	Year        int                                   `json:"year"`
	Seasons     map[string]BunkRequestsUploadMetadata `json:"seasons,omitempty"`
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

// readBunkRequestsUploadMetadata reads the latest upload's metadata from
// the given data dir. Returns (nil, nil) when the file is absent — the typical
// state before the first CSV upload of a season.
func readBunkRequestsUploadMetadata(dataDir string) (*BunkRequestsUploadMetadata, error) {
	meta, err := readUploadMetadataFile(filepath.Join(dataDir, "bunk_requests"))
	if meta == nil || err != nil {
		return nil, err
	}
	return &meta.BunkRequestsUploadMetadata, nil
}

// season is one season's own upload. A file written before Seasons existed has only the latest
// upload's, in its top-level fields.
func (m *uploadMetadataFile) season(year int) (BunkRequestsUploadMetadata, bool) {
	if own, ok := m.Seasons[strconv.Itoa(year)]; ok {
		return own, true
	}
	return m.BunkRequestsUploadMetadata, m.Year == year
}

// writeUploadMetadata records an upload in upload_metadata.json, keeping the other seasons' entries.
func writeUploadMetadata(csvDir string, meta *uploadMetadataFile) error {
	seasons := map[string]BunkRequestsUploadMetadata{}
	before, err := readUploadMetadataFile(csvDir)
	if err != nil {
		slog.Warn("Upload metadata unreadable, starting it again", "error", err)
	} else if before != nil {
		for year, own := range before.Seasons {
			seasons[year] = own
		}
		if own, ok := before.season(before.Year); ok {
			seasons[strconv.Itoa(before.Year)] = own
		}
	}
	seasons[strconv.Itoa(meta.Year)] = meta.BunkRequestsUploadMetadata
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
	own, ok := meta.season(year)
	if !ok {
		return time.Time{}, false
	}
	at, err := time.Parse(time.RFC3339, own.UploadedAt)
	return at, err == nil
}
