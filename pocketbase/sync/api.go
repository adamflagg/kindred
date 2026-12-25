// Package sync provides synchronization services between CampMinder and PocketBase
package sync

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/camp/kindred/pocketbase/campminder"
	"github.com/camp/kindred/pocketbase/google"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

// DefaultSession is the default value for session parameter meaning "all sessions"
const DefaultSession = "all"

// normalizeSession normalizes the session query parameter.
// Empty string and "0" both map to DefaultSession ("all").
func normalizeSession(session string) string {
	if session == "" || session == "0" {
		return DefaultSession
	}
	return session
}

// errSeasonNotSynced marks a staff-triggered sync's `?year=` as refusable (400): not a year,
// or a season the scheduled runs do not cover.
var errSeasonNotSynced = errors.New("invalid year parameter")

// viewedSeason resolves the optional `?year=` a staff-triggered sync carries: the season staff
// are viewing. After the Oct 15 rollover they keep working the prior season (the October adult
// weekends, Jotform, Refresh Housing, request uploads), and a sync started from there must sync
// that season, never silently the primary (plan Review Focus 1).
//
// Absent means the primary, exactly as before the parameter existed. Present must be one of
// SyncedSeasons [N, N-1]: an older season has no live data to refresh, and quietly running the
// primary instead is the failure this exists to remove. The caller keeps its existing path when
// the season it gets back equals the primary, and runs the season's own instances otherwise.
func viewedSeason(param string) (season, primary int, err error) {
	seasons, err := SyncedSeasons(nowFn())
	if err != nil {
		return 0, 0, err
	}
	primary = seasons[0]
	if param == "" {
		return primary, primary, nil
	}
	y, convErr := strconv.Atoi(param)
	if convErr != nil || !slices.Contains(seasons, y) {
		return 0, primary, fmt.Errorf("%w %q: a staff-triggered sync covers the synced seasons %d and %d",
			errSeasonNotSynced, param, seasons[0], seasons[1])
	}
	return y, primary, nil
}

// answerSeasonError answers a viewedSeason error: 400 for a year the route refuses, 500 when the
// season itself cannot be resolved (an invalid CAMPMINDER_SEASON_ID override).
func answerSeasonError(e *core.RequestEvent, err error) error {
	status := http.StatusInternalServerError
	if errors.Is(err, errSeasonNotSynced) {
		status = http.StatusBadRequest
	}
	return e.JSON(status, map[string]any{"error": err.Error()})
}

// syncedSeasonsInclude reports whether year is one the scheduled runs cover. A season that
// cannot be resolved covers nothing.
func syncedSeasonsInclude(year int) bool {
	seasons, err := SyncedSeasons(nowFn())
	return err == nil && slices.Contains(seasons, year)
}

// parseSkipParam reads a historical replay's skip=<comma list of job names>. Blank parts are
// dropped and names trimmed; the result is sorted and de-duplicated, so the queue's dedupe key
// compares like with like. nil means no skip. Every name must be a job in the registry
// (syncJobMeta), or the error names the ones that are not: a typo must be a 400, never a replay
// that runs the job the operator meant to leave out.
func parseSkipParam(raw string) ([]string, error) {
	var skip []string
	var unknown []string
	known := allJobIDs()
	for _, part := range strings.Split(raw, ",") {
		name := strings.TrimSpace(part)
		if name == "" || slices.Contains(skip, name) {
			continue
		}
		if !slices.Contains(known, name) {
			unknown = append(unknown, name)
			continue
		}
		skip = append(skip, name)
	}
	if len(unknown) > 0 {
		return nil, fmt.Errorf("unknown job in skip: %s", strings.Join(unknown, ", "))
	}
	slices.Sort(skip)
	return skip, nil
}

// seasonYear is the Year a request-built run carries: 0 for the primary, which keeps every
// primary path exactly as it was (the year resolves when the run is filed), else the season.
func seasonYear(season, primary int) int {
	if season == primary {
		return 0
	}
	return season
}

// DefaultService is the default value for service parameter meaning "all services"
const DefaultService = "all"

// Error bodies returned by more than one handler. They are user-visible API
// responses, so they are stated once: twelve handlers answer a missing ?year with
// the same sentence and three answer a bad ?session with the same sentence, and a
// copied sentence is a sentence that can drift.
//
// It had. handleUnifiedSync answered a missing ?year with a shorter sentence that
// omitted the Use ?year=YYYY hint, so the same failure on the same parameter read
// two ways depending on which endpoint you hit. kindred#2666 extracted the other
// eleven but deliberately left that one alone, because rewording an API response
// is a behavior change and an owner's call, not something a constant-extraction
// gets to decide. Folded in 2026-09-01 by that call; kindred#2665.
//
// api_contract_strings_test.go pins both the exact bytes and the absence of the
// old short form.
const (
	errMissingYearParam    = "Missing required year parameter. Use ?year=YYYY"
	errInvalidSessionParam = "Invalid session parameter. Must be 'all' or a numeric session cm_id."
)

// requireAuth wraps a handler function to require authentication
func requireAuth(handler func(*core.RequestEvent) error) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if e.Auth == nil {
			return apis.NewUnauthorizedError("Authentication required", nil)
		}
		return handler(e)
	}
}

// RequirePermission wraps a handler to require authentication and a specific RBAC permission.
// Admin users (is_admin=true) bypass the permission check. A PocketBase superuser does NOT:
// it carries neither is_admin nor cached_permissions, so it is refused like any user without
// the permission. Only RequirePermissionOrSuperuser lets one through.
//
// Exported so other packages gating on the same RBAC permissions (e.g.
// lodging's roll-forward routes, which gate on "bunking.manage" like every
// lodging_* write rule) reuse this exact check instead of writing a second
// one with different semantics.
func RequirePermission(permission string, handler func(*core.RequestEvent) error) func(*core.RequestEvent) error {
	return requirePermissionWith(permission, false, handler)
}

// requirePermissionOrSuperuser is requirePermission plus one door: PocketBase's own superuser
// passes without the permission check. It is for a route FastAPI calls as the service superuser
// after gating the person on its own permission (Camperships' Pull now). Use it on that route
// only; every other gated route keeps the superuser out. No person's token is a superuser's (a
// view-as preview swaps e.Auth to a users stand-in before this runs).
func requirePermissionOrSuperuser(
	permission string, handler func(*core.RequestEvent) error,
) func(*core.RequestEvent) error {
	return requirePermissionWith(permission, true, handler)
}

func requirePermissionWith(
	permission string, allowSuperuser bool, handler func(*core.RequestEvent) error,
) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if e.Auth == nil {
			return apis.NewUnauthorizedError("Authentication required", nil)
		}
		// Admin bypass
		if e.Auth.GetBool("is_admin") || (allowSuperuser && e.Auth.IsSuperuser()) {
			return handler(e)
		}
		// Check cached_permissions JSON array (exact element match, not substring)
		perms := e.Auth.Get("cached_permissions")
		data, _ := json.Marshal(perms)
		var permSlice []string
		_ = json.Unmarshal(data, &permSlice)
		if !slices.Contains(permSlice, permission) {
			return apis.NewForbiddenError("Permission required: "+permission, nil)
		}
		return handler(e)
	}
}

// requirePermission is the package-local name kept for this file's existing
// call sites; it delegates to RequirePermission rather than duplicating it.
func requirePermission(permission string, handler func(*core.RequestEvent) error) func(*core.RequestEvent) error {
	return RequirePermission(permission, handler)
}

// requireExportPermissionWhen adds the Google Sheets export's own permission to a route that can
// start the export by name: a request whose query has param = value needs sheets.export too, as
// /multi-workbook-export does. A full run and the weekly batch include the export and are not
// gated by this.
func requireExportPermissionWhen(
	param, value string, handler func(*core.RequestEvent) error,
) func(*core.RequestEvent) error {
	export := requirePermission("sheets.export", handler)
	return func(e *core.RequestEvent) error {
		if e.Request.URL.Query().Get(param) == value {
			return export(e)
		}
		return handler(e)
	}
}

// parseSourceFieldParameter validates and parses the comma-separated `source_field`
// query parameter used by the request-processing endpoints. It returns the parsed
// field names, the first invalid field encountered (empty when all are valid), and
// whether every field was valid. An empty parameter means "all fields" and is valid
// with a nil slice.
func parseSourceFieldParameter(param string) (fields []string, invalid string, ok bool) {
	if param == "" {
		return nil, "", true
	}
	validFields := map[string]bool{
		"bunk_request_form":   true,
		"staff_not_bunk_with": true,
		"bunking_notes":       true,
		"internal_notes":      true,
		"socialize_with":      true,
	}
	for _, f := range strings.Split(param, ",") {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		if !validFields[f] {
			return nil, f, false
		}
		fields = append(fields, f)
	}
	return fields, "", true
}

// InitializeSyncService sets up the sync API endpoints
func InitializeSyncService(app *pocketbase.PocketBase, e *core.ServeEvent) error {
	// Get the scheduler instance
	scheduler := GetScheduler(app)

	// One Settings row in the admin audit log per manual sync run
	// (audit_sync_runs.go). Bound here, beside the routes it covers.
	e.Router.Bind(auditSyncRunMiddleware())

	// Register API endpoints using PocketBase's router
	// For PocketBase v0.28.4, we use the e.Router directly

	// Refresh bunking endpoint
	e.Router.POST("/api/custom/sync/refresh-bunking",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleRefreshBunking(e, scheduler)
		}))

	// Refresh family camp housing endpoint (kindred#2478)
	e.Router.POST("/api/custom/sync/refresh-family-camp",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleRefreshFamilyCamp(e, scheduler)
		}))

	// Bunk requests CSV upload endpoint (requires bunking.manage permission)
	e.Router.POST("/api/custom/sync/bunk_requests_upload",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleBunkRequestsUpload(e, scheduler)
		}))

	// Status endpoint
	e.Router.GET("/api/custom/sync/status", requireAuth(func(e *core.RequestEvent) error {
		return handleSyncStatus(e, scheduler)
	}))

	// Unified sync endpoint (replaces daily + historical endpoints)
	// Accepts query params: year, service, includeCustomValues, debug
	// Returns 202 Accepted if enqueued, 200 OK if started immediately
	// Requires bunking.manage permission, and sheets.export too for service=multi_workbook_export
	e.Router.POST("/api/custom/sync/run", requirePermission("bunking.manage",
		requireExportPermissionWhen("service", "multi_workbook_export", func(e *core.RequestEvent) error {
			return handleUnifiedSync(e, scheduler)
		})))

	// Cancel queued sync endpoint
	e.Router.DELETE("/api/custom/sync/queue/{id}", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleCancelQueuedSync(e, scheduler)
	}))

	// Cancel running sync endpoint
	e.Router.DELETE("/api/custom/sync/running", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleCancelRunningSync(e, scheduler)
	}))

	// Hourly sync endpoint
	e.Router.POST("/api/custom/sync/hourly", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleHourlySync(e, scheduler)
	}))

	// Weekly sync endpoint (global data - expensive N API call syncs)
	e.Router.POST("/api/custom/sync/weekly", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleWeeklySync(e, scheduler)
	}))

	// Custom values sync endpoint (runs person + household custom field values sync)
	// This is separate from weekly sync because it's even more expensive (1 API call per entity)
	e.Router.POST("/api/custom/sync/custom-values", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleCustomValuesSync(e, scheduler)
	}))

	// Phase API endpoints
	// GET /api/custom/sync/phases - List available sync phases
	e.Router.GET("/api/custom/sync/phases", requireAuth(handleGetPhases))

	// POST /api/custom/sync/run-phase - Run a specific phase
	// Accepts query params: year (required), phase (required)
	// Requires bunking.manage permission, and sheets.export too for phase=export
	e.Router.POST("/api/custom/sync/run-phase", requirePermission("bunking.manage",
		requireExportPermissionWhen("phase", string(PhaseExport), func(e *core.RequestEvent) error {
			return handleRunPhase(e, scheduler)
		})))

	// Process requests endpoint
	// Processes original_bunk_requests → bunk_requests via Python
	// Accepts optional query parameters:
	// - ?session=X (session identifier - dynamically validated against camp_sessions table)
	//              Accepts: "all", main sessions (1-4), embedded (2a, 2b, 3a, etc.), or "toc"
	// - ?limit=N (optional limit for testing)
	// - ?force=true (clear processed flags and reprocess; administrators only, 403 otherwise)
	// - ?source_field=X,Y (comma-separated list of fields to process)
	// - ?debug=true (enable verbose debug logging in Python processor)
	// - ?trace=true (enable very verbose trace logging in Python processor)
	e.Router.POST("/api/custom/sync/process-requests",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleProcessRequests(e, scheduler)
		}))

	// Get available years from database
	e.Router.GET("/api/custom/sync/years", requireAuth(func(e *core.RequestEvent) error {
		return handleGetAvailableYears(e, app)
	}))

	// Test connection endpoint
	e.Router.GET("/api/custom/sync/test-connection",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleTestConnection(e, scheduler)
		}))

	// Individual sync endpoints
	// Sessions sync
	e.Router.POST("/api/custom/sync/sessions", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "sessions")
	}))

	// Attendees sync
	e.Router.POST("/api/custom/sync/attendees", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "attendees")
	}))

	// Persons sync
	e.Router.POST("/api/custom/sync/persons", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "persons")
	}))

	// Bunks sync
	e.Router.POST("/api/custom/sync/bunks", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "bunks")
	}))

	// Bunk plans sync
	e.Router.POST("/api/custom/sync/bunk-plans", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "bunk_plans")
	}))

	// Bunk assignments sync
	e.Router.POST("/api/custom/sync/bunk-assignments",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "bunk_assignments")
		}))

	// Bunk requests sync
	e.Router.POST("/api/custom/sync/bunk-requests", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "bunk_requests")
	}))

	// Session groups sync
	e.Router.POST("/api/custom/sync/session-groups", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "session_groups")
	}))

	// Multi-workbook export endpoint (per-year workbooks)
	e.Router.POST("/api/custom/sync/multi-workbook-export",
		requirePermission("sheets.export", func(e *core.RequestEvent) error {
			return handleMultiWorkbookExport(e, scheduler)
		}))

	// Person tag definitions sync
	e.Router.POST("/api/custom/sync/person-tag-defs",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "person_tag_defs")
		}))

	// Note: households and person_tags are now part of the combined "persons" sync
	// and no longer have separate endpoints

	// Custom field definitions sync
	e.Router.POST("/api/custom/sync/custom-field-defs",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "custom_field_defs")
		}))

	// Divisions sync (division definitions - runs in daily sync before persons)
	e.Router.POST("/api/custom/sync/divisions", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "divisions")
	}))

	// Staff lookups sync (global: positions, org_categories, program_areas - runs in weekly sync)
	e.Router.POST("/api/custom/sync/staff-lookups", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "staff_lookups")
	}))

	// Staff sync (year-scoped staff records - runs in daily sync)
	e.Router.POST("/api/custom/sync/staff", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleIndividualSync(e, scheduler, "staff")
	}))

	// Financial lookups sync (global: financial_categories, payment_methods - runs in weekly sync)
	e.Router.POST("/api/custom/sync/financial-lookups",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "financial_lookups")
		}))

	// Financial transactions sync (year-scoped - runs in daily sync)
	// Accepts optional ?year=YYYY parameter for historical data sync
	e.Router.POST("/api/custom/sync/financial-transactions",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleFinancialTransactionsSync(e, scheduler)
		}))

	// On-demand sync endpoints (require N API calls - one per entity)
	// Person custom values sync
	// Accepts optional ?session=X parameter (0 or empty = all, 1-4 = specific session)
	e.Router.POST("/api/custom/sync/person-custom-values",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handlePersonCustomFieldValuesSync(e, scheduler)
		}))

	// Household custom values sync
	// Accepts optional ?session=X parameter (0 or empty = all, 1-4 = specific session)
	e.Router.POST("/api/custom/sync/household-custom-values",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleHouseholdCustomFieldValuesSync(e, scheduler)
		}))

	// Family camp derived tables sync
	// Computes derived tables from person/household custom values
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/family-camp-derived",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleFamilyCampDerivedSync(e, scheduler)
		}))

	// Lodging assignments sync
	// Derives lodging_assignments from the CampMinder cabin custom fields
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/lodging-assignments",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleLodgingAssignmentsSync(e, scheduler)
		}))

	// Staff skills sync
	// Extracts Skills- fields from person_custom_values into normalized table
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/staff-skills", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleStaffSkillsSync(e, scheduler)
	}))

	// Financial aid applications sync
	// Extracts FA- fields from person_custom_values into structured application records
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/financial-aid-applications",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleFinancialAidApplicationsSync(e, scheduler)
		}))

	// Campership ledger (sub-project 4): recompute aid_postings for one season.
	// Accepts required ?year=YYYY parameter. Returns no ledger data, so it is gated
	// like every other sync route rather than on a financial_aid permission.
	e.Router.POST("/api/custom/sync/aid-postings", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleAidPostingsSync(e, scheduler)
	}))

	// Household demographics sync
	// Computes demographics from HH- custom values + household custom values
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/household-demographics",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleHouseholdDemographicsSync(e, scheduler)
		}))

	// Camper dietary sync
	// Extracts Family Medical-* fields from person_custom_values
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/camper-dietary", requirePermission("bunking.manage", func(e *core.RequestEvent) error {
		return handleCamperDietarySync(e, scheduler)
	}))

	// Camper transportation sync
	// Extracts BUS-* fields from person_custom_values
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/camper-transportation",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleCamperTransportationSync(e, scheduler)
		}))

	// Quest registrations sync
	// Extracts Quest-*/Q-* fields from person_custom_values
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/quest-registrations",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleQuestRegistrationsSync(e, scheduler)
		}))

	// Staff applications sync
	// Extracts App-* fields from person_custom_values
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/staff-applications",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleStaffApplicationsSync(e, scheduler)
		}))

	// Staff vehicle info sync
	// Extracts SVI-* fields from person_custom_values
	// Accepts required ?year=YYYY parameter
	e.Router.POST("/api/custom/sync/staff-vehicle-info",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleStaffVehicleInfoSync(e, scheduler)
		}))

	// Normalize geographic data sync
	// Normalizes state/country names in attendees table using normalized_mappings
	e.Router.POST("/api/custom/sync/normalize-geographic",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "normalize_geographic")
		}))

	// Enrollment snapshots sync
	// Captures daily enrollment counts per session
	e.Router.POST("/api/custom/sync/enrollment-snapshots",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "enrollment_snapshots")
		}))

	// Adult-weekend Jotform pull (kindred#2759): every enabled form, stored
	// generically, auto-matched. The Jotform admin tab's "Pull now".
	e.Router.POST("/api/custom/sync/jotform-submissions",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "jotform_submissions")
		}))

	// The adult aid Google Form pull (adult-aid form design, PR 1): reads the season's form into
	// the locked aid_form_responses mirror. Also reachable as
	// POST /api/custom/sync/run?service=aid_google_form_responses&year=YYYY.
	// Pull now reaches it as the service superuser, so this is the one gated route that admits one.
	e.Router.POST("/api/custom/sync/aid-google-form-responses",
		requirePermissionOrSuperuser("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "aid_google_form_responses")
		}))

	// Stranded assignment cleanup sync
	// Auto-unassigns scenario-draft campers stranded by bunk-plan changes.
	// PocketBase-only — no CampMinder API call.
	e.Router.POST("/api/custom/sync/stranded-assignment-cleanup",
		requirePermission("bunking.manage", func(e *core.RequestEvent) error {
			return handleIndividualSync(e, scheduler, "stranded_assignment_cleanup")
		}))

	return nil
}

