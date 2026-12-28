package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/camp/kindred/pocketbase/fastapi"
	"github.com/pocketbase/pocketbase/core"
)

// RequestProcessor processes original_bunk_requests into structured bunk_requests
// All processing is done in Python via the FastAPI process-requests endpoint.
// This is a thin wrapper that:
// 1. Calls the FastAPI HTTP endpoint (passing force/clear_existing flags)
// 2. Collects stats for the sync status UI
type RequestProcessor struct {
	BaseSyncService
	Session       string   // Session filter (e.g., "all", "1", "2a", "toc")
	Limit         int      // Optional limit for testing (0 = no limit)
	Force         bool     // Force reprocess — passed to Python API to clear processed flags
	ClearExisting bool     // Clear existing bunk_requests before reprocessing (granular per-person/field)
	SourceFields  []string // Optional source field filter (empty = all fields)
	Debug         bool     // Enable debug logging in Python processor
	Trace         bool     // Enable trace logging (very verbose) in Python processor
	CollectTraces bool     // Enable pipeline trace collection for debug tool
	Trigger       string   // run source: "upload" | "scheduled" | "manual" (empty = manual)
	// Year is the season to process; 0 means the primary, resolved at Sync time. The N-1 pass
	// and a historical replay set it, so they process their own season rather than the primary.
	Year int
}

// SetYear implements YearSetter.
func (p *RequestProcessor) SetYear(year int) {
	p.Year = year
}

// NewRequestProcessor creates a new processor
func NewRequestProcessor(app core.App) *RequestProcessor {
	return &RequestProcessor{
		BaseSyncService: NewBaseSyncService(app, nil), // No CampMinder client needed
		Session:         "all",                        // Default to all sessions
		Limit:           0,                            // Default to no limit
		Force:           false,                        // Default to no force
		ClearExisting:   false,                        // Default to no clearing
		SourceFields:    nil,                          // Default to all fields
		Debug:           false,                        // Default to no debug
		Trace:           false,                        // Default to no trace
	}
}

// Sync executes the processing by calling the FastAPI process-requests endpoint.
// Python handles all 5 field types:
// - bunk_with, not_bunk_with, bunking_notes, internal_notes -> AI parsing
// - socialize_with -> direct parsing (dropdown values)
func (p *RequestProcessor) Sync(ctx context.Context) error {
	p.Stats = Stats{}
	p.SyncSuccessful = false

	slog.Info("Starting request processing via API",
		"session", p.Session,
		"limit", p.Limit,
		"force", p.Force,
		"clearExisting", p.ClearExisting,
		"sourceFields", p.SourceFields,
		"debug", p.Debug,
		"trace", p.Trace,
	)

	// The processor's own season when it has one, else the primary.
	yearInt := p.Year
	if yearInt == 0 {
		var err error
		if yearInt, err = ParseSeasonYear(); err != nil {
			return fmt.Errorf("year resolution failed: %w", err)
		}
	}

	// A run that follows the CSV import (the nightly, a phase run, an upload) stands down when the
	// import refused an older file. The Process Requests button sets no trigger: there is no import
	// before it, so it goes ahead.
	if p.Trigger != "" && requestProcessingHeld(p.App, yearInt) {
		p.SyncSuccessful = true
		return nil
	}

	apiURL := getAPIURL()
	pythonStats, err := callAPIProcessor(ctx, apiURL, &apiProcessorRequest{
		Year:          yearInt,
		Session:       p.Session,
		SourceFields:  p.SourceFields,
		Limit:         p.Limit,
		ClearExisting: p.ClearExisting || p.Force,
		Force:         p.Force,
		Debug:         p.Debug,
		Trace:         p.Trace,
		CollectTraces: p.CollectTraces,
		Trigger:       p.Trigger,
	})
	// Kept on a failure too: a run that says it failed can have saved some requests.
	p.Stats = pythonStats
	if err != nil {
		return err
	}
	slog.Info("Processing completed",
		"created", p.Stats.Created,
		"skipped", p.Stats.Skipped,
		"errors", p.Stats.Errors,
	)

	// Any error fails the run (applyCompletionStatus). Said here, it names requests and not
	// "database operations".
	if n := p.Stats.Errors; n > 0 {
		noun := "requests"
		if n == 1 {
			noun = "request"
		}
		return matchingFailed(fmt.Sprintf("%d %s could not be saved.", n, noun),
			errors.New("the run finished with save errors"))
	}

	p.SyncSuccessful = true
	p.LogSyncComplete("process_requests")
	return nil
}

// GetStats returns the service stats
func (p *RequestProcessor) GetStats() Stats {
	return p.Stats
}

// apiProcessorRequest is the JSON body for the process-requests API
type apiProcessorRequest struct {
	Year          int      `json:"year"`
	Session       string   `json:"session"`
	SourceFields  []string `json:"source_fields,omitempty"`
	Limit         int      `json:"limit"`
	ClearExisting bool     `json:"clear_existing"`
	Force         bool     `json:"force"`
	Debug         bool     `json:"debug"`
	Trace         bool     `json:"trace"`
	CollectTraces bool     `json:"collect_traces"`
	Trigger       string   `json:"trigger,omitempty"`
}

