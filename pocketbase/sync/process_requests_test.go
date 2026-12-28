package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// TestCallAPIProcessor tests the HTTP-based process-requests API call
func TestCallAPIProcessor(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name           string
		responseStatus int
		responseBody   string
		wantErr        bool
		wantCreated    int
	}{
		{
			name:           "successful processing",
			responseStatus: 200,
			responseBody:   `{"success": true, "created": 5, "updated": 0, "skipped": 1, "errors": 0, "already_processed": 10}`,
			wantErr:        false,
			wantCreated:    5,
		},
		{
			name:           "python reports failure but HTTP 200",
			responseStatus: 200,
			responseBody:   `{"success": false, "created": 0, "updated": 0, "skipped": 0, "errors": 1, "already_processed": 0}`,
			wantErr:        true, // it fails the run either way; as an error it carries the reason
			wantCreated:    0,
		},
		{
			name:           "server error",
			responseStatus: 500,
			responseBody:   `{"success": false, "error": "PocketBase auth failed"}`,
			wantErr:        true,
			wantCreated:    0,
		},
		{
			name:           "response with warnings logs them",
			responseStatus: 200,
			responseBody: `{"success":true,"created":0,"updated":0,"skipped":0,` +
				`"errors":15,"already_processed":800,` +
				`"warnings":["15/15 AI parse requests failed: Unsupported parameter"],` +
				`"phase1_failed":15}`,
			wantErr:     false,
			wantCreated: 0,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" {
					t.Errorf("expected POST, got %s", r.Method)
				}
				if r.URL.Path != "/api/internal/process-requests" {
					t.Errorf("expected /api/internal/process-requests, got %s", r.URL.Path)
				}

				// Verify request body has expected fields
				var reqBody map[string]any
				if err := json.NewDecoder(r.Body).Decode(&reqBody); err != nil {
					t.Errorf("failed to decode request body: %v", err)
				}
				if _, ok := reqBody["year"]; !ok {
					t.Error("request body missing 'year' field")
				}
				if _, ok := reqBody["session"]; !ok {
					t.Error("request body missing 'session' field")
				}

				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tt.responseStatus)
				_, _ = w.Write([]byte(tt.responseBody))
			}))
			defer server.Close()

			stats, err := callAPIProcessor(context.Background(), server.URL, &apiProcessorRequest{
				Year:    2025,
				Session: "all",
			})

			if tt.wantErr {
				if err == nil {
					t.Error("expected error, got nil")
				}
				return
			}
			if err != nil {
				t.Errorf("unexpected error: %v", err)
			}
			if stats.Created != tt.wantCreated {
				t.Errorf("expected %d created, got %d", tt.wantCreated, stats.Created)
			}
		})
	}
}

// TestCallAPIProcessor_ForceField verifies the force field is serialized in the request body
func TestCallAPIProcessor_ForceField(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var reqBody map[string]any
		if err := json.NewDecoder(r.Body).Decode(&reqBody); err != nil {
			t.Fatalf("failed to decode request body: %v", err)
		}

		// Verify force field is present and true
		forceVal, ok := reqBody["force"]
		if !ok {
			t.Error("request body missing 'force' field")
		}
		if forceBool, ok := forceVal.(bool); !ok || !forceBool {
			t.Errorf("expected force=true, got %v", forceVal)
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(200)
		resp := `{"success":true,"created":3,"updated":0,"skipped":0,"errors":0,"already_processed":0}`
		_, _ = w.Write([]byte(resp))
	}))
	defer server.Close()

	stats, err := callAPIProcessor(context.Background(), server.URL, &apiProcessorRequest{
		Year:    2025,
		Session: "1",
		Force:   true,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if stats.Created != 3 {
		t.Errorf("expected 3 created, got %d", stats.Created)
	}
}

// TestCallAPIProcessor_CollectTracesField verifies collect_traces is serialized in the request body
func TestCallAPIProcessor_CollectTracesField(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var reqBody map[string]any
		if err := json.NewDecoder(r.Body).Decode(&reqBody); err != nil {
			t.Fatalf("failed to decode request body: %v", err)
		}

		// Verify collect_traces field is present and true
		val, ok := reqBody["collect_traces"]
		if !ok {
			t.Error("request body missing 'collect_traces' field")
		}
		if boolVal, ok := val.(bool); !ok || !boolVal {
			t.Errorf("expected collect_traces=true, got %v", val)
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(200)
		resp := `{"success":true,"created":2,"updated":0,"skipped":0,"errors":0,"already_processed":0}`
		_, _ = w.Write([]byte(resp))
	}))
	defer server.Close()

	stats, err := callAPIProcessor(context.Background(), server.URL, &apiProcessorRequest{
		Year:          2025,
		Session:       "all",
		CollectTraces: true,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if stats.Created != 2 {
		t.Errorf("expected 2 created, got %d", stats.Created)
	}
}

func TestGetProcessRequestsTimeout(t *testing.T) {
	tests := []struct {
		name     string
		envValue string
		want     time.Duration
	}{
		{
			name:     "default when env not set",
			envValue: "",
			want:     120 * time.Minute,
		},
		{
			name:     "custom value from env",
			envValue: "60",
			want:     60 * time.Minute,
		},
		{
			name:     "invalid value falls back to default",
			envValue: "not-a-number",
			want:     120 * time.Minute,
		},
		{
			name:     "zero falls back to default",
			envValue: "0",
			want:     120 * time.Minute,
		},
		{
			name:     "negative falls back to default",
			envValue: "-5",
			want:     120 * time.Minute,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("PROCESS_REQUESTS_TIMEOUT_MINUTES", tt.envValue)
			got := getProcessRequestsTimeout()
			if got != tt.want {
				t.Errorf("getProcessRequestsTimeout() = %v, want %v", got, tt.want)
			}
		})
	}
}

