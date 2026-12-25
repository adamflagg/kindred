package sync

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// writeUploadMetadataFile puts contents where the upload handler keeps its metadata, in a fresh data dir.
func writeUploadMetadataFile(t *testing.T, contents string) (dataDir string) {
	t.Helper()
	dataDir = t.TempDir()
	csvDir := filepath.Join(dataDir, "bunk_requests")
	if err := os.MkdirAll(csvDir, 0750); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(csvDir, "upload_metadata.json"), []byte(contents), 0600); err != nil {
		t.Fatalf("write: %v", err)
	}
	return dataDir
}

func readUploads(t *testing.T, dataDir string) map[int]BunkRequestsUploadMetadata {
	t.Helper()
	got, err := readBunkRequestsUploads(dataDir)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	return got
}

// recordUpload files an upload as the upload handler does.
func recordUpload(t *testing.T, dataDir string, year int, filename string, at time.Time) {
	t.Helper()
	if err := writeUploadMetadata(filepath.Join(dataDir, "bunk_requests"), &uploadMetadataFile{
		BunkRequestsUploadMetadata: BunkRequestsUploadMetadata{Filename: filename, UploadedAt: at.Format(time.RFC3339)},
		Size:                       10,
		HeaderCount:                5,
		Year:                       year,
	}); err != nil {
		t.Fatalf("record: %v", err)
	}
}

func TestReadBunkRequestsUploads_Missing(t *testing.T) {
	t.Parallel()
	if got := readUploads(t, t.TempDir()); len(got) != 0 {
		t.Fatalf("expected no uploads on missing metadata, got %+v", got)
	}
}

// The file as every upload before this wrote it: one season, named by its year.
func TestReadBunkRequestsUploads_SingleSeasonFile(t *testing.T) {
	t.Parallel()
	dataDir := writeUploadMetadataFile(t, `{
		"filename": "BunkRequests_2026-05-04.csv",
		"uploaded_at": "2026-05-04T14:13:22Z",
		"size": 12345,
		"header_count": 42,
		"year": 2026
	}`)
	want := map[int]BunkRequestsUploadMetadata{
		2026: {Filename: "BunkRequests_2026-05-04.csv", UploadedAt: "2026-05-04T14:13:22Z"},
	}
	if got := readUploads(t, dataDir); !reflect.DeepEqual(got, want) {
		t.Errorf("uploads = %+v, want %+v", got, want)
	}
}

func TestReadBunkRequestsUploads_InvalidJSON(t *testing.T) {
	t.Parallel()
	if _, err := readBunkRequestsUploads(writeUploadMetadataFile(t, "not json")); err == nil {
		t.Fatal("expected parse error on invalid JSON, got nil")
	}
}

// An upload for one season used to overwrite the other's date.
func TestWriteUploadMetadata_KeepsEverySeason(t *testing.T) {
	t.Parallel()
	dataDir := writeUploadMetadataFile(t,
		`{"filename": "spring.csv", "uploaded_at": "2026-05-04T14:13:22Z", "year": 2026}`)
	record := func(year int, filename string, at time.Time) {
		t.Helper()
		recordUpload(t, dataDir, year, filename, at)
	}
	record(2027, "first.csv", time.Date(2027, 3, 1, 9, 0, 0, 0, time.UTC))
	record(2027, "second.csv", time.Date(2027, 3, 2, 9, 0, 0, 0, time.UTC))

	want := map[int]BunkRequestsUploadMetadata{
		2026: {Filename: "spring.csv", UploadedAt: "2026-05-04T14:13:22Z"},
		2027: {Filename: "second.csv", UploadedAt: "2027-03-02T09:00:00Z"},
	}
	if got := readUploads(t, dataDir); !reflect.DeepEqual(got, want) {
		t.Errorf("uploads = %+v, want %+v", got, want)
	}

	// The newest upload also stays at the top of the file, as it always was.
	raw, err := os.ReadFile(filepath.Join(dataDir, "bunk_requests", "upload_metadata.json"))
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	for _, field := range []string{`"filename": "second.csv"`, `"size": 10`, `"header_count": 5`, `"year": 2027`} {
		if !strings.Contains(string(raw), field) {
			t.Errorf("metadata file lacks %s:\n%s", field, raw)
		}
	}
}