// handleProcessRequests is POST /api/custom/sync/process-requests: it processes
// original_bunk_requests into bunk_requests through FastAPI, in the background.
func handleProcessRequests(e *core.RequestEvent, scheduler *Scheduler) error {
	// Parse optional force parameter
	forceParam := e.Request.URL.Query().Get("force")
	force := forceParam == boolTrueStr || forceParam == "1"
	// A forced rebuild deletes and re-reads every answer in scope, undoing staff corrections
	// on them, so it is an admin act: the checkbox lives behind the admin-only Sync tab, and
	// the route must hold the same line for a direct call. e.Auth is the view-as stand-in
	// during a preview, so previewing a non-admin role is refused here too. Checked before any
	// other parameter so a refusal never depends on what else was sent. The CSV upload's
	// chained run (ClearExisting, no force) is a separate door, deliberately not gated here.
	if force && (e.Auth == nil || !e.Auth.GetBool("is_admin")) {
		return apis.NewForbiddenError("Only an administrator can force a rebuild of bunk requests.", nil)
	}

	// The season staff are viewing (?year=, absent = the primary).
	season, primary, seasonErr := viewedSeason(e.Request.URL.Query().Get("year"))
	if seasonErr != nil {
		return answerSeasonError(e, seasonErr)
	}

	// Parse optional session parameter (accepts "all" or a numeric cm_id)
	session := normalizeSession(e.Request.URL.Query().Get("session"))

	// Parse optional source_field parameter (comma-separated)
	sourceFields, invalidSourceField, validSourceFields := parseSourceFieldParameter(
		e.Request.URL.Query().Get("source_field"),
	)
	if !validSourceFields {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf(
				"Invalid source_field: %s. Valid options: "+
					"bunk_request_form, staff_not_bunk_with, bunking_notes, internal_notes, socialize_with",
				invalidSourceField),
		})
	}

	// Parse optional limit parameter
	limitParam := e.Request.URL.Query().Get("limit")
	limit := 0 // Default: no limit
	if limitParam != "" {
		if l, err := strconv.Atoi(limitParam); err == nil && l > 0 {
			limit = l
		} else {
			return e.JSON(http.StatusBadRequest, map[string]any{
				"error": "Invalid limit parameter. Must be a positive integer.",
			})
		}
	}

	// Parse optional debug parameter
	debugParam := e.Request.URL.Query().Get("debug")
	debug := debugParam == boolTrueStr || debugParam == "1"

	// Parse optional trace parameter
	traceParam := e.Request.URL.Query().Get("trace")
	trace := traceParam == boolTrueStr || traceParam == "1"

	// Parse optional collect_traces parameter
	collectTracesParam := e.Request.URL.Query().Get("collect_traces")
	collectTraces := collectTracesParam == boolTrueStr || collectTracesParam == "1"

	// Create processor with all options
	processor := NewRequestProcessor(scheduler.app)
	processor.Session = session
	processor.Limit = limit
	processor.Force = force
	processor.SourceFields = sourceFields
	processor.Debug = debug
	processor.Trace = trace
	processor.CollectTraces = collectTraces
	processor.Year = seasonYear(season, primary)

	// Mark as running in orchestrator for frontend status tracking, filed under its season
	orchestrator := scheduler.GetOrchestrator()
	if err := orchestrator.markSyncRunningOrigin("process_requests",
		newBatch(triggerManual).forYear(processor.Year).forForced(force)); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    err.Error(),
			"status":   "running",
			"syncType": "process_requests",
		})
	}

	// Run in background with panic recovery
	go func() {
		// First in, so it runs last: the run is finalized by then, on the panic path too.
		defer processQueuedSyncs(orchestrator)
		ctx, cancel := context.WithTimeout(context.Background(), getProcessRequestsTimeout())
		defer cancel()

		defer func() {
			if r := recover(); r != nil {
				slog.Error("process_requests panicked", "panic", r)
				orchestrator.FinalizeSyncStatus("process_requests", Stats{}, fmt.Errorf("panic: %v", r))
			}
		}()

		slog.Info("Starting process_requests sync",
			"session", session,
			"source_fields", sourceFields,
			"limit", limit,
			"force", force,
			"debug", debug,
			"trace", trace,
			"collect_traces", collectTraces,
		)
		syncErr := processor.Sync(ctx)
		orchestrator.FinalizeSyncStatus("process_requests", processor.GetStats(), syncErr)
	}()

	return e.JSON(http.StatusOK, map[string]any{
		"status":        "started",
		"message":       "Process requests sync started",
		"session":       session,
		"source_fields": sourceFields,
		"limit":         limit,
		"force":         force,
		"debug":         debug,
		"trace":         trace,
	})
}