// apiProcessorResponse is the JSON response from the process-requests API
type apiProcessorResponse struct {
	Success          bool     `json:"success"`
	Created          int      `json:"created"`
	Updated          int      `json:"updated"`
	Skipped          int      `json:"skipped"`
	Errors           int      `json:"errors"`
	AlreadyProcessed int      `json:"already_processed"`
	Error            string   `json:"error,omitempty"`
	Warnings         []string `json:"warnings,omitempty"`
	Phase1Failed     int      `json:"phase1_failed"`
}

// getProcessRequestsTimeout returns the HTTP timeout for process-requests calls.
// Reads PROCESS_REQUESTS_TIMEOUT_MINUTES env var, defaults to 120 minutes.
func getProcessRequestsTimeout() time.Duration {
	const defaultTimeout = 120 * time.Minute
	envVal := os.Getenv("PROCESS_REQUESTS_TIMEOUT_MINUTES")
	if envVal == "" {
		return defaultTimeout
	}
	minutes, err := strconv.Atoi(envVal)
	if err != nil || minutes <= 0 {
		slog.Warn("Invalid PROCESS_REQUESTS_TIMEOUT_MINUTES, using default",
			"value", envVal, "default_minutes", int(defaultTimeout.Minutes()))
		return defaultTimeout
	}
	return time.Duration(minutes) * time.Minute
}

// matchingFailed logs why a run failed and returns the one plain sentence staff read, by the upload
// button in the top bar and in the message on Manage > Sync. The raw cause stays in the log.
func matchingFailed(reason string, cause error) error {
	slog.Error("Request processing failed", "reason", reason, "error", cause)
	return errors.New(reason)
}

// matchingBroke is the reason when the matching service gave none a person can read.
const matchingBroke = "The matching service ran into an error."

// maxReasonLength is the longest text taken for a sentence and not for a dump.
const maxReasonLength = 200

// readableReason is text when a person can read it as a sentence, else matchingBroke. FastAPI
// answers with whatever the exception said: a sentence of ours, often with no full stop, or a dump of
// another library's.
func readableReason(text string) string {
	text = strings.TrimSpace(text)
	first, _ := utf8.DecodeRuneInString(text)
	if len(text) > maxReasonLength || !unicode.IsLetter(first) ||
		!strings.Contains(text, " ") || strings.ContainsAny(text, "{}<>\n") || strings.Contains(text, "://") {
		return matchingBroke
	}
	return strings.TrimSuffix(text, ".") + "."
}

// refusalReason reads the reason out of an answer that is not a 200: our handler's `error`, or
// FastAPI's own `detail`, which is a list when it is about fields.
func refusalReason(body []byte) string {
	var answer struct {
		Error  string `json:"error"`
		Detail any    `json:"detail"`
	}
	if err := json.Unmarshal(body, &answer); err != nil {
		return matchingBroke
	}
	if answer.Error != "" {
		return readableReason(answer.Error)
	}
	detail, _ := answer.Detail.(string)
	return readableReason(detail)
}

// callAPIProcessor calls the FastAPI process-requests endpoint. Its error is a sentence for staff
// (matchingFailed).
func callAPIProcessor(ctx context.Context, apiURL string, req *apiProcessorRequest) (Stats, error) {
	bodyBytes, err := json.Marshal(req)
	if err != nil {
		return Stats{}, fmt.Errorf("marshaling request: %w", err)
	}

	client := &http.Client{Timeout: getProcessRequestsTimeout()}

	endpoint := apiURL + "/api/internal/process-requests"
	httpReq, err := fastapi.NewInternalRequest(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return Stats{}, fmt.Errorf("building process-requests request: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := client.Do(httpReq)
	if err != nil {
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			return Stats{}, matchingFailed("Matching took too long, so the dashboard stopped waiting for it.", err)
		}
		return Stats{}, matchingFailed("The matching service did not answer.", err)
	}
	defer func() { _ = resp.Body.Close() }()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return Stats{}, matchingFailed("The matching service stopped before it was done.", err)
	}

	if resp.StatusCode == http.StatusConflict {
		// FastAPI runs one process-requests job per season; a second one is refused, not queued.
		return Stats{}, matchingFailed(fmt.Sprintf("Another run is already matching requests for %d.", req.Year),
			errors.New(string(respBody)))
	}
	if resp.StatusCode != http.StatusOK {
		return Stats{}, matchingFailed(refusalReason(respBody),
			fmt.Errorf("process-requests API returned %d: %s", resp.StatusCode, respBody))
	}

	var result apiProcessorResponse
	if err := json.Unmarshal(respBody, &result); err != nil {
		return Stats{}, matchingFailed(matchingBroke,
			fmt.Errorf("parsing process-requests response: %w: %s", err, respBody))
	}

	for _, w := range result.Warnings {
		slog.Warn("Process requests warning from Python", "warning", w)
	}

	stats := Stats{
		Created:          result.Created,
		Updated:          result.Updated,
		Skipped:          result.Skipped,
		Errors:           result.Errors,
		AlreadyProcessed: result.AlreadyProcessed,
	}
	if !result.Success {
		reason := result.Error
		if reason == "" && len(result.Warnings) > 0 {
			reason = result.Warnings[0]
		}
		return stats, matchingFailed(readableReason(reason), fmt.Errorf("process-requests reported failure: %s", respBody))
	}
	return stats, nil
}
