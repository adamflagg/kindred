package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// The tests in this file pin the guard on the stored bunk-request CSV. The file lives on disk and
// the notes it fills live in the database, so a database copied down from another server, or a disk
// restored from an older backup, leaves an old file beside newer notes. The import used to treat
// that file as the truth and delete every note it does not have.

const (
	uploadYear = 2026
	// uploadStaysCM is in every file. Their second answer is blank in the older one.
	uploadStaysCM = 9002
	// uploadNewCM has answers and requests that only the newer file knows about:
	// purgeOrphanedRequests' camper.
	uploadNewCM = 9001
	// uploadZombieCM has a request but no answers, and is in no file: purgeZombieBRs' camper.
	uploadZombieCM = 9003
)

const (
	csvHeader = "PersonID,Last Name,First Name,Share Bunk With,BunkingNotes Notes\n"
	newerCSV  = csvHeader +
		"9001,Birdsong,Pilar,wants to bunk with Quiana Voss,\n" +
		"9002,Voss,Quiana,wants to bunk with Pilar Birdsong,sleeps better on a bottom bunk\n"
	olderCSV = csvHeader + "9002,Voss,Quiana,wants to bunk with Pilar Birdsong,\n"
)

// uploadFixture is one server: its database and its bunk_requests folder.
type uploadFixture struct {
	app core.App
	o   *Orchestrator
	dir string
	now time.Time // when the imports run; zero for the real time
}

func newUploadFixture(t *testing.T) *uploadFixture {
	t.Helper()
	app := newRequestImportTestApp(t)
	answers, err := app.FindCollectionByNameOrId("original_bunk_requests")
	if err != nil {
		t.Fatalf("find original_bunk_requests: %v", err)
	}
	answers.Fields.Add(&core.TextField{Name: "content_hash"}, &core.TextField{Name: "processed"},
		&core.BoolField{Name: "content_changed"})
	if err = app.Save(answers); err != nil {
		t.Fatalf("save original_bunk_requests: %v", err)
	}
	requests, err := app.FindCollectionByNameOrId("bunk_requests")
	if err != nil {
		t.Fatalf("find bunk_requests: %v", err)
	}
	requests.Fields.Add(&core.JSONField{Name: "metadata"}, &core.BoolField{Name: "staff_touched"})
	for _, name := range []string{"request_type", "age_preference_target", "status", "disposition_reason", "merged_into"} {
		requests.Fields.Add(&core.TextField{Name: name})
	}
	if err = app.Save(requests); err != nil {
		t.Fatalf("save bunk_requests: %v", err)
	}
	for _, cmID := range []int{uploadNewCM, uploadStaysCM, uploadZombieCM} {
		saveRec(t, app, "persons", map[string]any{"cm_id": cmID})
		enrollInSeason(t, app, cmID, uploadYear)
	}
	dir := filepath.Join(app.DataDir(), "bunk_requests")
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatalf("make the upload folder: %v", err)
	}
	return &uploadFixture{app: app, o: newAppOrchestrator(t, app), dir: dir}
}

// putFile puts one season's CSV on this server's disk, as uploaded at the given time.
func (f *uploadFixture) putFile(t *testing.T, year int, csv string, uploadedAt time.Time) {
	t.Helper()
	path := filepath.Join(f.dir, fmt.Sprintf("%d_latest.csv", year))
	if err := os.WriteFile(path, []byte(csv), 0o600); err != nil {
		t.Fatalf("write CSV: %v", err)
	}
	if err := os.Chtimes(path, uploadedAt, uploadedAt); err != nil {
		t.Fatalf("date the CSV: %v", err)
	}
	meta, err := json.Marshal(map[string]any{
		"filename": "requests.csv", "uploaded_at": uploadedAt.Format(time.RFC3339), "year": year,
	})
	if err != nil {
		t.Fatalf("encode metadata: %v", err)
	}
	if err := os.WriteFile(filepath.Join(f.dir, "upload_metadata.json"), meta, 0o600); err != nil {
		t.Fatalf("write metadata: %v", err)
	}
}