// handleIndividualSync handles running a single sync job
// Returns 202 Accepted if enqueued, 200 OK if started immediately
func handleIndividualSync(e *core.RequestEvent, scheduler *Scheduler, syncType string) error {
	orchestrator := scheduler.GetOrchestrator()

	// The season staff are viewing (absent = the primary). A global job has no season, so it
	// always takes the primary's path whatever the page was showing.
	year, primary, err := viewedSeason(e.Request.URL.Query().Get("year"))
	if err != nil {
		return answerSeasonError(e, err)
	}
	if GetPhaseForJob(syncType) == PhaseGlobal {
		year = primary
	}

	// Check if already running
	if orchestrator.IsRunning(syncType) {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	// Parse debug parameter
	debugParam := e.Request.URL.Query().Get("debug")
	debug := debugParam == boolTrueStr || debugParam == "1"

	// Get user info for queue tracking
	requestedBy := ""
	if e.Auth != nil {
		requestedBy = e.Auth.GetString("email")
	}

	// Check if any sync should cause queueing (admitIndividualRun, IsAnyQueueBusy's check):
	// 1. Sequence flags (daily/weekly/historical/custom-values/hourly, and the all-seasons
	//    re-sync's hold) - cover the window between sequence start and first job execution
	//    (before runningJobs is populated), and the gaps between two of a sequence's jobs. The
	//    scheduled runs start the queue when they end.
	// 2. A running job - covers individual jobs that were started outside a sequence
	// Admitted, the run holds a queue slot until its job ends, so the all-seasons re-sync cannot
	// take its hold between this check and the job registering as running.
	releaseRun, admitted := orchestrator.admitIndividualRun()
	if !admitted {
		// Queue the individual sync with debug flag
		// The queue item carries the season, and processQueuedSyncs runs that season's instance.
		qs, err := orchestrator.EnqueueIndividualSync(year, syncType, nil, debug, requestedBy)
		if err != nil {
			return e.JSON(http.StatusConflict, map[string]any{
				"error": err.Error(),
			})
		}

		// Successfully queued - return 202 Accepted
		position := orchestrator.GetQueuePositionByID(qs.ID)
		return e.JSON(http.StatusAccepted, map[string]any{
			"status":   "queued",
			"queue_id": qs.ID,
			"position": position,
			"syncType": syncType,
			"debug":    debug,
		})
	}

	// A season other than the primary runs its own instance, built before the response so a job
	// with no season's instance is refused rather than run on the primary's.
	var seasonSvc Service
	if year != primary {
		if seasonSvc = orchestrator.seasonInstance(syncType, year, debug); seasonSvc == nil {
			releaseRun()
			return e.JSON(http.StatusBadRequest, map[string]any{
				"error": fmt.Sprintf("%s cannot be run for %d, only for the current season %d", syncType, year, primary),
			})
		}
	}

	// Run in background
	go func() {
		defer releaseRun()
		// Create context inside goroutine so it doesn't get canceled immediately
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		defer cancel()

		// The primary runs the registered instance (a nil seasonSvc). Its batch is unregistered, so
		// the export writes everything, as a card pressed on its own should.
		origin := newBatch(triggerManual).forYear(seasonYear(year, primary)).forDebug(debug)
		runErr := orchestrator.runJobToEnd(ctx, syncType, origin, seasonSvc)
		// The job has ended: let the slot go before draining the queue, so the drain does not
		// hold the all-seasons re-sync off for its whole length.
		releaseRun()
		if runErr != nil {
			// Log error (could also store in DB)
			e.App.Logger().Error("Individual sync failed", "syncType", syncType, "year", year, "error", runErr)
		}

		// Process queue after individual sync completes
		processQueuedSyncs(orchestrator)
	}()

	return e.JSON(http.StatusOK, map[string]any{
		"message":  fmt.Sprintf("%s sync started", syncType),
		"status":   "started",
		"syncType": syncType,
		"debug":    debug,
	})
}

// handleRefreshBunking triggers a full bunking refresh: bunks -> bunk_plans -> bunk_assignments,
// for the season staff are viewing (?year=, absent = the primary).
func handleRefreshBunking(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()

	year, primary, err := viewedSeason(e.Request.URL.Query().Get("year"))
	if err != nil {
		return answerSeasonError(e, err)
	}

	// Check if any bunking-related sync is already running
	for _, job := range GetRefreshBunkingJobs() {
		if orchestrator.IsRunning(job) {
			return e.JSON(http.StatusConflict, map[string]any{
				"error":  "Bunking sync already in progress",
				"status": "running",
			})
		}
	}

	// A season other than the primary runs every job on its own instance, or nothing: a job with
	// none would otherwise fall back to the registered one, which is the primary's.
	batch := newBatch(triggerManual)
	var overrides map[string]Service
	if year != primary {
		svcs := orchestrator.yearServices(year, false)
		overrides = make(map[string]Service, len(svcs))
		for _, job := range GetRefreshBunkingJobs() {
			if svcs[job] == nil {
				return e.JSON(http.StatusInternalServerError, map[string]any{
					"error": fmt.Sprintf("Could not build the %d refresh: no season instance for %s", year, job),
				})
			}
			overrides[job] = svcs[job]
		}
		batch = batch.forYear(year)
	}

	// Run bunks -> bunk_plans -> bunk_assignments sequentially, holding the staff queue throughout
	releaseSlot := orchestrator.holdRunSlot()
	go func() {
		defer releaseSlot()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
		defer cancel()

		if err := orchestrator.runSyncSequence(ctx, GetRefreshBunkingJobs(), overrides, batch); err != nil {
			slog.Error("Refresh bunking failed", "error", err, "year", year)
		}
		releaseSlot()
		processQueuedSyncs(orchestrator)
	}()

	return e.JSON(http.StatusOK, map[string]any{
		"message": "Bunking refresh started (bunks, plans, assignments)",
		"status":  "started",
	})
}

// refreshFamilyCampOverrides builds the REQUEST-SCOPED instances a session-scoped Refresh
// Housing runs, keyed by job id. An empty or "all" session returns nil, which makes
// RunSyncSequenceWithServices behave exactly like RunSyncSequence.
//
// Only the two custom-values jobs are overridden, and that is the whole point: measured
// against production sync_runs they are ~96%% of the chain's ~13.5 minutes, while the other
// four (attendees, persons, family_camp_derived, lodging_assignments) are year-wide by nature
// and cost about half a minute between them. Narrowing those would save nothing and would
// leave the board reading a partially-refreshed year.
//
// These are fresh instances rather than the registered singletons deliberately -- see
// RunSyncSequenceWithServices, and kindred#2105 for the bug that rule exists to prevent.
func refreshFamilyCampOverrides(app core.App, client *campminder.Client, session string) map[string]Service {
	if session == "" || session == DefaultSession {
		return nil
	}

	personSvc := NewPersonCustomFieldValuesSync(app, client)
	personSvc.SetScope(ScopeFamilyCamp)
	personSvc.SetSession(session)

	householdSvc := NewHouseholdCustomFieldValuesSync(app, client)
	householdSvc.SetScope(ScopeFamilyCamp)
	householdSvc.SetSession(session)

	return map[string]Service{
		scopedID(serviceNamePersonCustomValues, ScopeFamilyCamp):    personSvc,
		scopedID(serviceNameHouseholdCustomValues, ScopeFamilyCamp): householdSvc,
	}
}

// refreshFamilyCampSeasonOverrides is the Refresh Housing chain for a season other than the
// primary: every one of the six jobs runs the season's own instance (svcs, a yearServices set),
// and the two custom-values jobs are narrowed to the weekend on screen exactly as
// refreshFamilyCampOverrides narrows the primary's. Unlike the primary's chain, no job may fall
// back to the registered instance -- that instance is the primary's -- so a job missing from
// svcs is an error and nothing runs.
func refreshFamilyCampSeasonOverrides(svcs map[string]Service, session string) (map[string]Service, error) {
	weekendScoped := map[string]bool{
		scopedID(serviceNamePersonCustomValues, ScopeFamilyCamp):    true,
		scopedID(serviceNameHouseholdCustomValues, ScopeFamilyCamp): true,
	}
	out := make(map[string]Service, len(weekendScoped)+4)
	for _, job := range GetRefreshFamilyCampJobs() {
		svc := svcs[job]
		if svc == nil {
			return nil, fmt.Errorf("no season instance for %s", job)
		}
		if weekendScoped[job] && session != "" && session != DefaultSession {
			if sessioned, ok := svc.(interface{ SetSession(string) }); ok {
				sessioned.SetSession(session)
			}
		}
		out[job] = svc
	}
	return out, nil
}

// refreshFamilyCampTimeout bounds one Refresh Housing press. See handleRefreshFamilyCamp.
const refreshFamilyCampTimeout = 45 * time.Minute

// handleRefreshFamilyCamp triggers a full family-camp housing refresh: attendees ->
// persons -> person_custom_values_family_camp -> household_custom_values_family_camp
// -> family_camp_derived -> lodging_assignments (kindred#2478).
//
// The timeout (refreshFamilyCampTimeout) is 45 minutes, not handleRefreshBunking's 10.
// Measured against sync_runs (production snapshot 2026-08-23, status='success'), this
// chain averaged 13m31s and was seen at 17m39s -- almost entirely the two bounded
// custom-values jobs, over a family-camp union of 782 persons / 448 households. That
// sized the old 25-minute timeout.
//
// Since campership SP1 the unscoped chain also carries the aid cohort: those same two
// registered jobs widen by it (withAidCohort), measured at about 890 persons / 513
// households on the prod snapshot, before the newly fetched Nov-Dec postings
// (a posting household brings in every member). That roughly doubles the custom-values
// share, so the estimate is ~27 minutes typical and ~35 at the old worst case. 45 minutes
// leaves ~25% above that; 25 would cut the chain off before family_camp_derived and
// lodging_assignments, leaving the board on yesterday's cabins.
//
// Those figures are the UNSCOPED chain, and the timeout is still sized for it
// deliberately: a request naming one weekend runs several times faster
// (kindred#2601) and never includes the aid cohort, but an absent session is still a
// supported mode and still has to fit. Sizing the timeout to the scoped case would
// truncate the unscoped one.
func handleRefreshFamilyCamp(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()

	// The weekend currently on screen, as a session cm_id (kindred#2601). Absent means the
	// whole family-camp cohort, which is what every caller sent before this parameter existed.
	session := e.Request.URL.Query().Get("session")
	if !IsValidSession(session) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errInvalidSessionParam,
		})
	}

	// The named weekend must be one this chain's own scope recognizes.
	//
	// The two cohort paths resolve differently and only one of them filters by type: the
	// unscoped branch goes through GetFamilyCampSessionCMIDs (`session_type = 'family'`),
	// while the scoped branch goes through ResolveSessionCMIDs, which applies no type filter
	// at all and fans a `main` session out to its AG children. IsValidSession checks only the
	// format. Without this guard the bounded family-camp jobs can be pointed at a SUMMER
	// cohort -- spending CampMinder calls on the wrong people, under a job name and log label
	// that both say family camp, while the weekend the operator asked for goes unrefreshed
	// and the handler has already answered 200.
	//
	// Deliberately reuses GetFamilyCampSessionCMIDs rather than re-deriving the rule, so the
	// scoped path cannot drift from the unscoped one about what the scope MEANS.
	//
	// The weekend is resolved in the season staff are viewing (?year=, absent = the primary):
	// CampMinder reuses session ids across years, so after the Oct 15 rollover a prior-season
	// weekend checked against the primary is refused, or worse, passes as a different weekend.
	year, primary, yearErr := viewedSeason(e.Request.URL.Query().Get("year"))
	if yearErr != nil {
		return answerSeasonError(e, yearErr)
	}
	if session != "" && session != DefaultSession {
		familyCMIDs, famErr := NewSessionResolver(e.App).GetFamilyCampSessionCMIDs(year)
		if famErr != nil {
			return e.JSON(http.StatusInternalServerError, map[string]any{
				"error": "Could not resolve family-camp sessions: " + famErr.Error(),
			})
		}

		requested, _ := strconv.Atoi(session) // IsValidSession already proved this parses.
		if !slices.Contains(familyCMIDs, requested) {
			return e.JSON(http.StatusBadRequest, map[string]any{
				"error": fmt.Sprintf(
					"Session %d is not a family-camp weekend in %d.", requested, year),
			})
		}
	}

	// Check if any family-camp-refresh-related sync is already running.
	//
	// Collection-group-aware (kindred#2491 Face A), not a plain IsRunning(job) over the six
	// literal names: "person_custom_values_family_camp" and
	// "household_custom_values_family_camp" write the same PocketBase collections as the
	// unrestricted "person_custom_values" / "household_custom_values" jobs under different
	// registered names (kindred#2489), so the literal check does not see the weekly sweep --
	// or an operator's on-demand custom-values run -- as a writer of what this chain is about
	// to rewrite. runSingleSyncInternal blocks the bounded job anyway, so the cost of missing
	// it here is not a data race but a worse failure: this handler answers 200 "started",
	// attendees and persons run, and then the sequence aborts before family_camp_derived and
	// lodging_assignments -- leaving the board on yesterday's cabins while the operator has
	// been told the refresh began. For the four jobs outside the group map this is exactly
	// the check IsRunning makes.
	for _, job := range GetRefreshFamilyCampJobs() {
		if orchestrator.IsCustomValuesCollectionRunning(job) {
			return e.JSON(http.StatusConflict, map[string]any{
				"error":  "Family camp refresh already in progress",
				"status": "running",
			})
		}
	}

	// Run attendees -> persons -> person_custom_values_family_camp ->
	// household_custom_values_family_camp -> family_camp_derived -> lodging_assignments
	// sequentially.
	// Built BEFORE the goroutine: these instances belong to this request, and constructing
	// them here keeps the handler the only thing that decides what this press covers.
	//
	// A season other than the primary runs ALL six jobs on that season's own instances, filed
	// under that season: the four year-wide jobs would otherwise sync the primary, and the
	// press would read as a success while the board on screen stayed as it was.
	batch := newBatch(triggerManual).forSession(session)
	var overrides map[string]Service
	if year == primary {
		overrides = refreshFamilyCampOverrides(e.App, orchestrator.BaseClient(), session)
	} else {
		var buildErr error
		overrides, buildErr = refreshFamilyCampSeasonOverrides(orchestrator.yearServices(year, false), session)
		if buildErr != nil {
			return e.JSON(http.StatusInternalServerError, map[string]any{
				"error": fmt.Sprintf("Could not build the %d refresh: %v", year, buildErr),
			})
		}
		batch = batch.forYear(year)
	}

	// The chain holds the staff queue for its whole length, as Refresh Bunking does.
	releaseSlot := orchestrator.holdRunSlot()
	go func() {
		defer releaseSlot()
		ctx, cancel := context.WithTimeout(context.Background(), refreshFamilyCampTimeout)
		defer cancel()

		if err := orchestrator.runSyncSequence(ctx, GetRefreshFamilyCampJobs(), overrides, batch); err != nil {
			e.App.Logger().Error("Refresh family camp failed", "error", err, "session", session, "year", year)
		}
		releaseSlot()
		processQueuedSyncs(orchestrator)
	}()

	return e.JSON(http.StatusOK, map[string]any{
		"message": "Family camp housing refresh started (attendees, persons, custom values, derived, lodging assignments)",
		"status":  "started",
	})
}

// csvUploadResult holds the result of reading a CSV from multipart form
type csvUploadResult struct {
	data     []byte
	filename string
}

// readCSVFromMultipart extracts CSV data from a multipart form
func readCSVFromMultipart(form *multipart.Reader) (*csvUploadResult, error) {
	var result csvUploadResult

	for {
		part, err := form.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("error reading form data")
		}

		if part.FormName() == "file" {
			result.filename = part.FileName()
			// Limit CSV upload to 50MB to prevent OOM from oversized uploads
			const maxCSVSize = 50 * 1024 * 1024
			limitedReader := io.LimitReader(part, maxCSVSize+1)
			result.data, err = io.ReadAll(limitedReader)
			if err != nil {
				_ = part.Close()
				return nil, fmt.Errorf("error reading CSV file")
			}
			if len(result.data) > maxCSVSize {
				_ = part.Close()
				return nil, fmt.Errorf("CSV file exceeds maximum size of 50MB")
			}
		}
		if err := part.Close(); err != nil {
			slog.Warn("Error closing multipart part", "error", err)
		}
	}

	if len(result.data) == 0 {
		return nil, fmt.Errorf("no CSV file provided")
	}

	// Strip UTF-8 BOM if present
	if len(result.data) >= 3 && result.data[0] == 0xEF && result.data[1] == 0xBB && result.data[2] == 0xBF {
		result.data = result.data[3:]
		slog.Info("Stripped UTF-8 BOM from CSV file")
	}

	return &result, nil
}

// parseAndValidateCSV parses CSV headers and validates required columns
func parseAndValidateCSV(csvData []byte) ([]string, error) {
	reader := csv.NewReader(bytes.NewReader(csvData))
	reader.LazyQuotes = true
	reader.TrimLeadingSpace = true
	reader.FieldsPerRecord = -1

	headers, err := reader.Read()
	if err != nil {
		return nil, fmt.Errorf("invalid CSV format: %w", err)
	}

	// Trim whitespace from headers
	for i := range headers {
		headers[i] = strings.TrimSpace(headers[i])
	}

	return headers, nil
}

// findMissingColumns checks for required columns (case-insensitive)
func findMissingColumns(headers, required []string) []string {
	var missing []string
	for _, req := range required {
		found := false
		for _, header := range headers {
			if strings.EqualFold(header, req) {
				found = true
				break
			}
		}
		if !found {
			missing = append(missing, req)
		}
	}
	return missing
}

// determineUploadYear is the season an uploaded bunk-request CSV belongs to: the ?year= staff
// were viewing, absent = the primary. A year that is present but not a synced season is an error
// (errSeasonNotSynced, a 400): it used to fall back to the primary silently, filing one season's
// requests under another.
func determineUploadYear(yearParam string) (int, error) {
	year, _, err := viewedSeason(yearParam)
	return year, err
}

// saveCSVWithBackup saves CSV data with automatic backup of existing file
func saveCSVWithBackup(csvDir string, uploadYear int, csvData []byte) (string, error) {
	if err := os.MkdirAll(csvDir, 0750); err != nil { //nolint:gosec // G301: data dir permissions
		return "", fmt.Errorf("failed to create directory")
	}

	latestFilename := fmt.Sprintf("%d_latest.csv", uploadYear)
	latestPath := filepath.Join(csvDir, latestFilename)

	// Create backup of existing file if it exists
	if _, err := os.Stat(latestPath); err == nil {
		backupName := fmt.Sprintf("%d_backup_%s.csv", uploadYear, time.Now().Format("20060102_150405"))
		backupPath := filepath.Join(csvDir, backupName)
		if err := os.Rename(latestPath, backupPath); err != nil {
			slog.Warn("Failed to create backup", "error", err)
		}
	}

	if err := os.WriteFile(latestPath, csvData, 0600); err != nil {
		return "", fmt.Errorf("failed to save CSV file")
	}

	return latestPath, nil
}

