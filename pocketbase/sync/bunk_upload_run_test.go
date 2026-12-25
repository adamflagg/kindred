package sync

import (
	"bytes"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// The tests in this file pin that no upload is lost: one that arrives while requests are being
// imported or processed is queued, imported and processed for its own season when that run ends, and
// the page is told which of the two happened.

// uploadAnswer is the part of the upload's answer the page reads.
type uploadAnswer struct {
	SyncStarted            bool `json:"sync_started"`
	ProcessRequestsStarted bool `json:"process_requests_started"`
	Queued                 bool `json:"queued"`
}

// uploadCSV uploads one season's CSV as the page does, asking for the import and the processing.
func uploadCSV(t *testing.T, app core.App, o *Orchestrator, year int) uploadAnswer {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("file", "requests.csv")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("PersonID,Last Name,First Name\n1000001,Voss,Quiana\n"))
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	contentType := form.FormDataContentType()
	re := &core.RequestEvent{}
	re.Request = httptest.NewRequest(http.MethodPost,
		fmt.Sprintf("/?year=%d&run_sync=true&run_process_requests=true", year), &body)
	re.Request.Header.Set("Content-Type", contentType)
	resp := httptest.NewRecorder()
	re.Response = resp
	if err := handleBunkRequestsUpload(re, &Scheduler{app: app, orchestrator: o}); err != nil {
		t.Fatal(err)
	}
	var got uploadAnswer
	if err := json.Unmarshal(resp.Body.Bytes(), &got); err != nil || resp.Code != http.StatusOK {
		t.Fatalf("upload got %d (%v): %s", resp.Code, err, resp.Body.String())
	}
	return got
}

// newUploadRuns is a recording orchestrator over a real database, with the jobs an upload runs.
func newUploadRuns(t *testing.T) (core.App, *Orchestrator, *seasonRecorder, *processorCapture) {
	t.Helper()
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	capture := &processorCapture{}
	capture.serve(t)
	app := newSyncRunsApp(t)
	o, rec := newRecordingOrchestrator(t, app, newTestCampMinderClient(t, 2027), "bunk_requests", "process_requests")
	return app, o, rec, capture
}