// removeFiles empties the upload folder, as on a machine nobody has uploaded to.
func (f *uploadFixture) removeFiles(t *testing.T) {
	t.Helper()
	if err := os.RemoveAll(f.dir); err != nil {
		t.Fatalf("empty the upload folder: %v", err)
	}
}

// night runs the import through the orchestrator, so the run is recorded as a real one is.
func (f *uploadFixture) night(t *testing.T, year int) *BunkRequestsSync {
	t.Helper()
	s := NewBunkRequestsSync(f.app, newParallelTestCampMinderClient(t, year))
	if !f.now.IsZero() {
		s.now = func() time.Time { return f.now }
	}
	err := f.o.RunSingleSyncWithService(context.Background(), "bunk_requests", s, newBatch(triggerDaily).forYear(year))
	if err != nil {
		t.Fatalf("start bunk_requests: %v", err)
	}
	f.o.runs.Wait()
	return s
}

// seedRequests adds the requests the AI made from the newer upload, and one with no answers left.
func (f *uploadFixture) seedRequests(t *testing.T) {
	t.Helper()
	for _, cmID := range []int{uploadNewCM, uploadZombieCM} {
		seedZombieBR(t, f.app, cmID, uploadYear, "bunk_request_form", []string{"bunk_request_form"})
	}
}

// want checks how many answers and requests the season holds.
func (f *uploadFixture) want(t *testing.T, when string, year, wantAnswers, wantRequests int) {
	t.Helper()
	answers, err := f.app.FindRecordsByFilter("original_bunk_requests", fmt.Sprintf("year = %d", year), "", 0, 0)
	if err != nil {
		t.Fatalf("query answers: %v", err)
	}
	if len(answers) != wantAnswers {
		t.Errorf("%s: %d answers stored, want %d", when, len(answers), wantAnswers)
	}
	if got := countBRs(t, f.app, fmt.Sprintf("year = %d", year)); got != wantRequests {
		t.Errorf("%s: %d requests stored, want %d", when, got, wantRequests)
	}
}

// newCopiedDownFixture is the reported bug's starting point: the database was filled from the newer
// upload, and the file beside it is this machine's own older one.
func newCopiedDownFixture(t *testing.T) (f *uploadFixture, older, newer time.Time) {
	t.Helper()
	newer = time.Now().Add(-time.Hour).Truncate(time.Second)
	older = newer.AddDate(0, 0, -9)
	f = newUploadFixture(t)
	f.putFile(t, uploadYear, newerCSV, newer)
	f.night(t, uploadYear)
	f.seedRequests(t)
	f.want(t, "after the newer upload", uploadYear, 3, 2)
	f.putFile(t, uploadYear, olderCSV, older)
	return f, older, newer
}

func TestBunkRequestsSync_AnOlderFileChangesNothing(t *testing.T) {
	t.Parallel()
	f, _, _ := newCopiedDownFixture(t)

	// Twice: the refused run must not make the older file the one on record.
	for _, when := range []string{"after the first night", "after the second night"} {
		s := f.night(t, uploadYear)
		f.want(t, when, uploadYear, 3, 2)
		if !s.Stats.IsNoOp() || !s.WasSuccessful() {
			t.Errorf("%s: successful = %v, Stats = %+v; want a successful no-op", when, s.WasSuccessful(), s.Stats)
		}
	}
}

func TestBunkRequestsSync_AnOlderFileIsRefusedWithBothUploadTimes(t *testing.T) {
	f, older, newer := newCopiedDownFixture(t)
	logs := captureSweepLogs(t)

	f.night(t, uploadYear)

	var warnings []string
	for line := range strings.Lines(logs.String()) {
		if strings.Contains(line, "level=WARN") && strings.Contains(line, "bunk_requests") {
			warnings = append(warnings, line)
		}
	}
	if len(warnings) != 1 {
		t.Fatalf("%d warnings, want exactly one; log:\n%s", len(warnings), logs)
	}
	for name, at := range map[string]time.Time{"file": older, "database": newer} {
		if want := at.In(campLocation()).Format("2006-01-02 15:04 MST"); !strings.Contains(warnings[0], want) {
			t.Errorf("the warning does not give the %s's upload time %q: %s", name, want, warnings[0])
		}
	}
}