// handleBunkRequestsUpload handles CSV file upload for bunk requests
func handleBunkRequestsUpload(e *core.RequestEvent, scheduler *Scheduler) error {
	form, err := e.Request.MultipartReader()
	if err != nil {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": "Invalid multipart form"})
	}

	// Read and validate CSV from form
	uploadResult, err := readCSVFromMultipart(form)
	if err != nil {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": err.Error()})
	}

	// Parse and validate CSV headers
	headers, err := parseAndValidateCSV(uploadResult.data)
	if err != nil {
		slog.Error("CSV parsing error", "error", err)
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error":     err.Error(),
			"details":   "Please ensure the file is a valid CSV with comma-separated values",
			"file_size": len(uploadResult.data),
		})
	}
	slog.Info("CSV headers found", "headers", headers)

	// Check required columns
	if missing := findMissingColumns(headers, bunkRequestRequiredColumns); len(missing) > 0 {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error":            "Missing required columns",
			"missing_columns":  missing,
			"found_columns":    headers,
			"required_columns": bunkRequestRequiredColumns,
		})
	}

	// Determine upload year and save file
	uploadYear, err := determineUploadYear(e.Request.URL.Query().Get("year"))
	if err != nil {
		return answerSeasonError(e, err)
	}
	primary, err := ParseSeasonYear()
	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{"error": err.Error()})
	}
	csvDir := filepath.Join(scheduler.app.DataDir(), "bunk_requests")

	latestPath, err := saveCSVWithBackup(csvDir, uploadYear, uploadResult.data)
	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{"error": err.Error()})
	}
	slog.Info("CSV file saved", "year", uploadYear, "path", latestPath)

	// Record when it was uploaded. Without that the import would judge this file by the last upload's
	// time and could refuse it as older (bunk_upload_guard.go), so failing here fails the upload.
	if err := writeUploadMetadata(csvDir, &uploadMetadataFile{
		BunkRequestsUploadMetadata: BunkRequestsUploadMetadata{
			Filename:   uploadResult.filename,
			UploadedAt: time.Now().Format(time.RFC3339),
		},
		Size:        len(uploadResult.data),
		HeaderCount: len(headers),
		Year:        uploadYear,
	}); err != nil {
		slog.Error("Error writing upload metadata", "error", err)
		return e.JSON(http.StatusInternalServerError, map[string]any{
			"error": "Could not record when the file was uploaded, so it was not imported; upload it again",
		})
	}

	// Optionally trigger sync and/or process_requests
	runSync := e.Request.URL.Query().Get("run_sync") == boolTrueStr
	runProcessRequestsParam := e.Request.URL.Query().Get("run_process_requests")
	runProcessRequests := runProcessRequestsParam == boolTrueStr || runProcessRequestsParam == "1"

	// process_requests only runs if sync also runs (it depends on sync completing first)
	processRequestsStarted := runSync && runProcessRequests

	if runSync {
		orchestrator := scheduler.GetOrchestrator()
		if !orchestrator.IsRunning("bunk_requests") {
			// The import and the processing after it are one press: the staff queue waits for both.
			releaseSlot := orchestrator.holdRunSlot()
			go func() {
				defer func() {
					releaseSlot()
					processQueuedSyncs(orchestrator)
				}()
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
				defer cancel()

				// Run bunk_requests sync first and wait for completion. A CSV upload is an
				// operator action, so this is a manual batch of one. A prior season's upload
				// imports with that season's own instance, which reads <year>_latest.csv;
				// the registered one would import the primary's file.
				var syncErr error
				if uploadYear == primary {
					syncErr = orchestrator.runJobToEnd(ctx, "bunk_requests", newBatch(triggerManual), nil)
				} else if svc := orchestrator.seasonInstance("bunk_requests", uploadYear, false); svc == nil {
					syncErr = fmt.Errorf("no %d instance for bunk_requests", uploadYear)
				} else {
					syncErr = orchestrator.runForSeason(ctx, "bunk_requests", uploadYear, svc)
				}
				if syncErr != nil {
					slog.Warn("Error running bunk_requests sync", "error", syncErr)
					return // Don't run process_requests if sync failed
				}

				// Chain process_requests after bunk_requests completes
				if runProcessRequests {
					slog.Info("Chaining process_requests after bunk_requests sync")
					markErr := orchestrator.markSyncRunningForYear("process_requests", seasonYear(uploadYear, primary))
					if markErr != nil {
						slog.Warn("Could not mark process_requests running (may already be running)", "error", markErr)
					} else {
						// Fresh context — don't share the upload's shorter timeout
						processCtx, processCancel := context.WithTimeout(context.Background(), getProcessRequestsTimeout())
						defer processCancel()

						processor := NewRequestProcessor(scheduler.app)
						// Clear existing bunk_requests for reprocessed persons/fields
						// to avoid unique constraint violations on re-upload
						processor.ClearExisting = true
						// Always collect pipeline traces for CSV uploads
						processor.CollectTraces = true
						processor.Trigger = "upload"
						// The upload's season, not the primary (0 keeps "the primary").
						processor.Year = seasonYear(uploadYear, primary)

						// Panic recovery — matches /process-requests endpoint pattern
						defer func() {
							if r := recover(); r != nil {
								slog.Error("process_requests panicked", "panic", r)
								orchestrator.FinalizeSyncStatus("process_requests", Stats{}, fmt.Errorf("panic: %v", r))
							}
						}()

						// No force (intake handles processed flags), but clear_existing
						// is set above to avoid unique constraint collisions on re-upload
						procErr := processor.Sync(processCtx)
						orchestrator.FinalizeSyncStatus("process_requests", processor.GetStats(), procErr)
					}
				}
			}()
		}
	}

	return e.JSON(http.StatusOK, map[string]any{
		"message":                  "CSV uploaded successfully",
		"filename":                 uploadResult.filename,
		"header_count":             len(headers),
		"sync_started":             runSync,
		"process_requests_started": processRequestsStarted,
		"year":                     uploadYear,
	})
}

// resolveServiceStatuses answers for every service, preferring live orchestrator state and
// falling back to the last run recorded in `sync_runs`.
//
// The fallback is the read half of kindred#2284. lastCompletedStatus is wiped on every
// container restart — that is why the table was created — but nothing read it back, so this
// endpoint reported every service `idle` after a restart with a full history on disk. The app
// shell renders its freshness lines off `end_time` ("Assignments synced …" on summer,
// "Housing synced …" on weekend), so those lines vanished entirely rather than going stale,
// until the next sync repopulated memory. A mid-morning deploy meant no freshness readout
// until the 3am cron.
//
// PRECEDENCE IS LIVE-FIRST AND IT MATTERS: memory is the only source that knows about a run
// happening right now, and the table only ever holds completed runs. Reading the table first
// would replace a `running` job with its previous completion and stall the client's polling.
//
// The history is fetched ONCE for the whole loop rather than per service — see
// LastRecordedRuns, which also explains why this does not live inside GetStatus.
func resolveServiceStatuses(orchestrator *Orchestrator, syncTypes []string) map[string]any {
	recorded := orchestrator.LastRecordedRuns()
	failures := orchestrator.lastRunFailures(0)

	statuses := make(map[string]any, len(syncTypes))
	for _, syncType := range syncTypes {
		// ONE GetStatus call per service, held in a local. Calling it twice — once to test
		// and once to use — takes the status mutex twice and leaves a window in which a run
		// can finish between them, so the test and the value disagree.
		live := orchestrator.GetStatus(syncType)
		switch {
		case live != nil:
			statuses[syncType] = withLastRunFailed(
				withLastSuccess(withLastRealRun(live, recorded[syncType]), recorded[syncType]), failures[syncType], true)
		case recorded[syncType] != nil:
			statuses[syncType] = withLastRunFailed(
				withLastSuccess(recorded[syncType], recorded[syncType]), failures[syncType], false)
		default:
			// Never run, or pruned past the retention window. Genuinely nothing to say.
			statuses[syncType] = map[string]string{
				"status": "idle",
			}
		}
	}
	return statuses
}

// withLastRealRun stamps a dry run's payload entry (running or finished) with the job's last
// REAL successful run, so a freshness line can date the job by that run instead (Status.LastRealRun).
//
// The status slot keeps a dry run on purpose: Manage > Sync shows it, with its "Dry run" chip
// and its would-be counts. But the slot is also what the shell's freshness lines read
// ("Assignments synced N ago", the Camperships and Analytics chips), and a dry run wrote nothing,
// so its end_time must not move them -- the 2017-2025 replay dry-runs every job first.
//
// recorded is the same sync_runs read the fallback below uses (LastRecordedRuns), which already
// skips dry rows and failed runs. A real run that failed after the last success is therefore
// not what a dry run's entry falls back to; a freshness line names a run that succeeded, as it
// does after a restart. nil when the job has no real success on record: nothing to date it by.
// live is GetStatus's copy, so stamping it never reaches the stored slot.
func withLastRealRun(live, recorded *Status) *Status {
	if live.DryRun {
		live.LastRealRun = recorded
	}
	return live
}

// withLastSuccess stamps an entry with the job's last real success (Status.LastSuccessAt): its own end
// when it is itself a real success, otherwise the end of recorded, the last real successful run from
// sync_runs (LastRecordedRuns skips dry and failed rows). Left nil when there is none. status is
// GetStatus's copy or a freshly read row, so stamping it never reaches the stored slot.
func withLastSuccess(status, recorded *Status) *Status {
	switch {
	case status.Status == "success" && !status.DryRun && status.EndTime != nil:
		end := *status.EndTime
		status.LastSuccessAt = &end
	case recorded != nil && recorded.EndTime != nil:
		end := *recorded.EndTime
		status.LastSuccessAt = &end
	}
	return status
}

// withLastRunFailed stamps an entry with whether a real run since the job's last success failed
// (Status.LastRunFailed). A live entry that is itself a finished REAL run answers for itself; any
// other entry -- a run still going, a dry run, a rehydrated last success -- takes recordedFailed,
// the newest real run in sync_runs (lastRunFailures). That is what keeps the flag through the dry
// run or the live run after a failure, and for a page first opened mid-run. status is GetStatus's
// copy or a freshly read row, so stamping it never reaches the stored slot.
func withLastRunFailed(status *Status, recordedFailed, isLive bool) *Status {
	if isLive && !status.DryRun && (status.Status == statusFailed || status.Status == statusSuccess) {
		status.LastRunFailed = status.Status == statusFailed
	} else {
		status.LastRunFailed = recordedFailed
	}
	return status
}

// resolveServiceStatusesForSeason is resolveServiceStatuses for one synced season's Manage >
// Sync cards (?year=): each job's live run or last completion of THAT season
// (GetStatusForSeason), falling back to that season's rows in sync_runs. primary is the primary
// season.
func resolveServiceStatusesForSeason(orchestrator *Orchestrator, syncTypes []string, year, primary int) map[string]any {
	recorded := orchestrator.LastRecordedRunsForSeason(year)
	failures := orchestrator.lastRunFailures(year)

	statuses := make(map[string]any, len(syncTypes))
	for _, syncType := range syncTypes {
		live := orchestrator.GetStatusForSeason(syncType, year, primary)
		switch {
		case live != nil:
			statuses[syncType] = withLastRunFailed(
				withLastSuccess(withLastRealRun(live, recorded[syncType]), recorded[syncType]), failures[syncType], true)
		case recorded[syncType] != nil:
			statuses[syncType] = withLastRunFailed(
				withLastSuccess(recorded[syncType], recorded[syncType]), failures[syncType], false)
		default:
			statuses[syncType] = map[string]string{
				"status": "idle",
			}
		}
	}
	return statuses
}

// statusYearParam reads the sync-status endpoint's optional ?year=. Absent (0) is the
// any-season payload every surface but Manage > Sync reads, unchanged; a named year must be
// one of the synced seasons, [primary, primary-1].
func statusYearParam(raw string, primary int) (int, error) {
	if raw == "" {
		return 0, nil
	}
	year, err := strconv.Atoi(raw)
	if err != nil || (year != primary && year != primary-1) {
		return 0, fmt.Errorf("year must be one of the synced seasons, %d or %d", primary, primary-1)
	}
	return year, nil
}

// statusSyncTypes returns every job the sync-status payload reports on.
//
// Derived from the registry, because the failure mode of a hand-written list here is severe
// and has happened twice: the two bounded family-camp jobs were absent, so useSyncStatusAPI
// saw nothing running during a 13-minute refresh, stopped polling, and could never detect the
// cutover (kindred#2591); reconcile_request_lifecycle was absent, so its dashboard row read
// "idle" while it ran (kindred#2593). The payload is what the client can SEE.
//
// A job missing from this list has no per-job status the client can read, and on a FLAG-LESS
// run path that is fatal to polling: useSyncStatusAPI's refetchInterval keeps polling while
// `_daily_sync_running`/`_historical_sync_running` is set OR some per-job entry reports
// running/pending. RunDailySync and RunSyncWithOptions hold one of those flags throughout, so
// a job missing here merely reads "idle" on the dashboard. RunSyncSequence -- the Refresh
// Housing and Refresh Bunking path -- sets NO flag, so there the per-job entry is the only
// signal, and a job absent from this list means polling stops mid-run and the completion is
// never detected.
//
// Necessary, not sufficient, for a job to SHOW in the admin sync UI: SyncTab renders cards
// from the frontend's own hand-maintained list (YEAR_SYNC_TYPES in
// frontend/src/components/admin/syncTypes.ts) and useSyncCompletionToasts iterates
// SYNC_DISPLAY_NAMES, neither of which is derived from this payload. Publishing a job here
// fixes polling and completion detection; giving it a card is a separate edit -- one
// syncTypes.test.ts pins against this function via the registry (see
// frontend/src/test/backendSyncJobIds.ts).
//
// Order is registry declaration order, NOT execution order, and nothing observes it: the
// payload is a JSON object keyed by job name (see handleSyncStatus), so the sequence does not
// survive serialization at all -- the client reads entries by key. The frontend coverage tests
// that compare this list against their own sort both sides first. getDailySyncJobs
// additionally applies orderQueue, which is why stranded_assignment_cleanup runs last there
// but is listed mid-Transform here.
func statusSyncTypes() []string { return allJobIDs() }

// statusPrimarySeason is the primary season the sync status payload reports, falling back to
// the calendar year when the season can't be resolved.
func statusPrimarySeason() int {
	now := nowFn()
	primary, err := PrimarySeason(now)
	if err != nil {
		primary = now.Year()
	}
	return primary
}

// seasonStatusFields is the season part of the sync status payload. `_configured_year` keeps its
// meaning (the primary season) and its fallback to the calendar year when the season can't be
// resolved.
func seasonStatusFields() map[string]any {
	primary := statusPrimarySeason()
	return map[string]any{
		"_configured_year": primary,
		"_synced_years":    []int{primary, primary - 1},
		"_season_source":   SeasonSource(),
	}
}

// handleSyncStatus returns the status of all sync jobs.
//
// Optional ?year= names a synced season, and the per-job entries are then that season's own
// (Manage > Sync passes the season it is viewing): the scheduled runs sync two seasons, and the
// prior season's nightly run would otherwise stand in for the primary's on every card. Without
// it the payload is exactly what it was -- each job's latest run of any season -- because the
// other surfaces watch a prior season's Refresh Housing or CSV processing finish through it.
func handleSyncStatus(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()

	primary := statusPrimarySeason()
	viewedYear, err := statusYearParam(e.Request.URL.Query().Get("year"), primary)
	if err != nil {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": err.Error()})
	}

	// Get status of all known sync types. The payload is a JSON object keyed by job
	// name, so this order is documentation rather than protocol -- it is kept aligned
	// with getDailySyncJobs so the list reads as the sequence it describes.
	// Note: "persons" is a combined sync that populates persons, households, AND person_tags
	// tables from a single API call - there are no separate households or person_tags syncs
	syncTypes := statusSyncTypes()

	var statuses map[string]any
	if viewedYear == 0 {
		statuses = resolveServiceStatuses(orchestrator, syncTypes)
	} else {
		statuses = resolveServiceStatusesForSeason(orchestrator, syncTypes, viewedYear, primary)
	}

	// Add daily sync status
	statuses["_daily_sync_running"] = orchestrator.IsDailySyncRunning()

	// Add weekly sync status
	statuses["_weekly_sync_running"] = orchestrator.IsWeeklySyncRunning()

	// Add historical sync status
	statuses["_historical_sync_running"] = orchestrator.IsHistoricalSyncRunning()
	if orchestrator.IsHistoricalSyncRunning() {
		statuses["_historical_sync_year"] = orchestrator.GetHistoricalSyncYear()
	}

	// Whether Cancel would stop anything, and the seasons whose last full run stopped early with
	// the jobs it never reached (run_controls.go).
	statuses["_cancelable"] = orchestrator.IsCancelable()
	statuses["_stopped_runs"] = orchestrator.StoppedRuns()

	// Season fields: the primary season (`_configured_year`), the seasons the scheduled runs
	// cover, and whether the env override or the Oct 15 rule picked the primary.
	for k, v := range seasonStatusFields() {
		statuses[k] = v
	}

	// Each season's newest bunk-request CSV upload, by season year: a season that never had one is
	// absent, so the top bar says nothing for it. The whole map whatever ?year= asks, because the
	// top bar reads this payload without a year. Read failures are logged but not surfaced: "no
	// upload yet" is the right thing for the frontend to show either way.
	if uploads, err := readBunkRequestsUploads(scheduler.app.DataDir()); err != nil {
		slog.Warn("Failed to read bunk_requests upload metadata", "error", err)
	} else if len(uploads) > 0 {
		statuses["_bunk_requests_uploads"] = uploads
	}

	// Add queue info
	queue := orchestrator.GetQueuedSyncs()
	statuses["_queue"] = queueStatusInfo(queue)
	statuses["_queue_length"] = len(queue)

	// Add current run progress (remaining jobs in current sequence)
	runType, remaining, total, completed := orchestrator.GetCurrentRunProgress()
	if runType != "" {
		statuses["_current_run"] = map[string]any{
			"type":           runType,
			"total_jobs":     total,
			"completed_jobs": completed,
			"remaining_jobs": remaining,
		}
	}

	return e.JSON(http.StatusOK, statuses)
}