// A damaged file must not stop the next upload's date being kept.
func TestWriteUploadMetadata_ReplacesUnreadableFile(t *testing.T) {
	t.Parallel()
	dataDir := writeUploadMetadataFile(t, "not json")
	at := time.Date(2027, 3, 1, 9, 0, 0, 0, time.UTC)
	recordUpload(t, dataDir, 2027, "first.csv", at)
	want := map[int]BunkRequestsUploadMetadata{2027: {Filename: "first.csv", UploadedAt: "2027-03-01T09:00:00Z"}}
	if got := readUploads(t, dataDir); !reflect.DeepEqual(got, want) {
		t.Errorf("uploads = %+v, want %+v", got, want)
	}
}

// statusUploads is what the sync status tells the top bar: each season's newest upload, by year.
func statusUploads(t *testing.T, scheduler *Scheduler) map[string]BunkRequestsUploadMetadata {
	t.Helper()
	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodGet, "/", http.NoBody)
	resp := httptest.NewRecorder()
	re.Response = resp
	if err := handleSyncStatus(re, scheduler); err != nil {
		t.Fatal(err)
	}
	var payload struct {
		Uploads map[string]BunkRequestsUploadMetadata `json:"_bunk_requests_uploads"`
	}
	if err := json.Unmarshal(resp.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	return payload.Uploads
}

// Through the real handlers: each season's upload keeps its own date in the sync status, whatever
// season the last file was for. The top bar shows the viewed season's, and nothing when it has none.
func TestSyncStatusNamesEachSeasonsUpload(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)
	o, _ := newRecordingOrchestrator(t, nil, newTestCampMinderClient(t, 2027), "bunk_requests")
	scheduler := &Scheduler{app: app, orchestrator: o}

	if got := statusUploads(t, scheduler); len(got) != 0 {
		t.Fatalf("no file was ever uploaded, got %+v", got)
	}

	for _, year := range []string{"2026", "2027"} {
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		part, _ := form.CreateFormFile("file", year+".csv")
		_, _ = part.Write([]byte("PersonID,Last Name,First Name\n1000001,Doe,Pat\n"))
		_ = form.Close()
		re := &core.RequestEvent{}
		re.Request = httptest.NewRequest(http.MethodPost, "/?year="+year, &body)
		re.Request.Header.Set("Content-Type", form.FormDataContentType())
		resp := httptest.NewRecorder()
		re.Response = resp
		if err := handleBunkRequestsUpload(re, scheduler); err != nil {
			t.Fatal(err)
		}
		if resp.Code != http.StatusOK {
			t.Fatalf("upload got %d: %s", resp.Code, resp.Body.String())
		}
	}
	got := statusUploads(t, scheduler)
	if len(got) != 2 || got["2026"].Filename != "2026.csv" || got["2027"].Filename != "2027.csv" {
		t.Errorf("uploads = %+v, want 2026.csv under 2026 and 2027.csv under 2027", got)
	}
}

// The top bar and the import's older-file guard read one record: what an upload writes for its
// season is what both say, for each of the two synced seasons.
func TestStatusAndImportGuardReadTheSameUploads(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // 2027 and 2026 are synced
	f := newUploadFixture(t)
	sent2026 := time.Now().AddDate(0, 0, -30).Truncate(time.Second)
	f.putFile(t, 2026, newerCSV, sent2026) // written before each season had its own entry
	f.uploadThroughTheButton(t, 2027, newerCSV)

	shown := statusUploads(t, &Scheduler{app: f.app, orchestrator: f.o})
	if len(shown) != 2 {
		t.Errorf("the status names %d seasons (%+v), want 2026 and 2027", len(shown), shown)
	}
	for _, year := range []int{2026, 2027} {
		guard := storedUploadTime(t, f, year)
		if got := shown[strconv.Itoa(year)].UploadedAt; got != guard.Format(time.RFC3339) {
			t.Errorf("%d: the status says %q, the import guard %v", year, got, guard)
		}
	}
	if got := storedUploadTime(t, f, 2026); !got.Equal(sent2026) {
		t.Errorf("2026's file is dated %v, want when it was sent, %v", got, sent2026)
	}
}