// Manage > Sync says when the last run refused an older file, with both upload times, and stops once a
// newer file is imported. It must survive a restart, when the page reads the recorded run instead.
func TestSyncStatus_CarriesTheRefusalOfAnOlderFile(t *testing.T) {
	t.Parallel()
	f, older, newer := newCopiedDownFixture(t)
	addEverySyncRunsColumn(t, f.app)
	want := func(when string, refused *RefusedUpload) {
		t.Helper()
		for server, o := range map[string]*Orchestrator{"running": f.o, "restarted": newAppOrchestrator(t, f.app)} {
			statuses := resolveServiceStatusesForSeason(o, []string{"bunk_requests"}, uploadYear, uploadYear)
			status, ok := statuses["bunk_requests"].(*Status)
			if !ok {
				t.Fatalf("%s, %s server: no bunk_requests run in the payload: %v", when, server, statuses)
			}
			got := status.Summary.SubStats[csvSubStats].Refused
			switch {
			case refused == nil && got != nil:
				t.Errorf("%s, %s server: still says a file was refused: %+v", when, server, got)
			case refused != nil && got == nil:
				t.Errorf("%s, %s server: does not say the file was refused", when, server)
			case refused != nil && (!got.FileUploadedAt.Equal(refused.FileUploadedAt) ||
				!got.KeptUploadedAt.Equal(refused.KeptUploadedAt)):
				t.Errorf("%s, %s server: refused = %+v, want %+v", when, server, got, refused)
			}
		}
	}
	want("after the newer upload", nil)

	refusal := &RefusedUpload{FileUploadedAt: older, KeptUploadedAt: newer}
	f.night(t, uploadYear)
	want("after the first refused night", refusal)
	f.night(t, uploadYear)
	want("after the second refused night", refusal)

	f.putFile(t, uploadYear, olderCSV, newer.Add(time.Minute))
	f.night(t, uploadYear)
	want("after a newer upload", nil)
}

// addEverySyncRunsColumn gives a fixture's cut-down sync_runs the columns the status payload reads after a
// restart, from the one fixture that is pinned to the migration.
func addEverySyncRunsColumn(t *testing.T, app core.App) {
	t.Helper()
	full, err := newSyncRunsApp(t).FindCollectionByNameOrId(syncRunsCollection)
	if err != nil {
		t.Fatalf("find the full sync_runs: %v", err)
	}
	runs, err := app.FindCollectionByNameOrId(syncRunsCollection)
	if err != nil {
		t.Fatalf("find sync_runs: %v", err)
	}
	for _, field := range full.Fields {
		if runs.Fields.GetByName(field.GetName()) == nil {
			runs.Fields.Add(field)
		}
	}
	if err := app.Save(runs); err != nil {
		t.Fatalf("save sync_runs: %v", err)
	}
}

func TestBunkRequestsSync_ANewerUploadRunsAsBefore(t *testing.T) {
	t.Parallel()
	f, _, newer := newCopiedDownFixture(t)
	f.putFile(t, uploadYear, olderCSV, newer.Add(time.Minute))

	f.night(t, uploadYear)
	// The answers the new file leaves out go, with their requests.
	f.want(t, "after a genuine new upload", uploadYear, 1, 0)
}

// Staff who mean to go back to an earlier export upload it again: what counts is when they sent it,
// not how old its contents are.
func TestBunkRequestsSync_AnOlderExportStaffUploadAgainRuns(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // 2026 is one of the two seasons an upload may name
	f, _, _ := newCopiedDownFixture(t)

	f.uploadThroughTheButton(t, uploadYear, olderCSV)
	f.night(t, uploadYear)
	f.want(t, "after staff sent the older export again", uploadYear, 1, 0)
}

// uploadThroughTheButton uploads a CSV as staff do, without the import that follows.
func (f *uploadFixture) uploadThroughTheButton(t *testing.T, year int, csv string) {
	t.Helper()
	if resp := f.postUpload(t, year, csv); resp.Code != http.StatusOK {
		t.Fatalf("upload got %d: %s", resp.Code, resp.Body.String())
	}
}