// handleUnifiedSync handles both current year and historical syncs via a single endpoint
// Replaces the separate handleDailySync and handleHistoricalSync handlers
// Query params: year (required), service (default: all), includeCustomValues, debug
// Returns 202 Accepted if enqueued, 200 OK if started immediately, 409 if queue full
func handleUnifiedSync(e *core.RequestEvent, scheduler *Scheduler) error {
	// Parse required year parameter
	yearStr := e.Request.URL.Query().Get("year")
	if yearStr == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	// Bounded at both ends. An unbounded upper end is not permissive, it is a silent
	// failure: ?year=99999 was accepted, and then every sync_runs row of that run failed the
	// column's max check and was swallowed by the write path's slog.Error — a green sync and
	// an empty table.
	//
	// ValidSyncYear is the single spelling of that range for every year-taking handler in
	// this file. The one deliberate exception is handleFinancialTransactionsSync, which caps
	// at the current year for a reason stated at the site. (Five service-level validators in
	// sync/ still say 2017-2099 by hand; they are unreachable above 2050 because the
	// handlers reject first, so they are left alone rather than widened here.)
	year, err := strconv.Atoi(yearStr)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Parse service parameter (default: all)
	service := e.Request.URL.Query().Get("service")
	if service == "" {
		service = DefaultService
	}

	// Get current year from environment
	currentYear, yerr := ParseSeasonYear()
	if yerr != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{"error": yerr.Error()})
	}

	// Parse optional query parameters
	includeCustomValuesParam := e.Request.URL.Query().Get("includeCustomValues")
	includeCustomValues := includeCustomValuesParam == boolTrueStr || includeCustomValuesParam == "1"

	debugParam := e.Request.URL.Query().Get("debug")
	debug := debugParam == boolTrueStr || debugParam == "1"

	// dry_run=true must compute without writing, on both the immediate path below and the
	// queued one (EnqueueUnifiedSync / processQueuedSyncs's "unified" case). Before this fix
	// the parameter was parsed nowhere in this handler at all: it was accepted, echoed
	// nowhere, and discarded, so a documented dry-run request performed a real write
	// (kindred#2334).
	dryRunParam := e.Request.URL.Query().Get("dry_run")
	dryRun := dryRunParam == boolTrueStr || dryRunParam == "1"

	// Get user info for queue tracking
	requestedBy := ""
	if e.Auth != nil {
		requestedBy = e.Auth.GetString("email")
	}

	// Reject an unknown or cron-only ?service= up front, before either the immediate or the
	// queued path can start. ResolveUnifiedSyncServices returns nil -- distinct from empty --
	// for a service the registry does not declare as individually routable, and that must be a
	// 400: resolving it to a run of nothing would answer 200 for a sync that never happens, and
	// passing it through (what this endpoint did until Stage 3) starts a real run of a job with
	// no route, or of a service that does not exist at all.
	//
	// A season the scheduled runs cover (the primary or N-1) runs every job its nightly pass
	// runs, Jotform and request processing included; only a year outside the synced pair is a
	// historical replay that skips the SyncedSeasonsOnly jobs (spec §5, audit Fix E).
	services := ResolveUnifiedSyncServices(service, includeCustomValues, syncedSeasonsInclude(year))
	if services == nil {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Unknown sync service: %s", service),
		})
	}
	if service == "multi_workbook_export" && google.WritesRefused() {
		return answerGoogleWritesRefused(e)
	}

	// skip=<job,job> leaves jobs out of a historical replay, on both paths below. It is refused
	// for a synced season (N or N-1): that run is the live data's refresh, every job its nightly
	// pass runs reads what the jobs before it wrote, and a run of N or N-1 must stay exactly what
	// it was. Like ?service=, it is settled here, before either path can start.
	skip, err := parseSkipParam(e.Request.URL.Query().Get("skip"))
	if err != nil {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": err.Error()})
	}
	if len(skip) > 0 {
		if syncedSeasonsInclude(year) {
			return e.JSON(http.StatusBadRequest, map[string]any{
				"error": fmt.Sprintf("skip is for a historical replay only; %d is a synced season", year),
			})
		}
		services = subtractJobs(services, skip)
		if len(services) == 0 {
			return e.JSON(http.StatusBadRequest, map[string]any{
				"error": "skip leaves no job to run",
			})
		}
	}

	orchestrator := scheduler.GetOrchestrator()

	// Reject up front, before either the immediate or the queued path can start, if dry_run
	// was requested against a service that cannot honor it. This must happen synchronously
	// here: both paths below do their real work in a goroutine after the response is already
	// sent, so a check placed inside RunSyncWithOptions would only ever produce a background
	// log line, never the 400 an operator actually needs to see (kindred#2334's ruled fix
	// direction is "either honor it or reject the request", never a silent partial write).
	if dryRun {
		if unsupported := orchestrator.UnsupportedDryRunServices(services); len(unsupported) > 0 {
			return e.JSON(http.StatusBadRequest, map[string]any{
				"error": fmt.Sprintf("dry_run is not supported for: %s",
					strings.Join(unsupported, ", ")),
				"unsupported_services": unsupported,
			})
		}
	}

	// Check if any sync is already running.
	// Check all sync flags to prevent race conditions (e.g., when global sync triggers first)
	if orchestrator.IsAnyQueueBusy() {
		// Sync is running - try to enqueue
		qs, err := orchestrator.EnqueueUnifiedSyncWithSkip(
			year, service, includeCustomValues, debug, dryRun, skip, requestedBy)
		if err != nil {
			// Queue is full
			return e.JSON(http.StatusConflict, map[string]any{
				"error": err.Error(),
			})
		}

		// Successfully queued - return 202 Accepted. dry_run is echoed from the stored queue
		// item (qs.DryRun), not the local dryRun variable, so a duplicate request that
		// deduped onto an existing item reports what that item will actually do.
		position := orchestrator.GetQueuePositionByID(qs.ID)
		queued := map[string]any{
			"status":              "queued",
			"queue_id":            qs.ID,
			"position":            position,
			"year":                year,
			"service":             service,
			"includeCustomValues": includeCustomValues,
			"debug":               debug,
			"dry_run":             qs.DryRun,
		}
		if len(qs.Skip) > 0 {
			queued["skip"] = qs.Skip
		}
		return e.JSON(http.StatusAccepted, queued)
	}

	// IMPORTANT: Orchestrator uses Year=0 to indicate current year mode
	// This enables bunk_requests and process_requests inclusion
	// Year > 0 triggers historical mode (each job runs a year-scoped instance; the registry is untouched)
	optsYear := year
	if year == currentYear {
		optsYear = 0 // Current year mode
	}

	// Create sync options
	opts := Options{
		Year:                optsYear,
		IncludeCustomValues: includeCustomValues,
		Debug:               debug,
		DryRun:              dryRun,
	}

	// Set services to sync. services was already resolved above (and validated non-nil), and
	// for the named-service branch ResolveUnifiedSyncServices returns exactly []string{service}
	// -- reuse it rather than rebuilding the same one-element slice a second time.
	// With skip=, the post-skip list is what runs, for "all" too.
	if service != DefaultService || len(skip) > 0 {
		opts.Services = services
	}

	// Run in background with queue processing on completion
	go func() {
		// Panic recovery to ensure sync flags are cleared if something goes wrong
		defer func() {
			if r := recover(); r != nil {
				slog.Error("Panic during unified sync",
					"panic", r,
					"year", year,
					"service", service,
				)
				orchestrator.ClearSyncFlags()
			}
		}()

		slog.Info("Unified sync: Job started",
			"year", year,
			"service", service,
			"includeCustomValues", includeCustomValues,
			"debug", debug,
			"dry_run", dryRun,
			"isCurrentYear", year == currentYear,
		)
		if len(skip) > 0 {
			slog.Info("Unified sync: historical replay skipping jobs", "year", year, "skip", skip)
		}

		ctx, cancel := context.WithTimeout(context.Background(), unifiedTimeout(includeCustomValues))
		defer cancel()

		// Store cancel function so running sync can be canceled
		clearCancel := orchestrator.SetActiveSyncCancel(cancel)
		defer clearCancel()

		if err := orchestrator.RunSyncWithOptions(ctx, opts); err != nil {
			slog.Error("Unified sync failed", "year", year, "service", service, "error", err)
		}
		clearCancel() // this run is over; what the queue starts next has its own

		// Process queue after sync completes
		processQueuedSyncs(orchestrator)
	}()

	started := map[string]any{
		"message":             "Sync started",
		"year":                year,
		"service":             service,
		"includeCustomValues": includeCustomValues,
		"debug":               debug,
		"dry_run":             dryRun,
	}
	if len(skip) > 0 {
		started["skip"] = skip
	}
	return e.JSON(http.StatusOK, started)
}

// processQueuedSyncs runs the queued staff presses, one after another, until none is left or
// another run is in flight (takeQueuedSync). Every run calls it when it ends, having first let go
// of its running flag or queue slot. The last run to end is the one that starts the queue.
func processQueuedSyncs(orchestrator *Orchestrator) {
	// Panic recovery to ensure sync flags are cleared if something goes wrong
	defer func() {
		if r := recover(); r != nil {
			slog.Error("Panic during queued sync processing", "panic", r)
			orchestrator.ClearSyncFlags()
		}
	}()

	for {
		qs, release := orchestrator.takeQueuedSync()
		if qs == nil {
			return
		}
		runQueuedSync(orchestrator, qs)
		release()
	}
}