func waitUntilQuiet(t *testing.T, o *Orchestrator) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for o.IsAnyQueueBusy() || o.GetQueueLength() > 0 {
		if time.Now().After(deadline) {
			t.Fatalf("still busy, %d queued", o.GetQueueLength())
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestAnUploadWithNothingInItsWayStarts(t *testing.T) {
	app, o, rec, capture := newUploadRuns(t)
	if got := uploadCSV(t, app, o, 2027); got != (uploadAnswer{SyncStarted: true, ProcessRequestsStarted: true}) {
		t.Errorf("answered %+v, want both started and nothing queued", got)
	}
	capture.waitFor(t, 1)
	waitUntilQuiet(t, o)
	if n := rec.count("bunk_requests", 2027); n != 1 {
		t.Errorf("imported %d times, want 1", n)
	}
}

// Whichever job is in the way, and whichever season it is for, the queued upload is imported and
// processed for its own.
func TestAnUploadDuringARunIsQueuedForItsSeason(t *testing.T) {
	for _, job := range []string{"bunk_requests", "process_requests"} {
		t.Run(job, func(t *testing.T) {
			app, o, rec, capture := newUploadRuns(t)
			if err := o.MarkSyncRunning(job); err != nil {
				t.Fatal(err)
			}

			for range 2 {
				if got := uploadCSV(t, app, o, 2026); got != (uploadAnswer{Queued: true}) {
					t.Errorf("answered %+v, want queued and nothing started", got)
				}
			}
			if q := queueStatusInfo(o.GetQueuedSyncs()); len(q) != 1 || q[0]["year"] != 2026 ||
				q[0]["service"] != "bunk_requests" || q[0]["type"] != "csv_upload" {
				t.Errorf("queue = %v, want one upload for 2026", q)
			}
			if rec.count("bunk_requests", 2026) != 0 {
				t.Error("the import started beside the run in its way")
			}

			o.FinalizeSyncStatus(job, Stats{}, nil)
			processQueuedSyncs(o) // as the run in the way does when it ends
			if got := capture.waitFor(t, 1); len(got) != 1 || got[0] != 2026 {
				t.Errorf("processed %v, want [2026] once", got)
			}
			waitUntilQuiet(t, o)
			if n := rec.count("bunk_requests", 2026); n != 1 {
				t.Errorf("imported %d times, want 1", n)
			}
		})
	}
}

// The upload is two jobs. A second one that lands between them, or before the first has begun, is
// queued like any other, and both are processed.
func TestASecondUploadIsQueuedBehindTheFirst(t *testing.T) {
	app, o, rec, capture := newUploadRuns(t)
	release := make(chan struct{})
	rec.blockDuring("bunk_requests", 2027, release)
	uploadCSV(t, app, o, 2027)
	if got := uploadCSV(t, app, o, 2027); !got.Queued {
		t.Errorf("the second upload answered %+v, want queued", got)
	}
	rec.waitUntilBlocked(t)
	close(release)
	capture.waitFor(t, 2)
	waitUntilQuiet(t, o)
	if n := rec.count("bunk_requests", 2027); n != 2 {
		t.Errorf("imported %d times, want 2", n)
	}
}

// Between its two jobs, and before the first, an upload has no job running to be seen by.
func TestAnUploadInAGapOfAnotherIsQueued(t *testing.T) {
	app, o, rec, capture := newUploadRuns(t)
	release, started := o.claimUpload(2026, true, "")
	if !started {
		t.Fatal("the first upload was not let in")
	}
	if got := uploadCSV(t, app, o, 2027); !got.Queued {
		t.Errorf("answered %+v, want queued", got)
	}
	release()
	processQueuedSyncs(o)
	capture.waitFor(t, 1)
	waitUntilQuiet(t, o)
	if n := rec.count("bunk_requests", 2027); n != 1 {
		t.Errorf("imported %d times, want 1", n)
	}
}

// The nightly can start processing while an upload's import is still going, and it has read the old
// answers by then. The upload is not over until its own answers are processed.
func TestAnUploadWhoseProcessingFindsTheJobTakenGoesBackInTheQueue(t *testing.T) {
	app, o, rec, capture := newUploadRuns(t)
	release := make(chan struct{})
	rec.blockDuring("bunk_requests", 2027, release)
	uploadCSV(t, app, o, 2027)
	rec.waitUntilBlocked(t)
	if err := o.MarkSyncRunning("process_requests"); err != nil {
		t.Fatal(err)
	}
	close(release)
	deadline := time.Now().Add(30 * time.Second)
	for o.GetQueueLength() == 0 {
		if time.Now().After(deadline) {
			t.Fatal("the upload was dropped: nothing queued after its processing found the job taken")
		}
		time.Sleep(20 * time.Millisecond)
	}
	o.FinalizeSyncStatus("process_requests", Stats{}, nil)
	processQueuedSyncs(o)
	capture.waitFor(t, 1)
	waitUntilQuiet(t, o)
}

// The processor replaces the requests of every answer it reads when told to clear. After a session
// switch those include answers nobody changed, so an upload leaves it to the answers marked changed.
func TestAnUploadDoesNotClearUnchangedAnswers(t *testing.T) {
	app, o, _, _ := newUploadRuns(t)
	sent := make(chan apiProcessorRequest, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req apiProcessorRequest
		if json.NewDecoder(r.Body).Decode(&req) == nil && req.Year != 0 {
			sent <- req
		}
		_, _ = w.Write([]byte(`{"success": true, "created": 7}`))
	}))
	t.Cleanup(server.Close)
	t.Setenv("API_URL", server.URL)

	uploadCSV(t, app, o, 2027)
	select {
	case req := <-sent:
		if req.ClearExisting || req.Trigger != "upload" || !req.CollectTraces {
			t.Errorf("asked for clear_existing=%v trigger=%q traces=%v, want false, upload, true",
				req.ClearExisting, req.Trigger, req.CollectTraces)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("nothing was processed")
	}
	waitUntilQuiet(t, o)
	if got := waitForFinished(t, o, "process_requests"); got.Summary.Created != 7 {
		t.Errorf("the run's card counts %d new requests, want the 7 the processor reported", got.Summary.Created)
	}
}