// postUpload posts a CSV to the upload endpoint and returns its answer.
func (f *uploadFixture) postUpload(t *testing.T, year int, csv string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("file", "requests.csv")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte(csv))
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost, fmt.Sprintf("/?year=%d", year), &body)
	re.Request.Header.Set("Content-Type", form.FormDataContentType())
	resp := httptest.NewRecorder()
	re.Response = resp
	if err := handleBunkRequestsUpload(re, &Scheduler{app: f.app, orchestrator: f.o}); err != nil {
		t.Fatal(err)
	}
	return resp
}

// storedUploadTime is when the season's file on this server's disk was uploaded.
func storedUploadTime(t *testing.T, f *uploadFixture, year int) time.Time {
	t.Helper()
	upload, _, err := storedUpload(bunkRequestsCSVPath(f.app, year), year)
	if err != nil {
		t.Fatalf("read the stored upload: %v", err)
	}
	return upload.UploadedAt
}

// The first night after this ships, no run has recorded an upload yet.
func TestBunkRequestsSync_WithNoUploadOnRecordTheFileRuns(t *testing.T) {
	t.Parallel()
	f, _, _ := newCopiedDownFixture(t)
	runs, err := f.app.FindRecordsByFilter(syncRunsCollection, "service = 'bunk_requests'", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, run := range runs {
		run.Set("sub_stats", nil)
		if err := f.app.Save(run); err != nil {
			t.Fatal(err)
		}
	}

	f.night(t, uploadYear)
	f.want(t, "with nothing on record", uploadYear, 1, 0)
}

// A machine with no file has nothing to import, and forgets nothing: the older file is still
// refused if it turns up later.
func TestBunkRequestsSync_AMachineWithNoFileLeavesTheNotesAlone(t *testing.T) {
	t.Parallel()
	f, older, _ := newCopiedDownFixture(t)
	f.removeFiles(t)

	s := f.night(t, uploadYear)
	f.want(t, "with no file", uploadYear, 3, 2)
	if !s.WasSuccessful() || !s.Stats.IsNoOp() {
		t.Errorf("successful = %v, Stats = %+v; want a successful no-op", s.WasSuccessful(), s.Stats)
	}

	if err := os.MkdirAll(f.dir, 0o750); err != nil {
		t.Fatal(err)
	}
	f.putFile(t, uploadYear, olderCSV, older)
	f.night(t, uploadYear)
	f.want(t, "after the older file came back", uploadYear, 3, 2)
}

// Each season is judged by its own upload: a re-run of a closed season imports its own, much
// older file though a newer season's is on record, and is refused only for an older one of its own.
func TestBunkRequestsSync_AClosedSeasonIsJudgedByItsOwnUpload(t *testing.T) {
	t.Parallel()
	f, _, newer := newCopiedDownFixture(t)
	const closed = 2023
	if !isClosedSeason(closed, time.Now()) {
		t.Fatalf("%d is not a closed season", closed)
	}
	for _, cmID := range []int{uploadNewCM, uploadStaysCM} {
		enrollInSeason(t, f.app, cmID, closed)
	}
	addAttendeeSyncRun(t, f.app, attendeeSyncRunSeed{Year: closed, Started: laterNight})
	closedUpload := newer.AddDate(-3, 0, 0)
	closedCSV := strings.ReplaceAll(newerCSV, "wants to bunk with", "hopes to share with")
	f.putFile(t, closed, closedCSV, closedUpload)

	f.night(t, closed)
	f.want(t, "after the closed season's run", closed, 3, 0)
	f.want(t, "the open season", uploadYear, 3, 2)

	f.putFile(t, closed, olderCSV, closedUpload.AddDate(0, 0, -1))
	f.night(t, closed)
	f.want(t, "after the closed season's older file", closed, 3, 0)
}

// The same file copied by hand, without its upload time, is still the upload on record.
func TestBunkRequestsSync_TheFileOnRecordRunsWhateverItsDate(t *testing.T) {
	t.Parallel()
	f, older, _ := newCopiedDownFixture(t)
	f.putFile(t, uploadYear, newerCSV, older)
	seedOBRFor(t, f, uploadZombieCM)

	f.night(t, uploadYear)
	// The import ran: the answer that is not in the file went, with that camper's request.
	f.want(t, "after the same file, dated older", uploadYear, 3, 1)
}

// Importing that copy must not move the record back to the copy's date: a file uploaded in between
// would no longer read as older, and would delete the notes.
func TestBunkRequestsSync_ACopyOfTheFileOnRecordKeepsItsUploadTime(t *testing.T) {
	t.Parallel()
	f, older, _ := newCopiedDownFixture(t)
	f.putFile(t, uploadYear, newerCSV, older)
	f.night(t, uploadYear)
	// The import ran, so the request with no answers behind it went.
	f.want(t, "after the copy ran", uploadYear, 3, 1)

	f.putFile(t, uploadYear, olderCSV, older)
	f.night(t, uploadYear)
	f.want(t, "after this machine's own file came back", uploadYear, 3, 1)
}

// seedOBRFor adds an answer for a stored person.
func seedOBRFor(t *testing.T, f *uploadFixture, cmID int) {
	t.Helper()
	person, err := f.app.FindFirstRecordByData("persons", "cm_id", cmID)
	if err != nil {
		t.Fatalf("find person %d: %v", cmID, err)
	}
	saveRec(t, f.app, "original_bunk_requests", map[string]any{
		"requester": person.Id, "year": uploadYear, "field": "bunk_request_form", "content": "wants a friend nearby",
	})
}

// Not knowing which upload the database holds is not the same as it holding none.
func TestBunkRequestsSync_AnUnreadableRecordStopsTheImport(t *testing.T) {
	t.Parallel()
	f, _, _ := newCopiedDownFixture(t)
	runs, err := f.app.FindCollectionByNameOrId(syncRunsCollection)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.app.Delete(runs); err != nil {
		t.Fatal(err)
	}

	s := NewBunkRequestsSync(f.app, newParallelTestCampMinderClient(t, uploadYear))
	if err := s.Sync(context.Background()); err == nil {
		t.Error("the import ran without knowing which upload the database holds")
	}
	f.want(t, "after the failed run", uploadYear, 3, 2)
}

// Request processing follows the import, so it stands down with it. A run staff start by hand
// reads only the database, which is right, and goes ahead.
func TestProcessRequests_StandsDownWithARefusedFile(t *testing.T) {
	capture := &processorCapture{}
	capture.serve(t)
	f, _, newer := newCopiedDownFixture(t)

	process := func(trigger string) int {
		t.Helper()
		before := len(capture.waitFor(t, 0))
		p := NewRequestProcessor(f.app)
		p.Year, p.Trigger = uploadYear, trigger
		if err := p.Sync(context.Background()); err != nil {
			t.Fatalf("process_requests (%q): %v", trigger, err)
		}
		if !p.SyncSuccessful {
			t.Errorf("process_requests (%q) did not finish cleanly", trigger)
		}
		return len(capture.waitFor(t, 0)) - before
	}

	for _, trigger := range []string{"scheduled", "upload"} {
		if got := process(trigger); got != 0 {
			t.Errorf("a %s run processed requests after the older file was refused", trigger)
		}
	}
	if got := process(""); got != 1 {
		t.Errorf("a run started by hand made %d calls, want 1", got)
	}

	f.putFile(t, uploadYear, olderCSV, newer.Add(time.Minute))
	if got := process("scheduled"); got != 1 {
		t.Errorf("with a newer upload the scheduled run made %d calls, want 1", got)
	}
}

// sync_runs is pruned after ninety days. The run that says which upload a season's notes came from
// outlives that, or a server left off for a season would trust any old file.
func TestSyncRunPruneKeepsTheUploadOnRecord(t *testing.T) {
	t.Parallel()
	f, _, _ := newCopiedDownFixture(t)
	long := time.Now().AddDate(0, 0, -(SyncRunRetentionDays + 10))
	runs, err := f.app.FindRecordsByFilter(syncRunsCollection, "service = 'bunk_requests'", "", 0, 0)
	if err != nil || len(runs) != 1 {
		t.Fatalf("found %d bunk_requests runs (%v), want 1", len(runs), err)
	}
	runs[0].Set("started", long)
	if err = f.app.Save(runs[0]); err != nil {
		t.Fatal(err)
	}
	// An earlier upload's run, and one that recorded none: both go.
	for _, subs := range []any{
		map[string]any{"csv": map[string]any{"upload": map[string]any{
			"uploaded_at": "2026-01-01T00:00:00Z", "content_hash": "earlier"}}},
		nil,
	} {
		saveRec(t, f.app, syncRunsCollection, map[string]any{
			"service": "bunk_requests", "year": uploadYear, "status": statusSuccess,
			"started": long.AddDate(0, 0, -1), "sub_stats": subs,
		})
	}

	f.o.pruneSyncRuns()

	left, err := f.app.FindRecordsByFilter(syncRunsCollection, "service = 'bunk_requests'", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(left) != 1 || left[0].Id != runs[0].Id {
		t.Errorf("%d bunk_requests runs left, want only the one that holds the season's upload", len(left))
	}
	f.night(t, uploadYear)
	f.want(t, "after the prune", uploadYear, 3, 2)
}

// upload_metadata.json is one file for every season. Uploading for one season must not lose when
// another season's file was sent, or that file would be dated by its copy date on disk.
func TestUploadMetadataKeepsEachSeasonsUploadTime(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // 2027 and 2026 are synced
	f := newUploadFixture(t)
	sent2026 := time.Now().AddDate(0, 0, -30).Truncate(time.Second)
	f.putFile(t, 2026, newerCSV, sent2026) // the format before this change: one season's time
	copied := time.Now()
	if err := os.Chtimes(filepath.Join(f.dir, "2026_latest.csv"), copied, copied); err != nil {
		t.Fatal(err)
	}

	f.uploadThroughTheButton(t, 2027, newerCSV)
	f.uploadThroughTheButton(t, 2027, olderCSV)

	if got := storedUploadTime(t, f, 2026); !got.Equal(sent2026) {
		t.Errorf("2026's file is dated %v, want when it was sent, %v", got, sent2026)
	}
	if got := storedUploadTime(t, f, 2027); time.Since(got) > time.Minute {
		t.Errorf("2027's file is dated %v, want now", got)
	}
	uploads, err := readBunkRequestsUploads(f.app.DataDir())
	if err != nil || uploads[2027].Filename != "requests.csv" {
		t.Errorf("the status payload's uploads = %+v (%v), want 2027's latest", uploads, err)
	}
}

// An upload whose time can't be recorded would be judged by the last one's, and could be refused as
// older while staff read that it went through.
func TestBunkRequestsUpload_FailsWhenItsTimeCannotBeRecorded(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	f := newUploadFixture(t)
	// A folder where the metadata file goes: it can be neither read nor written.
	if err := os.Mkdir(filepath.Join(f.dir, "upload_metadata.json"), 0o750); err != nil {
		t.Fatal(err)
	}

	resp := f.postUpload(t, uploadYear, newerCSV)
	if resp.Code != http.StatusInternalServerError || !strings.Contains(resp.Body.String(), "upload it again") {
		t.Errorf("upload got %d: %s, want a 500 that says to upload it again", resp.Code, resp.Body.String())
	}
}

// With no upload time for the season, the file's own date stands in.
func TestStoredUploadFallsBackToTheFilesDate(t *testing.T) {
	t.Parallel()
	f := newUploadFixture(t)
	at := time.Now().AddDate(0, 0, -3).Truncate(time.Second)
	for name, metadata := range map[string]string{
		"no metadata":        "",
		"another season's":   `{"uploaded_at": "2026-01-01T00:00:00Z", "year": 2025}`,
		"unreadable":         `{not json`,
		"no usable time":     `{"uploaded_at": "yesterday", "year": 2026}`,
		"season has no time": `{"uploaded_at": "2026-01-01T00:00:00Z", "year": 2025, "seasons": {"2026": {}}}`,
	} {
		f.putFile(t, uploadYear, newerCSV, at)
		path := filepath.Join(f.dir, "upload_metadata.json")
		if metadata == "" {
			if err := os.Remove(path); err != nil {
				t.Fatal(err)
			}
		} else if err := os.WriteFile(path, []byte(metadata), 0o600); err != nil {
			t.Fatal(err)
		}
		if got := storedUploadTime(t, f, uploadYear); !got.Equal(at) {
			t.Errorf("%s: the file is dated %v, want its own date %v", name, got, at)
		}
	}
}