// runQueuedSync runs one queued press to its end. Handles all three types: unified, phase, and
// individual.
func runQueuedSync(orchestrator *Orchestrator, qs *QueuedSync) {
	slog.Info("Processing queued sync",
		"id", qs.ID,
		"type", qs.Type,
		"year", qs.Year,
		"service", qs.Service,
	)

	// Run the queued sync with cancel support
	ctx, cancel := context.WithTimeout(context.Background(), queuedTimeout(qs))
	defer cancel()

	// Store cancel function so running sync can be canceled
	defer orchestrator.SetActiveSyncCancel(cancel)()

	// Handle based on queue item type
	switch qs.Type {
	case "phase":
		// Run all jobs in the phase sequentially
		phase := Phase(qs.Service)
		jobs := phaseExecutionJobs(phase)
		slog.Info("Queued phase sync: Running jobs",
			"phase", phase, "year", qs.Year, "jobs", jobs, "debug", qs.Debug)

		// The phase's jobs are one queue and so one batch, filed under the year the
		// operator asked for. currentSyncYear below is process-global and only feeds
		// GetStatus's "pending" rendering; the runs themselves take their year from here.
		batch := newBatch(triggerManual).forYear(qs.Year)

		// The phase holds a queue slot for its whole run, so the all-seasons re-sync cannot start
		// in a gap between two of its jobs.
		releasePhase, claimErr := orchestrator.claimPhaseRun(ctx)
		if claimErr != nil {
			slog.Error("Queued phase sync abandoned while waiting for the queues", "phase", phase, "error", claimErr)
			break
		}
		// Checked again at run time, and only once the slot is held: an item queued while its
		// season was still synced can be dequeued, or wait out the all-seasons hold, past the
		// Oct 15 rollover that closes it.
		if msg := runPhaseSeasonRefusal(qs.Year, phase); msg != "" {
			releasePhase()
			slog.Error("Queued phase sync dropped", "id", qs.ID, "phase", phase, "year", qs.Year, "reason", msg)
			break
		}

		// Set the current sync year so services use correct year
		orchestrator.mu.Lock()
		orchestrator.currentSyncYear = qs.Year
		orchestrator.mu.Unlock()

		defer func() {
			orchestrator.mu.Lock()
			orchestrator.currentSyncYear = 0
			orchestrator.mu.Unlock()
		}()

		canceled := false
		for _, jobID := range jobs {
			select {
			case <-ctx.Done():
				slog.Error("Queued phase sync canceled", "phase", phase, "error", ctx.Err())
				canceled = true
			default:
			}
			if canceled {
				break
			}

			// The prior synced season runs its own instance (see phaseSeasonInstance).
			if seasonSvc, skip := phaseSeasonInstance(orchestrator, jobID, qs.Year, qs.Debug); skip {
				slog.Error("Queued phase sync: no instance for its season, not running it on the primary's",
					"phase", phase, "job", jobID, "year", qs.Year)
				continue
			} else if seasonSvc != nil {
				slog.Info("Queued phase sync: Running job", "phase", phase, "job", jobID, "year", qs.Year)
				if err := orchestrator.runJobToEnd(ctx, jobID, batch, seasonSvc); err != nil {
					slog.Error("Queued phase sync: job failed", "phase", phase, "job", jobID, "error", err)
				}
				continue
			}

			// Set year and debug on the service before running
			if svc := orchestrator.GetService(jobID); svc != nil {
				// Set year so service queries correct year's data
				if yearSetter, ok := svc.(YearSetter); ok {
					yearSetter.SetYear(qs.Year)
				}
				// Set debug if requested
				if qs.Debug {
					if debuggable, ok := svc.(Debuggable); ok {
						debuggable.SetDebug(true)
						slog.Info("Queued phase sync: debug enabled for job", "job", jobID)
					}
				}
			}

			slog.Info("Queued phase sync: Running job", "phase", phase, "job", jobID, "year", qs.Year)
			if err := orchestrator.runJobToEnd(ctx, jobID, batch, nil); err != nil {
				slog.Error("Queued phase sync: job failed",
					"phase", phase, "job", jobID, "error", err)
				// Continue with next job even if one fails
			}

			// Clear debug flag after job completes
			if qs.Debug {
				if svc := orchestrator.GetService(jobID); svc != nil {
					if debuggable, ok := svc.(Debuggable); ok {
						debuggable.SetDebug(false)
					}
				}
			}
		}
		releasePhase()
		slog.Info("Queued phase sync completed", "id", qs.ID, "phase", phase, "year", qs.Year)

	case "individual":
		// The job holds a queue slot while it runs, so the all-seasons re-sync cannot take its
		// hold before the job registers as running and then run under it.
		releaseRun, claimErr := orchestrator.claimIndividualRun(ctx)
		if claimErr != nil {
			slog.Error("Queued individual sync abandoned while waiting for the queues",
				"job", qs.Service, "error", claimErr)
			break
		}
		// Run single job
		slog.Info("Queued individual sync: Running job", "job", qs.Service, "year", qs.Year, "debug", qs.Debug)

		// A season other than the primary (staff were viewing N-1 when they queued it) runs that
		// season's own instance, exactly as handleIndividualSync's immediate path does. The
		// primary is resolved now, not at enqueue time: an item queued as the primary just before
		// the Oct 15 rollover is the prior season by the time it runs, and is run as one.
		if primary, perr := ParseSeasonYear(); perr == nil && qs.Year != 0 && qs.Year != primary &&
			GetPhaseForJob(qs.Service) != PhaseGlobal {
			svc := orchestrator.seasonInstance(qs.Service, qs.Year, qs.Debug)
			if svc == nil {
				slog.Error("Queued individual sync: no instance for its season, not running it on the primary's",
					"id", qs.ID, "job", qs.Service, "year", qs.Year)
			} else if err := orchestrator.runForSeason(ctx, qs.Service, qs.Year, svc); err != nil {
				slog.Error("Queued individual sync failed",
					"id", qs.ID, "job", qs.Service, "year", qs.Year, "error", err)
			} else {
				slog.Info("Queued individual sync completed",
					"id", qs.ID, "job", qs.Service, "year", qs.Year)
			}
			releaseRun()
			break
		}

		// Set year and debug on the service before running
		if svc := orchestrator.GetService(qs.Service); svc != nil {
			// Set year so service queries correct year's data
			if yearSetter, ok := svc.(YearSetter); ok {
				yearSetter.SetYear(qs.Year)
			}
			// Set debug if requested
			if qs.Debug {
				if debuggable, ok := svc.(Debuggable); ok {
					debuggable.SetDebug(true)
					slog.Info("Queued individual sync: debug enabled", "job", qs.Service)
				}
			}
		}

		origin := newBatch(triggerManual).forYear(qs.Year)
		if err := orchestrator.runJobToEnd(ctx, qs.Service, origin, nil); err != nil {
			slog.Error("Queued individual sync failed",
				"id", qs.ID, "job", qs.Service, "year", qs.Year, "error", err)
		} else {
			slog.Info("Queued individual sync completed",
				"id", qs.ID, "job", qs.Service, "year", qs.Year)
		}
		releaseRun()

		// Clear debug flag after job completes
		if qs.Debug {
			if svc := orchestrator.GetService(qs.Service); svc != nil {
				if debuggable, ok := svc.(Debuggable); ok {
					debuggable.SetDebug(false)
				}
			}
		}

	case "unified", "":
		// Empty type for backward compatibility with existing queued items
		// Determine year mode — currentYear only needed here
		currentYear, err := ParseSeasonYear()
		if err != nil {
			slog.Error("Year resolution failed for unified sync", "error", err)
			break
		}
		optsYear := qs.Year
		if qs.Year == currentYear {
			optsYear = 0 // Current year mode
		}

		// Create sync options. DryRun: qs.DryRun is the queued path's half of kindred#2334 --
		// EnqueueUnifiedSync stored the operator's dry_run request on the queue item, and this
		// is where it has to survive into the actual run or the flag is lost between the 202
		// response and the write.
		opts := Options{
			Year:                optsYear,
			IncludeCustomValues: qs.IncludeCustomValues,
			Debug:               qs.Debug,
			DryRun:              qs.DryRun,
		}

		// Set services to sync
		if qs.Service != DefaultService {
			opts.Services = []string{qs.Service}
		}

		// A queued replay's skip= (validated by handleUnifiedSync before it was queued). The
		// season is checked again: a rollover while it waited can make it a synced season, and
		// a run of N or N-1 never skips a job, so that run is refused rather than run short.
		if len(qs.Skip) > 0 {
			if syncedSeasonsInclude(qs.Year) {
				slog.Error("Queued historical replay refused: its season is now synced, and skip is for a replay only",
					"id", qs.ID, "year", qs.Year, "skip", qs.Skip)
				break
			}
			opts.Services = subtractJobs(
				ResolveUnifiedSyncServices(qs.Service, qs.IncludeCustomValues, false), qs.Skip)
			if len(opts.Services) == 0 {
				slog.Error("Queued historical replay refused: skip leaves no job to run",
					"id", qs.ID, "year", qs.Year, "skip", qs.Skip)
				break
			}
		}

		if err := orchestrator.RunSyncWithOptions(ctx, opts); err != nil {
			slog.Error("Queued unified sync failed",
				"id", qs.ID, "year", qs.Year, "service", qs.Service, "dry_run", qs.DryRun, "error", err)
		} else {
			slog.Info("Queued unified sync completed",
				"id", qs.ID, "year", qs.Year, "service", qs.Service, "dry_run", qs.DryRun)
		}

	default:
		slog.Error("Unknown queued sync type", "id", qs.ID, "type", qs.Type)
	}
}

// handleCancelQueuedSync handles canceling a queued sync by ID
func handleCancelQueuedSync(e *core.RequestEvent, scheduler *Scheduler) error {
	// Get the queue ID from path parameter
	id := e.Request.PathValue("id")
	if id == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": "Missing queue ID",
		})
	}

	orchestrator := scheduler.GetOrchestrator()

	// Try to cancel the queued sync
	if !orchestrator.CancelQueuedSync(id) {
		return e.JSON(http.StatusNotFound, map[string]any{
			"error": "Queued sync not found",
			"id":    id,
		})
	}

	return e.JSON(http.StatusOK, map[string]any{
		"message": "Queued sync canceled",
		"id":      id,
	})
}

// handleCancelRunningSync handles canceling the currently running sync
func handleCancelRunningSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()

	// Try to cancel the running sync
	if !orchestrator.CancelRunningSync() {
		return e.JSON(http.StatusNotFound, map[string]any{
			"error": "No sync currently running",
		})
	}

	return e.JSON(http.StatusOK, map[string]any{
		"message": "Running sync canceled",
	})
}

// handleHourlySync triggers the hourly sync sequence
func handleHourlySync(e *core.RequestEvent, scheduler *Scheduler) error {
	// Check if hourly sync is already running
	if scheduler.IsHourlySyncRunning() {
		return e.JSON(http.StatusConflict, map[string]any{
			"error": "Hourly sync already in progress",
		})
	}

	// Trigger hourly sync
	scheduler.TriggerHourlySync()

	return e.JSON(http.StatusOK, map[string]any{
		"message": "Hourly sync triggered",
	})
}

// handleWeeklySync triggers the weekly sync sequence (global data jobs)
func handleWeeklySync(e *core.RequestEvent, scheduler *Scheduler) error {
	// Check if weekly sync is already running
	if scheduler.IsWeeklySyncRunning() {
		return e.JSON(http.StatusConflict, map[string]any{
			"error": "Weekly sync already in progress",
		})
	}

	// Trigger weekly sync
	scheduler.TriggerWeeklySync()

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Weekly sync triggered",
		"services": GetWeeklySyncJobs(),
	})
}

// handleCustomValuesSync triggers the custom values sync (person + household custom field values)
func handleCustomValuesSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()

	// Check if custom values sync is already running. Collection-group-aware (kindred#2491
	// Face A): the daily cron's bounded family-camp jobs ("person_custom_values_family_camp",
	// "household_custom_values_family_camp" -- kindred#2489) write these exact same
	// collections under different registered names, so a check against only the two literal
	// unrestricted names missed them.
	if orchestrator.IsCustomValuesCollectionRunning("person_custom_values") ||
		orchestrator.IsCustomValuesCollectionRunning("household_custom_values") {
		return e.JSON(http.StatusConflict, map[string]any{
			"error": "Custom values sync already in progress",
		})
	}

	// Trigger custom values sync
	scheduler.TriggerCustomValuesSync()

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Custom values sync triggered",
		"services": GetCustomValuesSyncJobs(),
	})
}

// handleGetAvailableYears returns available years from the database
func handleGetAvailableYears(e *core.RequestEvent, app *pocketbase.PocketBase) error {
	// Query distinct years from camp_sessions table
	var years []int

	err := app.DB().NewQuery(`
		SELECT DISTINCT year 
		FROM camp_sessions 
		WHERE year IS NOT NULL 
		ORDER BY year DESC
	`).Column(&years)

	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{
			"error": "Failed to query available years",
		})
	}

	// Get current year from environment
	currentYear, err := ParseSeasonYear()
	if err != nil {
		currentYear = time.Now().Year()
	}

	return e.JSON(http.StatusOK, map[string]any{
		"current":   currentYear,
		"available": years,
	})
}

// handleTestConnection tests the CampMinder client connection
func handleTestConnection(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()

	// Get the base client
	if orchestrator.baseClient == nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{
			"error": "CampMinder client not initialized",
			"hint": "Check that CAMPMINDER_API_KEY and CAMPMINDER_CLIENT_ID are set, and that CAMPMINDER_SEASON_ID, " +
				"an optional override, is a valid year if it is set at all",
		})
	}

	// Test authentication by making a simple API call
	// We'll use GetSessions as it's a read-only operation
	sessions, err := orchestrator.baseClient.GetSessions()
	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{
			"error":   "CampMinder connection failed",
			"details": err.Error(),
			"hint":    "Check API credentials and network connectivity",
			"config": map[string]any{
				"client_id": orchestrator.baseClient.GetClientID(),
				"season_id": orchestrator.baseClient.GetSeasonID(),
			},
		})
	}

	// Success - return connection info
	return e.JSON(http.StatusOK, map[string]any{
		"status":  "connected",
		"message": "CampMinder client connection successful",
		"config": map[string]any{
			"client_id":      orchestrator.baseClient.GetClientID(),
			"season_id":      orchestrator.baseClient.GetSeasonID(),
			"sessions_found": len(sessions),
		},
	})
}

// answerGoogleWritesRefused is every staff route's answer when it names the export and this
// process may not write to Google (google.WritesRefused). The job is not registered then, so
// accepting the request would only fail it in the background.
func answerGoogleWritesRefused(e *core.RequestEvent) error {
	return e.JSON(http.StatusBadRequest, map[string]any{"error": google.ErrWritesRefused.Error()})
}

// exportButtonTimeout bounds one press of the export button.
const exportButtonTimeout = 10 * time.Minute

// exportButtonRun is one press of the export button, as the run the orchestrator registers. It
// sets the shared export's fields inside Sync, once the run holds the job's slot, so a refused
// press never touches an export that is running.
type exportButtonRun struct {
	export         *MultiWorkbookExport
	years          []int // empty = a full export of season
	includeGlobals bool  // with years only
	season         int   // the current season
}

// GetStats implements Service.
func (r *exportButtonRun) GetStats() Stats { return r.export.GetStats() }

// Sync implements Service.
func (r *exportButtonRun) Sync(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, exportButtonTimeout)
	defer cancel()

	if len(r.years) > 0 {
		slog.Info("Starting multi-workbook export for specific years",
			"years", r.years,
			"includeGlobals", r.includeGlobals,
		)
		return r.export.SyncForYears(ctx, r.years, r.includeGlobals)
	}

	// Default: full export (globals + current year). r.export is the orchestrator's
	// long-lived singleton, also reachable from other call sites that mutate one of
	// its fields and never reset it -- three generic YearSetter sites (a queued
	// "Run Phase -> Export", a queued individual run, the synchronous phase-run
	// handler) for year and the changed-collections filter, and RunSyncWithOptions'
	// dry-run loop for dryRun. This standalone button is none of those runs, so it
	// cannot assume the instance still holds what a plain click means.
	//
	// THE RULE, stated once so it does not have to be rediscovered a fourth time:
	// every field Sync() reads gets set explicitly, right here, in this one block.
	// This has been found the hard way three separate times -- year (fix round 2
	// Critical #3, TestHandleMultiWorkbookExportDefaultBranchResetsYear), the
	// changed-collections filter (fix round 2 Critical #3, ...ClearsFilter), and
	// dryRun (final-review Important I2, ...ResetsDryRun) -- and each was found in a
	// separate round because the first two fixes did not say this out loud.
	r.export.SetYear(r.season)
	// nil means "export everything" (ChangedCollectionsAware's doc comment) -- spec
	// §5's one entry point that must mean it.
	r.export.SetChangedCollections(nil)
	// A dry-run full sync's SetDryRun(true) must not silently skip this button's write.
	r.export.SetDryRun(false)
	slog.Info("Starting multi-workbook export for current year", "year", r.season)
	return r.export.Sync(ctx)
}

// handleMultiWorkbookExport handles the multi-workbook export
// Exports globals to a dedicated workbook and year data to per-year workbooks.
// Query parameters:
//   - years: comma-separated list of years to export (empty = current year)
//   - includeGlobals: "true" to include globals export (default: true for current year, false for historical)
func handleMultiWorkbookExport(e *core.RequestEvent, scheduler *Scheduler) error {
	// Check if Google Sheets is configured
	if !google.IsEnabled() {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": "Google Sheets export is not enabled",
			"hint":  "Set GOOGLE_SHEETS_ENABLED=true and configure credentials",
		})
	}
	if google.WritesRefused() {
		return answerGoogleWritesRefused(e)
	}

	// Parse optional years parameter
	yearsParam := e.Request.URL.Query().Get("years")
	years, err := ParseExportYearsParam(yearsParam)
	if err != nil {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid years parameter: %v", err),
		})
	}

	// The season staff are viewing (?year=, absent = the primary), sent by Manage > Sync's card.
	// With no explicit years, a prior synced season exports that season's workbook alone, so the
	// button never exports the primary while staff are working N-1; a year outside the synced
	// pair is refused, as on every other staff route.
	viewed, viewedPrimary, seasonErr := viewedSeason(e.Request.URL.Query().Get("year"))
	if seasonErr != nil {
		return answerSeasonError(e, seasonErr)
	}
	if len(years) == 0 && viewed != viewedPrimary {
		years = []int{viewed}
	}

	// Parse optional includeGlobals parameter
	// Default: true for current year sync, false for historical
	includeGlobalsParam := e.Request.URL.Query().Get("includeGlobals")
	includeGlobals := len(years) == 0 // Default to true for current year
	if includeGlobalsParam != "" {
		includeGlobals = includeGlobalsParam == boolTrueStr || includeGlobalsParam == "1"
	}

	// currentSeason anchors both the manual-years validation bound below and the default
	// branch's explicit SetYear below -- resolved via ParseSeasonYear(), the same clock
	// Sync()'s globals gate reads (m.year == currentSeason, multi_workbook_export.go), so the
	// two can never disagree. time.Now().Year() used to anchor this instead: it agrees with
	// ParseSeasonYear() in ordinary operation, which is exactly why that divergence went
	// unnoticed -- off-season, or while preparing next season (the ordinary reason
	// CAMPMINDER_SEASON_ID exists to differ from the wall clock), it sent this button the
	// wrong year's workbook and silently dropped globals. Fail closed, as every neighboring
	// path does (e.g. RunSingleSync), rather than falling back to the wall clock.
	currentSeason, err := ParseSeasonYear()
	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{
			"error": fmt.Sprintf("Cannot resolve current season: %v", err),
		})
	}

	// Validate years if provided
	if len(years) > 0 {
		if err := ValidateExportYears(years, currentSeason); err != nil {
			return e.JSON(http.StatusBadRequest, map[string]any{
				"error": err.Error(),
			})
		}
	}

	orchestrator := scheduler.GetOrchestrator()

	// Get the service
	service := orchestrator.GetService("multi_workbook_export")
	multiExport, ok := service.(*MultiWorkbookExport)
	if !ok || multiExport == nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{
			"error": "Multi-workbook export service not available",
			"hint":  "Ensure GOOGLE_SHEETS_ENABLED=true and credentials are configured",
		})
	}

	// The run is filed under the season it writes. No screen asks for several at once; such a
	// run is filed under the primary.
	origin := newBatch(triggerManual)
	if len(years) == 1 {
		origin = origin.forYear(seasonYear(years[0], currentSeason))
	}
	run := &exportButtonRun{
		export: multiExport, years: years, includeGlobals: includeGlobals, season: currentSeason,
	}
	// The check for a running export and the start are one step in the orchestrator, so of two
	// presses only one starts.
	if err := orchestrator.RunSingleSyncWithService(
		context.Background(), "multi_workbook_export", run, origin,
	); err != nil {
		const running = "Multi-workbook export already in progress"
		return e.JSON(http.StatusConflict, map[string]any{
			"error": running,
			// What the PocketBase client shows; from `error` alone staff read "Something went wrong."
			"message":  running,
			"status":   "running",
			"syncType": "multi_workbook_export",
		})
	}

	// Build response
	response := map[string]any{
		"message":  "Multi-workbook export started",
		"status":   "started",
		"syncType": "multi_workbook_export",
	}
	if len(years) > 0 {
		response["years"] = years
		response["includeGlobals"] = includeGlobals
	}

	return e.JSON(http.StatusOK, response)
}

