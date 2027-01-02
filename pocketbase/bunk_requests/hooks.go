package bunkrequests

import (
	"log/slog"
	"sync"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// pairCoords identifies a (year, session, requester, requestee, type) tuple.
type pairCoords struct {
	Year        int
	SessionID   int
	Requester   int
	Requestee   int
	RequestType string
}

// SessionMoveKey is the metadata key under which reconcile_request_lifecycle
// (pocketbase/sync) notes what a request was before it declined it as
// ReasonSessionMismatch, because its camper had left the session. While the note
// is there, that job puts the request back if the camper returns.
const SessionMoveKey = "before_session_move"

// StatusDayKey is the metadata key that says when a request's status last changed, whoever changed it. `updated` moves
// with every save, so it can't say since when a request stands approved, declined or pending. A request without the key
// has not changed since it was made, or last changed before the key was kept.
const StatusDayKey = "status_changed_at"

// StatusPutBackKey is sent in the metadata by an Undo on the Requests page, and never stored: the StatusDayKey the
// request had before the step that is undone, or "" when it had none. An Undo changes the status too, but the request
// then stands as it did since that day.
const StatusPutBackKey = "status_put_back"

// ReasonSessionMismatch is the disposition_reason staff read as "Different sessions".
const ReasonSessionMismatch = "session_mismatch"

// preUpdateCache stashes the pre-mutation DB state of each row about to be
// updated, keyed by record ID. The post-success handler reads it to detect
// pair-coord changes that orphan the old partner's is_reciprocal.
//
// PocketBase's Record.Original() refreshes mid-save and is unreliable inside
// AfterUpdateSuccess, so we capture coords ourselves before the mutation
// lands and read them out after.
var preUpdateCache sync.Map // map[string]pairCoords

// RegisterHooks wires the reciprocity-recompute hooks, the staff-save hook and the
// ones that keep a request's words to bunking.manage onto the bunk_requests collection.
// The friend graphs are cleared last, once a save's partner requests are updated too.
// A failed recompute is logged via slog and never blocks the write.
func RegisterHooks(app core.App) {
	wireHooks(app)
	clearFriendGraphs(app, tellFastAPI)
	slog.Info("bunk_requests hooks registered")
}

// wireHooks attaches every bunk_requests BindFunc call to app.
func wireHooks(app core.App) {
	app.OnRecordEnrich("bunk_requests").BindFunc(sendWords)
	app.OnRecordCreateRequest("bunk_requests").BindFunc(func(e *core.RecordRequestEvent) error {
		if err := keepWrittenWords(e); err != nil {
			return err
		}
		return e.Next()
	})
	app.OnRecordUpdateRequest("bunk_requests").BindFunc(func(e *core.RecordRequestEvent) error {
		if err := keepWrittenWords(e); err != nil { // first: an Undo's note must be on the record below
			return err
		}
		if e.HasSuperuserAuth() { // Kindred's own services sign in as a superuser
			return e.Next()
		}
		releaseOnStaffSave(e.Record)
		return saveStaffEdit(e)
	})
	app.OnRecordUpdate("bunk_requests").BindFunc(func(e *core.RecordEvent) error {
		captureOldCoords(e)
		keepStatusDay(e.Record)
		err := e.Next()
		if err != nil && e.Record != nil && e.Record.Id != "" {
			// AfterUpdateSuccess won't fire, so cleanup the cache entry
			// captureOldCoords just stored — otherwise it leaks.
			preUpdateCache.Delete(e.Record.Id)
		}
		return err
	})
	app.OnRecordAfterCreateSuccess("bunk_requests").BindFunc(func(e *core.RecordEvent) error {
		runRecompute(e)
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("bunk_requests").BindFunc(func(e *core.RecordEvent) error {
		runRecompute(e)
		return e.Next()
	})
	app.OnRecordDelete("bunk_requests").BindFunc(deleteFreeingMerged)
	app.OnRecordAfterDeleteSuccess("bunk_requests").BindFunc(func(e *core.RecordEvent) error {
		runRecompute(e)
		return e.Next()
	})
}

// keepStatusDay notes the moment on a request whose status this save changes, and keeps the one that is there when a
// writer puts its own metadata in place of it. An Undo brings its own (StatusPutBackKey).
func keepStatusDay(r *core.Record) {
	if putBackStatusDay(r) {
		return
	}
	day := time.Now().UTC().Format(time.RFC3339)
	if r.GetString("status") == r.Original().GetString("status") {
		var before map[string]any
		if err := r.Original().UnmarshalJSONField("metadata", &before); err != nil {
			return
		}
		if day, _ = before[StatusDayKey].(string); day == "" {
			return
		}
	}
	metadata := map[string]any{}
	if err := r.UnmarshalJSONField("metadata", &metadata); err != nil {
		return // not an object, so there is nowhere to note it
	}
	if metadata == nil { // stored as null
		metadata = map[string]any{}
	}
	if metadata[StatusDayKey] == day {
		return
	}
	metadata[StatusDayKey] = day
	r.Set("metadata", metadata)
}

// putBackStatusDay sets the day an Undo sends, and reports whether it sent one.
func putBackStatusDay(r *core.Record) bool {
	metadata := map[string]any{}
	if err := r.UnmarshalJSONField("metadata", &metadata); err != nil {
		return false
	}
	sent, undone := metadata[StatusPutBackKey]
	if !undone {
		return false
	}
	delete(metadata, StatusPutBackKey)
	if day, _ := sent.(string); day != "" {
		metadata[StatusDayKey] = day
	} else {
		delete(metadata, StatusDayKey)
	}
	r.Set("metadata", metadata)
	return true
}

// releaseOnStaffSave makes a request declined for a session move staff's own again:
// nothing brings it back, or up for review, but them. A Reject writes only the
// status it already has, so the row alone could not say staff had decided. The
// reason goes with the note because it was the job's, not theirs; a manual decline
// has none.
//
// An Undo of that save writes the note back, onto a row that no longer has it, and
// is let through: the request is the job's again.
func releaseOnStaffSave(r *core.Record) {
	if !hasSessionMoveNote(r.Original()) {
		return
	}
	metadata := map[string]any{}
	if err := r.UnmarshalJSONField("metadata", &metadata); err == nil { // else not an object, so no note
		delete(metadata, SessionMoveKey)
		r.Set("metadata", metadata)
	}
	if r.GetString("disposition_reason") == ReasonSessionMismatch {
		r.Set("disposition_reason", "")
	}
}

func hasSessionMoveNote(r *core.Record) bool {
	metadata := map[string]any{}
	if err := r.UnmarshalJSONField("metadata", &metadata); err != nil {
		return false
	}
	_, noted := metadata[SessionMoveKey]
	return noted
}

// captureOldCoords reads the pre-mutation pair coords directly from the DB
// (since the in-memory e.Record already holds the user's mutations) and
// stashes them keyed by record ID. The corresponding AfterUpdateSuccess
// reads and clears the entry.
func captureOldCoords(e *core.RecordEvent) {
	r := e.Record
	if r == nil || r.Id == "" {
		return
	}
	old, err := e.App.FindRecordById("bunk_requests", r.Id)
	if err != nil {
		// Best-effort: a failed read here means the post-update recompute
		// won't see the OLD pair coords, so an ID-mutating update could
		// orphan a stale partner row. Log so drift is at least traceable.
		slog.Warn("captureOldCoords: pre-update read failed",
			"record_id", r.Id,
			"error", err,
		)
		return
	}
	if old == nil {
		return
	}
	preUpdateCache.Store(r.Id, pairCoords{
		Year:        old.GetInt("year"),
		SessionID:   old.GetInt("session_id"),
		Requester:   old.GetInt("requester_id"),
		Requestee:   old.GetInt("requestee_id"),
		RequestType: old.GetString("request_type"),
	})
}

// runRecompute extracts pair coords from the event record and invokes the
// helper. Errors are logged but never propagated — best-effort correctness.
//
// If a previous UpdateExecute captured pre-mutation coords for this record
// and they differ from the current coords, the OLD pair is also recomputed
// so the previous partner's is_reciprocal doesn't get orphaned.
func runRecompute(e *core.RecordEvent) {
	r := e.Record
	if r == nil {
		return
	}
	year := r.GetInt("year")
	sessionID := r.GetInt("session_id")
	requester := r.GetInt("requester_id")
	requestee := r.GetInt("requestee_id")
	requestType := r.GetString("request_type")

	// Read and clear the pre-update cache BEFORE invoking RecomputePairReciprocity.
	// RecomputePairReciprocity may save sibling rows (or even this same row again,
	// when multiple source_field siblings share these pair coords). Those saves
	// re-enter OnRecordUpdate → captureOldCoords, which would overwrite our
	// cache entry with post-mutation coords and cause us to miss the old-pair
	// recompute below.
	var oldCoords pairCoords
	hasOldCoords := false
	if r.Id != "" {
		if cached, ok := preUpdateCache.LoadAndDelete(r.Id); ok {
			if old, ok := cached.(pairCoords); ok {
				oldCoords = old
				hasOldCoords = true
			}
		}
	}

	if err := RecomputePairReciprocity(e.App, year, sessionID, requester, requestee, requestType); err != nil {
		slog.Error("RecomputePairReciprocity failed",
			"requester", requester,
			"requestee", requestee,
			"request_type", requestType,
			"error", err,
		)
	}

	if !hasOldCoords {
		return
	}

	pairUnchanged := oldCoords.Requester == requester &&
		oldCoords.Requestee == requestee &&
		oldCoords.Year == year &&
		oldCoords.SessionID == sessionID &&
		oldCoords.RequestType == requestType
	if pairUnchanged {
		return
	}
	if oldCoords.Requester == 0 || oldCoords.Requestee == 0 {
		return
	}

	if err := RecomputePairReciprocity(
		e.App, oldCoords.Year, oldCoords.SessionID, oldCoords.Requester, oldCoords.Requestee, oldCoords.RequestType,
	); err != nil {
		slog.Error("RecomputePairReciprocity failed (old pair)",
			"requester", oldCoords.Requester,
			"requestee", oldCoords.Requestee,
			"request_type", oldCoords.RequestType,
			"error", err,
		)
	}
}