// TestApiProcessorRequestSerializesTrigger verifies that the trigger field is serialized in the JSON body
func TestApiProcessorRequestSerializesTrigger(t *testing.T) {
	t.Parallel()
	b, err := json.Marshal(apiProcessorRequest{Year: 2026, Session: "all", Trigger: "upload"})
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if !strings.Contains(string(b), `"trigger":"upload"`) {
		t.Errorf("expected trigger in JSON, got: %s", string(b))
	}
}

// TestApiProcessorRequestOmitsEmptyTrigger verifies that an empty trigger is omitted from the JSON body
func TestApiProcessorRequestOmitsEmptyTrigger(t *testing.T) {
	t.Parallel()
	b, err := json.Marshal(apiProcessorRequest{Year: 2026, Session: "all"})
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if strings.Contains(string(b), "trigger") {
		t.Errorf("empty trigger should be omitted, got: %s", string(b))
	}
}

// TestIsValidSessionWithCMIDs verifies IsValidSession accepts cm_ids and rejects
// non-numeric strings after the migration from friendly session names.
// Regression test for #807.
func TestIsValidSessionWithCMIDs(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name    string
		session string
		want    bool
	}{
		{"empty is valid", "", true},
		{"all is valid", "all", true},
		{"numeric cm_id is valid", "12345", true},
		{"single digit still valid (was friendly name)", "1", true},
		{"toc is now invalid (non-numeric)", "toc", false},
		{"abc is invalid", "abc", false},
		{"negative is invalid", "-1", false},
		{"zero is invalid (handled by normalizeSession before reaching validation)", "0", false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := IsValidSession(tt.session)
			if got != tt.want {
				t.Errorf("IsValidSession(%q) = %v, want %v", tt.session, got, tt.want)
			}
		})
	}
}

// TestRequestProcessorSendsItsOwnYearNotThePrimary pins audit Fix C: a processor scoped to a
// season asks FastAPI to process that season. Before, Sync always sent the primary, so the
// nightly N-1 pass would have processed the primary twice and the prior season never.
// An unscoped processor (Year 0) still sends the primary.
func TestRequestProcessorSendsItsOwnYearNotThePrimary(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, time.Date(2026, time.October, 20, 10, 0, 0, 0, time.UTC)) // primary 2027

	var gotYears []int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req apiProcessorRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("decode request: %v", err)
		}
		gotYears = append(gotYears, req.Year)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success": true}`))
	}))
	defer server.Close()
	t.Setenv("API_URL", server.URL)

	scoped := NewRequestProcessor(nil)
	scoped.SetYear(2026)
	if err := scoped.Sync(context.Background()); err != nil {
		t.Fatalf("scoped Sync: %v", err)
	}
	unscoped := NewRequestProcessor(nil)
	if err := unscoped.Sync(context.Background()); err != nil {
		t.Fatalf("unscoped Sync: %v", err)
	}

	if len(gotYears) != 2 || gotYears[0] != 2026 || gotYears[1] != 2027 {
		t.Fatalf("processor years sent = %v, want [2026 2027] (its own year, then the primary)", gotYears)
	}
}

// A 409 from FastAPI (a run for that season is already going there) is surfaced plainly,
// not as the generic "returned 409: ..." the other statuses get.
func TestCallAPIProcessor_ConflictIsPlain(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusConflict)
		_, _ = w.Write([]byte(`{"success": false, "error": "process-requests is already running for 2026"}`))
	}))
	defer srv.Close()

	_, err := callAPIProcessor(context.Background(), srv.URL, &apiProcessorRequest{Year: 2026})
	if err == nil {
		t.Fatal("expected an error for a 409")
	}
	if want := "Another run is already matching requests for 2026."; err.Error() != want {
		t.Errorf("reason = %q, want %q", err.Error(), want)
	}
}