// handlePersonCustomFieldValuesSync handles the on-demand person custom field values sync
// This is expensive (1 API call per person) so supports session filtering
//
//nolint:dupl // Similar pattern to handleHouseholdCustomFieldValuesSync, intentional for person variant
func handlePersonCustomFieldValuesSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "person_custom_values"

	// Note: "already running" check is handled by RunSingleSyncWithService below,
	// which reserves the run and returns an error if the sync is already in progress

	// Parse session filter (accepts "all" or a numeric cm_id)
	session := normalizeSession(e.Request.URL.Query().Get("session"))

	// Validate session parameter
	if !IsValidSession(session) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errInvalidSessionParam,
		})
	}

	// Parse debug parameter
	debugParam := e.Request.URL.Query().Get("debug")
	debug := debugParam == boolTrueStr || debugParam == "1"

	// Request-scoped instance — never the shared registered singleton. Mutating the
	// singleton let a rejected (409) request's SetSession stick before MarkSyncRunning ever
	// ran, silently narrowing whichever request was actually in flight (#2105).
	// RunSingleSyncWithService also reserves the run atomically, so the check-then-mutate gap
	// the old pattern had between GetService and MarkSyncRunning can't reopen.
	service, origin, answered, answerErr := onDemandCustomValuesRun(e, orchestrator, syncType, session, debug,
		func() Service {
			svc := NewPersonCustomFieldValuesSync(e.App, orchestrator.BaseClient())
			svc.SetSession(session)
			svc.SetDebug(debug)
			return svc
		})
	if answered {
		return answerErr
	}

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Minute)
	defer cancel()

	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    err.Error(),
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting person_custom_values sync",
		"session", session,
		"debug", debug,
	)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  fmt.Sprintf("%s sync started", syncType),
		"status":   "started",
		"syncType": syncType,
		"session":  session,
		"debug":    debug,
	})
}

// onDemandCustomValuesRun picks the instance and origin for an on-demand custom-values run in the
// season staff are viewing (?year=, absent = the primary). The primary runs the instance
// primaryInstance builds, exactly as before; a prior season runs its own instance, which reads
// CampMinder through a client for that season, narrowed to the same session and filed under that
// season. answered is true when the request was refused and already answered; the handler then
// returns err (the response write's own error) and starts nothing.
func onDemandCustomValuesRun(
	e *core.RequestEvent, orchestrator *Orchestrator, syncType, session string, debug bool,
	primaryInstance func() Service,
) (svc Service, origin runOrigin, answered bool, err error) {
	year, primary, seasonErr := viewedSeason(e.Request.URL.Query().Get("year"))
	if seasonErr != nil {
		return nil, runOrigin{}, true, answerSeasonError(e, seasonErr)
	}
	if year == primary {
		return primaryInstance(), newBatch(triggerManual), false, nil
	}
	if svc = orchestrator.seasonInstance(syncType, year, debug); svc == nil {
		return nil, runOrigin{}, true, e.JSON(http.StatusInternalServerError, map[string]any{
			"error": fmt.Sprintf("no %d instance for %s", year, syncType),
		})
	}
	if sessioned, ok := svc.(interface{ SetSession(string) }); ok {
		sessioned.SetSession(session)
	}
	return svc, newBatch(triggerManual).forYear(year), false, nil
}

// handleHouseholdCustomFieldValuesSync handles the on-demand household custom field values sync
// This is expensive (1 API call per household) so supports session filtering
//
//nolint:dupl // Similar pattern to handlePersonCustomFieldValuesSync, intentional for household variant
func handleHouseholdCustomFieldValuesSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "household_custom_values"

	// Note: "already running" check is handled by RunSingleSyncWithService below,
	// which reserves the run and returns an error if the sync is already in progress

	// Parse session filter (accepts "all" or a numeric cm_id)
	session := normalizeSession(e.Request.URL.Query().Get("session"))

	// Validate session parameter
	if !IsValidSession(session) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errInvalidSessionParam,
		})
	}

	// Parse debug parameter
	debugParam := e.Request.URL.Query().Get("debug")
	debug := debugParam == boolTrueStr || debugParam == "1"

	// Request-scoped instance — never the shared registered singleton. Mutating the
	// singleton let a rejected (409) request's SetSession stick before MarkSyncRunning ever
	// ran, silently narrowing whichever request was actually in flight (#2105).
	// RunSingleSyncWithService also reserves the run atomically, so the check-then-mutate gap
	// the old pattern had between GetService and MarkSyncRunning can't reopen.
	service, origin, answered, answerErr := onDemandCustomValuesRun(e, orchestrator, syncType, session, debug,
		func() Service {
			svc := NewHouseholdCustomFieldValuesSync(e.App, orchestrator.BaseClient())
			svc.SetSession(session)
			svc.SetDebug(debug)
			return svc
		})
	if answered {
		return answerErr
	}

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Minute)
	defer cancel()

	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    err.Error(),
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting household_custom_values sync",
		"session", session,
		"debug", debug,
	)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  fmt.Sprintf("%s sync started", syncType),
		"status":   "started",
		"syncType": syncType,
		"session":  session,
		"debug":    debug,
	})
}

// transactionBackfillYear parses the financial-transactions route's optional ?year=. ""
// means the configured season (0). Anything else must be a valid sync year no later than
// next season: CampMinder already holds season N+1 while N is live, and the daily run
// covers N+1, so an on-demand re-sync of it must not be refused.
//
// "Next season" is max(calendar year, configured season) + 1. The owner switches
// CAMPMINDER_SEASON_ID to the upcoming season around mid-November, and from then until
// January the daily run's N+1 is two calendar years ahead; a calendar-only bound would
// refuse it. configured is 0 when the season cannot be read, leaving the calendar bound.
func transactionBackfillYear(param string, now time.Time, configured int) (int, error) {
	if param == "" {
		return 0, nil
	}
	upper := max(now.Year(), configured) + 1
	y, err := strconv.Atoi(param)
	if err != nil || !ValidSyncYear(y) || y > upper {
		return 0, fmt.Errorf("invalid year parameter %q: must be between %d and %d",
			param, syncYearMin, upper)
	}
	return y, nil
}

// transactionBackfiller is the part of FinancialTransactionsSync a one-season backfill uses.
type transactionBackfiller interface {
	SyncForYear(ctx context.Context, year int) error
	GetStats() Stats
}

// backfillTransactions reads one season's transactions again, then tells FastAPI as a finished
// run does. The backfill runs outside the orchestrator, so nothing else would: every enrolled
// count dates a camper's spot by the camp fee, and would show the old one until its cache ran
// out. A failed read may have written part of the season, so it tells too.
func (o *Orchestrator) backfillTransactions(ctx context.Context, service transactionBackfiller, year int) {
	err := service.SyncForYear(ctx, year)
	o.notifyRunCompleted(serviceNameFinancialTransactions)
	if err != nil {
		slog.Error("Financial transactions historical sync failed", "year", year, "error", err)
		return
	}
	stats := service.GetStats()
	slog.Info("Financial transactions historical sync completed",
		"year", year,
		"created", stats.Created,
		"updated", stats.Updated,
		"skipped", stats.Skipped,
		"errors", stats.Errors,
	)
}

// handleFinancialTransactionsSync handles the financial transactions sync
// Accepts optional ?year=YYYY parameter for historical data sync
func handleFinancialTransactionsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "financial_transactions"

	yearParam := e.Request.URL.Query().Get("year")

	// A synced season (absent = the primary) runs like every other card: it shows as running, is
	// on record under the season pressed, and waits its turn behind a running job.
	if _, _, err := viewedSeason(yearParam); err == nil {
		return handleIndividualSync(e, scheduler, syncType)
	}

	// Any other season is an operator's one-season re-read, outside the run records. It stays
	// apart on purpose: a run filed under a closed season only creates (closed_season_create_only.go),
	// and this re-read updates.
	if orchestrator.IsRunning(syncType) {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	configured, _ := ParseSeasonYear() // 0 on error: the calendar year alone bounds ?year=
	year, err := transactionBackfillYear(yearParam, time.Now(), configured)
	if err != nil {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": err.Error()})
	}
	if year == 0 {
		// No year, and the primary itself cannot be resolved (an invalid CAMPMINDER_SEASON_ID).
		return handleIndividualSync(e, scheduler, syncType)
	}

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		defer cancel()

		slog.Info("Starting financial_transactions historical sync", "year", year)

		// Clone the client with the specified year
		if orchestrator.baseClient == nil {
			slog.Error("Cannot run historical sync - baseClient is nil")
			return
		}
		yearClient := orchestrator.baseClient.CloneWithYear(year)

		// Create a new service with the year client
		yearService := NewFinancialTransactionsSync(scheduler.app, yearClient)

		orchestrator.backfillTransactions(ctx, yearService, year)
	}()

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Financial transactions historical sync started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
	})
}

// handleFamilyCampDerivedSync handles the family camp derived tables computation endpoint
// Accepts required ?year=YYYY parameter to compute derived tables for a specific year
func handleFamilyCampDerivedSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := serviceNameFamilyCampDerived

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Parse optional dry-run parameter
	dryRunParam := e.Request.URL.Query().Get("dry_run")
	dryRun := dryRunParam == boolTrueStr || dryRunParam == "1"

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewFamilyCampDerivedSync(e.App)
	service.Year = year
	service.DryRun = dryRun

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year).forDryRun(dryRun)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Family camp derived computation already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting family_camp_derived computation", "year", year, "dry_run", dryRun)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Family camp derived computation started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
		"dry_run":  dryRun,
	})
}

// handleLodgingAssignmentsSync handles the lodging assignment ingest endpoint.
// Accepts a required ?year=YYYY parameter and an optional ?dry_run=true.
func handleLodgingAssignmentsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := serviceNameLodgingAssignments

	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}
	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	dryRunParam := e.Request.URL.Query().Get("dry_run")
	dryRun := dryRunParam == boolTrueStr || dryRunParam == "1"

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewLodgingAssignmentsSync(e.App)
	service.Year = year
	service.DryRun = dryRun

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year).forDryRun(dryRun)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Lodging assignment ingest already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting lodging_assignments ingest", "year", year, "dry_run", dryRun)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Lodging assignment ingest started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
		"dry_run":  dryRun,
	})
}

// handleStaffSkillsSync handles the staff skills extraction endpoint
// Accepts required ?year=YYYY parameter to extract skills for a specific year
func handleStaffSkillsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "staff_skills"

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Parse optional dry-run parameter
	dryRunParam := e.Request.URL.Query().Get("dry_run")
	dryRun := dryRunParam == boolTrueStr || dryRunParam == "1"

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewStaffSkillsSync(e.App)
	service.Year = year
	service.DryRun = dryRun

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year).forDryRun(dryRun)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Staff skills sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting staff_skills extraction", "year", year, "dry_run", dryRun)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Staff skills extraction started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
		"dry_run":  dryRun,
	})
}

// handleFinancialAidApplicationsSync handles the financial aid applications computation endpoint
// Accepts required ?year=YYYY parameter to compute FA applications for a specific year
func handleFinancialAidApplicationsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := serviceNameFinancialAidApplications

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Parse optional dry-run parameter
	dryRunParam := e.Request.URL.Query().Get("dry_run")
	dryRun := dryRunParam == boolTrueStr || dryRunParam == "1"

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewFinancialAidApplicationsSync(e.App)
	service.Year = year
	service.DryRun = dryRun
	service.IntakeTrigger = TriggerFinancialAidIntake

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year).forDryRun(dryRun)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Financial aid applications sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting financial_aid_applications extraction", "year", year, "dry_run", dryRun)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Financial aid applications extraction started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
		"dry_run":  dryRun,
	})
}

// handleHouseholdDemographicsSync handles the household demographics computation endpoint
// Accepts required ?year=YYYY parameter to compute demographics for a specific year
func handleHouseholdDemographicsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := serviceNameHouseholdDemographics

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Parse optional dry-run parameter
	dryRunParam := e.Request.URL.Query().Get("dry_run")
	dryRun := dryRunParam == boolTrueStr || dryRunParam == "1"

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewHouseholdDemographicsSync(e.App)
	service.Year = year
	service.DryRun = dryRun

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year).forDryRun(dryRun)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Household demographics computation already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting household_demographics computation", "year", year, "dry_run", dryRun)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Household demographics computation started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
		"dry_run":  dryRun,
	})
}

// phaseExecutionJobs returns the jobs actually run for phase -- what handleRunPhase and
// processQueuedSyncs iterate, as opposed to GetJobsForPhase's classification list used for
// phase metadata in handleGetPhases (and pinned as including all four custom-values jobs by
// family_camp_daily_cadence_test.go's TestSyncJobMeta_ScopeFamilyCampJobsAreExpensivePhase).
//
// The difference is now declared per row (TriggerPhaseRun) rather than filtered here: the two
// bounded family-camp jobs carry no triggers at all, because the daily cron
// (getDailySyncJobs) covers them minutes earlier and an admin-triggered "Custom Values" phase
// run would otherwise re-fetch the identical, already-fresh family-camp cohort -- kindred
// #2491 Face C, measured at ~11.5 min of rate-limited CampMinder quota. GetJobsForPhase itself
// is untouched; only the execution list is filtered.
func phaseExecutionJobs(phase Phase) []string { return inPhaseWithTrigger(phase, TriggerPhaseRun) }

// phaseSeasonInstance is the instance a Run Phase job runs when staff asked for the prior synced
// season (N-1): that season's own instance, so a client-backed job (which ignores SetYear) reads
// CampMinder for N-1 rather than the primary, and the registry stays the primary's. svc is nil
// when the registered instance runs as before: the primary, a global job, or a year outside the
// synced pair (a historical phase run, unchanged). skip is true for an N-1 job that has no season
// instance; it is not run on the primary's.
func phaseSeasonInstance(o *Orchestrator, job string, year int, debug bool) (svc Service, skip bool) {
	primary, err := ParseSeasonYear()
	if err != nil || year == primary || !syncedSeasonsInclude(year) || GetPhaseForJob(job) == PhaseGlobal {
		return nil, false
	}
	if svc = o.seasonInstance(job, year, debug); svc == nil {
		return nil, true
	}
	return svc, false
}

// runPhaseReadsCampMinder reports whether a Run Phase of phase calls the CampMinder API. Source
// and expensive do. Transform derives tables from stored rows (person_custom_values and the like)
// and FastAPI reads of PocketBase; process reads the uploaded CSV and asks FastAPI to process
// requests; export writes Google Sheets. None of those three calls CampMinder.
func runPhaseReadsCampMinder(phase Phase) bool {
	return phase == PhaseSource || phase == PhaseExpensive
}

// runPhaseSeasonRefusal is the refusal for a Run Phase that would read CampMinder for a season
// outside the synced pair [N, N-1], or "" when the phase may run. Only the synced seasons have
// a client of their own (phaseSeasonInstance); any other year's CampMinder jobs would run on the
// primary's client and file the primary's data under that year. A CLOSED season (isClosedSeason)
// is also one CampMinder answers with today's data; its path is the historical replay (Run Sync
// with that year). With an invalid CAMPMINDER_SEASON_ID no season can be placed, so the
// CampMinder phases are refused for every year, naming the setting.
func runPhaseSeasonRefusal(year int, phase Phase) string {
	if !runPhaseReadsCampMinder(phase) {
		return ""
	}
	seasons, err := SyncedSeasons(nowFn())
	if err != nil {
		return fmt.Sprintf("Run Phase can't read CampMinder until the season setting is fixed: %v", err)
	}
	if slices.Contains(seasons, year) {
		return ""
	}
	msg := fmt.Sprintf("Run Phase reads CampMinder only for the synced seasons %d and %d; for %d it "+
		"would file %d's data under %d.", seasons[0], seasons[1], year, seasons[0], year)
	if year < slices.Min(seasons) {
		msg += fmt.Sprintf(" %d is a closed season: use Run Sync for %d (the historical replay) instead.", year, year)
	}
	return msg
}

// handleGetPhases returns list of available sync phases with metadata
func handleGetPhases(e *core.RequestEvent) error {
	phases := GetAllPhases()

	type PhaseInfo struct {
		ID          string `json:"id"`
		Name        string `json:"name"`
		Description string `json:"description"`
		// Jobs is what the phase CONTAINS -- the classification list (GetJobsForPhase), used
		// for the header count and the card grid.
		Jobs []string `json:"jobs"`
		// RunJobs is what the Run Phase button STARTS (phaseExecutionJobs) -- a subset of
		// Jobs: the two bounded family-camp custom-values jobs are members of the Expensive
		// phase but are never started by an admin phase run (kindred#2489). A count beside a
		// button must describe what that button starts, not merely what the phase contains
		// (kindred#2600).
		RunJobs []string `json:"run_jobs"`
	}

	// Build phase info with human-readable names and descriptions
	phaseNames := map[Phase]string{
		PhaseSource:    "CampMinder",
		PhaseExpensive: "Custom Values",
		PhaseTransform: "Transform",
		PhaseProcess:   "Process",
		PhaseExport:    "Export",
	}

	phaseDescriptions := map[Phase]string{
		PhaseSource:    "Sync data from CampMinder API",
		PhaseExpensive: "Sync custom field values (slow, 1 API call per entity)",
		PhaseTransform: "Compute derived tables from synced data",
		PhaseProcess:   "Import CSV files and process with AI",
		PhaseExport:    "Export data to Google Sheets",
	}

	result := make([]PhaseInfo, 0, len(phases))
	for _, phase := range phases {
		result = append(result, PhaseInfo{
			ID:          string(phase),
			Name:        phaseNames[phase],
			Description: phaseDescriptions[phase],
			Jobs:        GetJobsForPhase(phase),
			RunJobs:     phaseExecutionJobs(phase),
		})
	}

	return e.JSON(http.StatusOK, map[string]any{
		"phases": result,
	})
}

// handleRunPhase runs all jobs in a specific sync phase
// Requires ?year=YYYY and ?phase=<phase> query parameters
// Returns 202 Accepted if enqueued, 200 OK if started immediately
func handleRunPhase(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Parse required phase parameter
	phaseParam := e.Request.URL.Query().Get("phase")
	if phaseParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": "Missing required phase parameter. Use ?phase=<source|expensive|transform|process|export>",
		})
	}

	// Validate phase
	phase := Phase(phaseParam)
	validPhase := false
	for _, p := range GetAllPhases() {
		if p == phase {
			validPhase = true
			break
		}
	}
	if !validPhase {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error":        "Invalid phase parameter",
			"valid_phases": []string{"source", "expensive", "transform", "process", "export"},
		})
	}

	// Get jobs for this phase
	jobs := phaseExecutionJobs(phase)
	if len(jobs) == 0 {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": "No jobs found for phase: " + string(phase),
		})
	}
	// The export is the export phase's only job.
	if phase == PhaseExport && google.WritesRefused() {
		return answerGoogleWritesRefused(e)
	}

	// Refused before the busy check below, so a refused phase is never queued either.
	if msg := runPhaseSeasonRefusal(year, phase); msg != "" {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": msg})
	}

	// Parse optional debug parameter
	debugParam := e.Request.URL.Query().Get("debug")
	debug := debugParam == boolTrueStr || debugParam == "1"

	// Get user info for queue tracking
	requestedBy := ""
	if e.Auth != nil {
		requestedBy = e.Auth.GetString("email")
	}

	// Check if any sync is already running (must match handleIndividualSync check)
	if orchestrator.IsAnyQueueBusy() {
		// Queue the phase sync instead of returning conflict (pass debug flag)
		qs, err := orchestrator.EnqueuePhaseSync(year, phase, debug, requestedBy)
		if err != nil {
			return e.JSON(http.StatusConflict, map[string]any{
				"error": err.Error(),
			})
		}

		// Successfully queued - return 202 Accepted
		position := orchestrator.GetQueuePositionByID(qs.ID)
		response := map[string]any{
			"status":   "queued",
			"queue_id": qs.ID,
			"position": position,
			"phase":    string(phase),
			"year":     year,
			"jobs":     jobs,
		}
		return e.JSON(http.StatusAccepted, response)
	}

	// Run phase jobs in background
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), phaseSyncTimeout)
		defer cancel()

		// One phase is one queue and so one batch, filed under the requested year rather
		// than read back off the process-global currentSyncYear below.
		batch := newBatch(triggerManual).forYear(year)

		// The phase holds a queue slot for its whole run (see the queued path above).
		releasePhase, claimErr := orchestrator.claimPhaseRun(ctx)
		if claimErr != nil {
			slog.Error("Phase sync abandoned while waiting for the queues", "phase", phase, "error", claimErr)
			return
		}
		defer releasePhase()

		// Set the current sync year so services use correct year
		// (same pattern as RunSyncWithOptions)
		orchestrator.mu.Lock()
		orchestrator.currentSyncYear = year
		orchestrator.mu.Unlock()

		defer func() {
			orchestrator.mu.Lock()
			orchestrator.currentSyncYear = 0
			orchestrator.mu.Unlock()
		}()

		slog.Info("Starting phase sync",
			"phase", phase,
			"year", year,
			"jobs", jobs,
			"debug", debug,
		)

		// Run jobs sequentially in order
		for _, jobID := range jobs {
			if err := ctx.Err(); err != nil {
				slog.Error("Phase sync canceled", "phase", phase, "error", err)
				break
			}

			// The prior synced season runs its own instance (see phaseSeasonInstance).
			if seasonSvc, skip := phaseSeasonInstance(orchestrator, jobID, year, debug); skip {
				slog.Error("Phase job: no instance for its season, not running it on the primary's",
					"phase", phase, "job", jobID, "year", year)
				continue
			} else if seasonSvc != nil {
				slog.Info("Running phase job", "phase", phase, "job", jobID, "year", year)
				if err := orchestrator.runJobToEnd(ctx, jobID, batch, seasonSvc); err != nil {
					slog.Error("Phase job failed", "phase", phase, "job", jobID, "error", err)
				}
				continue
			}

			// Set year and debug on the service before running
			if svc := orchestrator.GetService(jobID); svc != nil {
				// Set year so service queries correct year's data
				if yearSetter, ok := svc.(YearSetter); ok {
					yearSetter.SetYear(year)
				}
				// Set debug if requested
				if debug {
					if debuggable, ok := svc.(Debuggable); ok {
						debuggable.SetDebug(true)
					}
				}
			}

			slog.Info("Running phase job", "phase", phase, "job", jobID, "year", year)
			if err := orchestrator.runJobToEnd(ctx, jobID, batch, nil); err != nil {
				slog.Error("Phase job failed", "phase", phase, "job", jobID, "error", err)
				// Continue with next job even if one fails
			}

			// Clear debug after job completes
			if debug {
				if svc := orchestrator.GetService(jobID); svc != nil {
					if debuggable, ok := svc.(Debuggable); ok {
						debuggable.SetDebug(false)
					}
				}
			}
		}

		slog.Info("Phase sync completed", "phase", phase, "year", year)
		releasePhase() // the queue starts only once this run no longer counts as one

		// Process queue after phase sync completes
		processQueuedSyncs(orchestrator)
	}()

	response := map[string]any{
		"message": "Phase sync started",
		"status":  "started",
		"phase":   string(phase),
		"year":    year,
		"jobs":    jobs,
		"debug":   debug,
	}
	return e.JSON(http.StatusOK, response)
}

// handleCamperDietarySync handles the camper dietary extraction endpoint
// Accepts required ?year=YYYY parameter to extract dietary info for a specific year
func handleCamperDietarySync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "camper_dietary"

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewCamperDietarySync(e.App)
	service.Year = year

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Camper dietary sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting camper_dietary extraction", "year", year)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Camper dietary extraction started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
	})
}

// handleAidPostingsSync runs the campership ledger transform for one season.
// Accepts required ?year=YYYY parameter.
func handleAidPostingsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "aid_postings"

	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{"error": errMissingYearParam})
	}
	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.", syncYearMin, syncYearMax),
		})
	}

	// Request-scoped instance -- never the shared registered singleton (#1881).
	service := NewAidPostingsSync(e.App)
	service.Year = year
	service.LedgerTickTrigger = TriggerFinancialAidLedgerTicks

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error": "Aid ledger sync already in progress", "status": "running", "syncType": syncType,
		})
	}

	slog.Info("Starting aid_postings sync", "year", year)
	return e.JSON(http.StatusOK, map[string]any{
		"message": "Aid ledger sync started", "status": "started", "syncType": syncType, "year": year,
	})
}

// handleCamperTransportationSync handles the camper transportation extraction endpoint
// Accepts required ?year=YYYY parameter to extract transportation info for a specific year
func handleCamperTransportationSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "camper_transportation"

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewCamperTransportationSync(e.App)
	service.Year = year

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Camper transportation sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting camper_transportation extraction", "year", year)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Camper transportation extraction started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
	})
}

// handleQuestRegistrationsSync handles the Quest registrations extraction endpoint
// Accepts required ?year=YYYY parameter to extract Quest info for a specific year
func handleQuestRegistrationsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "quest_registrations"

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewQuestRegistrationsSync(e.App)
	service.Year = year

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Quest registrations sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting quest_registrations extraction", "year", year)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Quest registrations extraction started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
	})
}

// handleStaffApplicationsSync handles the staff applications extraction endpoint
// Accepts required ?year=YYYY parameter to extract staff application info for a specific year
func handleStaffApplicationsSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "staff_applications"

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewStaffApplicationsSync(e.App)
	service.Year = year

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Staff applications sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting staff_applications extraction", "year", year)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Staff applications extraction started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
	})
}

// handleStaffVehicleInfoSync handles the staff vehicle info extraction endpoint
// Accepts required ?year=YYYY parameter to extract staff vehicle info for a specific year
func handleStaffVehicleInfoSync(e *core.RequestEvent, scheduler *Scheduler) error {
	orchestrator := scheduler.GetOrchestrator()
	syncType := "staff_vehicle_info"

	// Parse required year parameter
	yearParam := e.Request.URL.Query().Get("year")
	if yearParam == "" {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": errMissingYearParam,
		})
	}

	year, err := strconv.Atoi(yearParam)
	if err != nil || !ValidSyncYear(year) {
		return e.JSON(http.StatusBadRequest, map[string]any{
			"error": fmt.Sprintf("Invalid year parameter. Must be between %d and %d.",
				syncYearMin, syncYearMax),
		})
	}

	// Request-scoped instance — never the shared registered singleton (#1881).
	service := NewStaffVehicleInfoSync(e.App)
	service.Year = year

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	origin := newBatch(triggerManual).forYear(year)
	if err := orchestrator.RunSingleSyncWithService(ctx, syncType, service, origin); err != nil {
		return e.JSON(http.StatusConflict, map[string]any{
			"error":    "Staff vehicle info sync already in progress",
			"status":   "running",
			"syncType": syncType,
		})
	}

	slog.Info("Starting staff_vehicle_info extraction", "year", year)

	return e.JSON(http.StatusOK, map[string]any{
		"message":  "Staff vehicle info extraction started",
		"status":   "started",
		"syncType": syncType,
		"year":     year,
	})
}

// queueStatusInfo is the status payload's _queue: each queued sync, in queue order.
func queueStatusInfo(queue []QueuedSync) []map[string]any {
	queueInfo := make([]map[string]any, len(queue))
	for i := range queue {
		qs := &queue[i]
		skip := qs.Skip // a replay's skip= jobs; an empty list, never null, for every other run
		if skip == nil {
			skip = []string{}
		}
		queueInfo[i] = map[string]any{
			"id":                    qs.ID,
			"year":                  qs.Year,
			"type":                  qs.Type, // "unified", "phase", "individual"
			"service":               qs.Service,
			"include_custom_values": qs.IncludeCustomValues,
			"dry_run":               qs.DryRun,
			"skip":                  skip,
			"position":              i + 1, // 1-based position
			"queued_at":             qs.QueuedAt.Format(time.RFC3339),
		}
	}
	return queueInfo
}