// The year limit on FastAPI's route must never fail a job of a historical full-season pass:
// process_requests is skipped there (not run and failed), so it never calls the route for a
// season outside the synced pair.
func TestHistoricalFullRunNeverCallsProcessRequests(t *testing.T) {
	t.Parallel()
	idx := slices.IndexFunc(syncJobMeta, func(m JobMeta) bool { return m.ID == "process_requests" })
	if idx < 0 {
		t.Fatal("process_requests is not in the registry")
	}
	if !syncJobMeta[idx].SyncedSeasonsOnly {
		t.Error("process_requests must be SyncedSeasonsOnly so a historical full run skips it")
	}
	// The skip itself, with the IS_DOCKER gate open, is pinned in registry_test.go.
}

// Why a run failed is read by staff, in the top bar after an upload and in the message on Manage > Sync.
// It is one plain sentence; the raw answer stays in the log.
func TestCallAPIProcessor_ReasonIsPlain(t *testing.T) {
	t.Parallel()
	const generic = "The matching service ran into an error."
	tests := []struct {
		name, body, want string
		status           int
	}{
		{"the service's own sentence", `{"success": false, "error": "AI model test-model is not available from OpenAI"}`,
			"AI model test-model is not available from OpenAI.", 500},
		{"a refusal's detail", `{"detail": "process-requests covers the synced seasons 2026 and 2027"}`,
			"process-requests covers the synced seasons 2026 and 2027.", 422},
		{"a dump, not a sentence", `{"success": false, "error": "Status code:400. Response:{'code': 400}"}`, generic, 500},
		{"several lines", `{"success": false, "error": "first line\nsecond line"}`, generic, 500},
		{"a very long text", `{"success": false, "error": "` + strings.Repeat("word ", 60) + `"}`, generic, 500},
		{"a sentence with its own full stop", `{"error": "The season has no sessions."}`, "The season has no sessions.", 500},
		{"no reason", `{"success": false}`, generic, 500},
		{"a list of field errors", `{"detail": [{"loc": ["body", "year"], "msg": "Field required"}]}`, generic, 422},
		{"not JSON", `Internal Server Error`, generic, 500},
		{"an unreadable good answer", `<html>`, generic, 200},
		{"a run that says it failed", `{"success": false, "error": "The season has no sessions"}`,
			"The season has no sessions.", 200},
		{"a run that says it failed, with a warning only", `{"success": false, "warnings": ["No AI key is set"]}`,
			"No AI key is set.", 200},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
				_, _ = w.Write([]byte(tt.body))
			}))
			defer srv.Close()
			_, err := callAPIProcessor(context.Background(), srv.URL, &apiProcessorRequest{Year: 2026})
			if err == nil {
				t.Fatal("expected an error")
			}
			if err.Error() != tt.want {
				t.Errorf("reason = %q, want %q", err.Error(), tt.want)
			}
		})
	}
}

func TestCallAPIProcessor_NoAnswerIsPlain(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.NotFoundHandler())
	srv.Close()
	_, err := callAPIProcessor(context.Background(), srv.URL, &apiProcessorRequest{Year: 2026})
	if err == nil || err.Error() != "The matching service did not answer." {
		t.Errorf("reason = %v, want the plain no-answer sentence", err)
	}
}

func TestCallAPIProcessor_TimeoutIsPlain(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		<-r.Context().Done()
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, err := callAPIProcessor(ctx, srv.URL, &apiProcessorRequest{Year: 2026})
	if err == nil || err.Error() != "Matching took too long, so the dashboard stopped waiting for it." {
		t.Errorf("reason = %v, want the plain timeout sentence", err)
	}
}

// Requests that could not be saved fail the run (applyCompletionStatus). The run says so in words,
// and keeps its counts.
func TestProcessRequestsSaysHowManyWereNotSaved(t *testing.T) {
	for _, tt := range []struct {
		errors int
		want   string
	}{
		{1, "1 request could not be saved."},
		{3, "3 requests could not be saved."},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = fmt.Fprintf(w, `{"success": true, "created": 7, "errors": %d}`, tt.errors)
		}))
		t.Setenv("API_URL", srv.URL)
		p := NewRequestProcessor(nil)
		p.SetYear(2026)
		err := p.Sync(context.Background())
		srv.Close()
		if err == nil || err.Error() != tt.want {
			t.Errorf("reason = %v, want %q", err, tt.want)
		}
		if got := p.GetStats(); got.Created != 7 || got.Errors != tt.errors {
			t.Errorf("stats = %+v, want 7 created and %d errors", got, tt.errors)
		}
	}
}
