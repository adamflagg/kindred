package sync

import (
	"database/sql"
	"errors"
	"fmt"
	"log/slog"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/audit"
)

// A session CampMinder stops returning is retired when something still references it, and deleted
// when nothing does (owner ruling OD-08 = (a), 2026-12-08). Nothing referencing it marks a
// season-setup draft: the only session deletes in prod's three months of sync history before the
// ruling were 2027 sessions set up and dropped in CampMinder before anyone enrolled.
//
// A reference takes one of two shapes:
//
//   - a relation field pointing at camp_sessions (attendees.session, bunk_assignments.session,
//     bunk_plans.session, saved_scenarios.session, the lodging tables...). These are found in the
//     schema at run time, so a new table that relates to a session is covered without a list.
//   - a number field holding the session's CampMinder id, beside a year field: CampMinder reuses
//     session ids across years, so only a row of the session's own season counts. These are
//     listed below, and TestSessionReferenceListCoversTheBootedSchema fails a new such field that
//     is listed on neither side.

// sessionCMIDReference is a field holding a session's CampMinder id, in a collection with a year.
type sessionCMIDReference struct {
	collection string
	field      string
}

// sessionCMIDReferences are the CampMinder-id references that keep a dropped session (retire, not
// delete): staff work, money, enrollment history and lodging. Several lodging tables carry a
// session relation as well; the id is listed anyway, so the check does not lean on the relation
// being filled.
var sessionCMIDReferences = []sessionCMIDReference{
	{"aid_attribution_overrides", "attributed_session_cm_id"},
	{"aid_form_responses", "registered_session_cm_id"},
	{"aid_form_responses", "weekend_session_cm_id"},
	{"aid_grants", "session_cm_id"},
	{"aid_intake_gap_reviews", "session_cm_id"},
	{"aid_postings", "attributed_session_cm_id"},
	{"aid_request_additions", "session_cm_id"},
	{"aid_requests", "session_cm_id"},
	{"aid_session_capacity", "session_cm_id"},
	{"bunk_requests", "session_id"},
	{"camper_transportation", "session_id"},
	{"enrollment_snapshots", "session_cm_id"}, // only a row that counted someone: sessionCMIDReferenceRows
	{"financial_transactions", "session_cm_id"},
	{"jotform_forms", "session_cm_id"},
	{"jotform_submissions", "session_cm_id"},
	{"left_pairs", "session_cm_id"},
	{"lodging_assignment_history", "session_cm_id"},
	{"lodging_assignments", "session_cm_id"},
	{"lodging_assignments_draft", "session_cm_id"},
	{"lodging_availability", "session_cm_id"},
	{"lodging_friend_groups", "session_cm_id"},
	{"lodging_ingest_issues", "confirmed_session_cm_id"},
	{"lodging_session_status", "session_cm_id"},
	{"lodging_slot_merges", "session_cm_id"},
	{"lodging_write_in_pushes", "session_cm_id"},
	{"lodging_write_ins", "session_cm_id"},
	{"lodging_write_ins_draft", "session_cm_id"},
	{"solver_runs", "session_id"},
	{"subject_notes", "session_cm_id"},
}

// sessionCMIDReferencesIgnored hold a session's CampMinder id but do not keep a dropped session:
// they are diagnostics and export bookkeeping, not anything staff did or anyone attended. The one
// staff-made exception is a lineage link, which says nothing without its session.
var sessionCMIDReferencesIgnored = []sessionCMIDReference{
	{"debug_pipeline_summary", "session_cm_id"},           // request-pipeline debug trace
	{"debug_pipeline_traces", "session_cm_id"},            // request-pipeline debug trace
	{"lodging_ingest_issues", "candidate_session_cm_ids"}, // sessions an ingest row might mean
	{"session_lineages", "session_cm_id"},                 // staff's link; the audit counts one left without a session
	{"sheets_workbooks", "session_cm_id"},                 // which Google workbook an export wrote to
}

// sessionCMIDReferenceRows narrows which rows of a listed reference count, by "collection.field".
// The nightly enrollment snapshot writes a row for every session of the season, enrolled or not,
// so only a snapshot that counted someone is enrollment history; a zero-count row is the sync's
// own bookkeeping, and counting it would retire every draft that lived through one nightly run.
var sessionCMIDReferenceRows = map[string]string{
	"enrollment_snapshots.session_cm_id": "([[enrolled_count]] > 0 OR [[waitlisted_count]] > 0 " +
		"OR [[cancelled_count]] > 0)",
}

// sessionRelationReferencesIgnored are relation fields to camp_sessions ("collection.field") the
// relation scan skips. enrollment_snapshots.session is checked through its CampMinder id above,
// where only a snapshot that counted someone keeps the session; debug_parse_results is a
// request-pipeline debug trace, ignored for the same reason as debug_pipeline_*.
var sessionRelationReferencesIgnored = map[string]bool{
	"debug_parse_results.session":  true,
	"enrollment_snapshots.session": true,
}

// sessionFate is what a live season's sweep does with a session CampMinder stopped returning. One staff
// marked cancelled is kept as it is: CampMinder dropping it is what a cancelled session looks like, and
// the mark is what staff can take off again.
func sessionFate(app core.App, session *core.Record) orphanFate {
	if SessionIsCancelled(session) {
		slog.Info("Dropped session is marked cancelled: kept",
			"session_cm_id", session.GetInt("cm_id"), "year", session.GetInt("year"))
		return orphanKeep
	}
	if sessionReferenced(app, session) {
		return orphanRetire
	}
	return orphanDelete
}

// sessionReferenced decides between retire and delete: true when anything still references the
// session. A failed check retires rather than deletes -- a retire loses nothing, a delete cannot be
// taken back.
func sessionReferenced(app core.App, session *core.Record) bool {
	where, err := findSessionReference(app, session)
	cmID := session.GetInt("cm_id")
	if err != nil {
		slog.Warn("Could not tell whether a dropped session is still referenced; retiring it rather than deleting",
			"session_cm_id", cmID, "year", session.GetInt("year"), "error", err)
		return true
	}
	if where != "" {
		slog.Info("Dropped session is still referenced: retire, not delete (a dry run writes nothing)",
			"session_cm_id", cmID, "year", session.GetInt("year"), "referenced_by", where)
		return true
	}
	return false
}

// findSessionReference returns "collection.field" of the first reference to session it finds, or ""
// when nothing references it.
func findSessionReference(app core.App, session *core.Record) (string, error) {
	// The mark and the price first: they read the record already in hand, so such an orphan skips every query below.
	if SessionIsCancelled(session) {
		return "camp_sessions.cancelled_at", nil
	}
	if sessionIsPriced(session) {
		return "camp_sessions.price", nil
	}
	typed, err := nameTypedByStaff(app, session)
	if err != nil {
		return "", err
	}
	if typed != "" {
		return "camp_sessions." + typed, nil
	}
	collections, err := app.FindAllCollections()
	if err != nil {
		return "", fmt.Errorf("listing collections: %w", err)
	}
	sessionsID := session.Collection().Id
	for _, c := range collections {
		for _, f := range c.Fields {
			rel, ok := f.(*core.RelationField)
			if !ok || rel.CollectionId != sessionsID || sessionRelationReferencesIgnored[c.Name+"."+rel.Name] {
				continue
			}
			query := "SELECT 1 AS one FROM {{" + c.Name + "}} WHERE [[" + rel.Name + "]] = {:id} LIMIT 1"
			if rel.IsMultiple() {
				query = "SELECT 1 AS one FROM {{" + c.Name + "}}, json_each({{" + c.Name + "}}.[[" + rel.Name + "]]) AS j " +
					"WHERE j.value = {:id} LIMIT 1"
			}
			found, qErr := anyRow(app, query, dbx.Params{"id": session.Id})
			if qErr != nil {
				return "", fmt.Errorf("reading %s.%s: %w", c.Name, rel.Name, qErr)
			}
			if found {
				return c.Name + "." + rel.Name, nil
			}
		}
	}

	params := dbx.Params{"cm": session.GetInt("cm_id"), "year": session.GetInt("year")}
	for _, r := range sessionCMIDReferences {
		if _, err := app.FindCollectionByNameOrId(r.collection); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				continue // a database without the table has no rows in it
			}
			return "", fmt.Errorf("finding %s: %w", r.collection, err)
		}
		where := ""
		if rows := sessionCMIDReferenceRows[r.collection+"."+r.field]; rows != "" {
			where = " AND " + rows
		}
		query := "SELECT 1 AS one FROM {{" + r.collection + "}} WHERE [[" + r.field + "]] = {:cm} " +
			"AND [[year]] = {:year}" + where + " LIMIT 1"
		found, qErr := anyRow(app, query, params)
		if qErr != nil {
			return "", fmt.Errorf("reading %s.%s: %w", r.collection, r.field, qErr)
		}
		if found {
			return r.collection + "." + r.field, nil
		}
	}
	return "", nil
}

// sessionPriceFields are the Kindred-owned price columns on camp_sessions (#3048); the sync never
// writes them.
var sessionPriceFields = []string{"price", "family_rate_standard", "family_rate_infant"}

// sessionIsPriced reports whether staff entered any price on the session. A priced session is
// work nobody should lose, so it is a reference like an enrollment is. PocketBase stores a blank
// number as 0 (the column is NOT NULL DEFAULT 0), so blank and 0 cannot be told apart: any
// non-zero price field counts. A lone family rate counts too, though the API writes both or neither.
func sessionIsPriced(session *core.Record) bool {
	for _, f := range sessionPriceFields {
		if session.GetFloat(f) != 0 {
			return true
		}
	}
	return false
}

// nameTypedByStaff returns which of the session's two names, short_name or tiny_name, a person typed,
// or "" for neither. A typed one is work nobody should lose, like a fee.
// The session alone does not tell. A new season's session takes last season's names by itself (carry in
// api/services/session_names_service.py), and the past seasons were filled by a script; counting those
// would keep every dropped draft. Those writes are nobody's, while a person's save leaves an Audit Log
// entry holding the names it changed (seasonfacts/names.go). The log is append-only, so a stored name that
// one of the session's entries wrote is a typed one.
func nameTypedByStaff(app core.App, session *core.Record) (string, error) {
	nameFields := []string{"short_name", "tiny_name"}
	if session.GetString(nameFields[0]) == "" && session.GetString(nameFields[1]) == "" {
		return "", nil
	}
	if _, err := app.FindCachedCollectionByNameOrId(audit.CollectionName); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", nil // a database without the log has no entry in it
		}
		return "", fmt.Errorf("finding %s: %w", audit.CollectionName, err)
	}
	entries, err := app.FindAllRecords(audit.CollectionName,
		dbx.HashExp{"collection": "camp_sessions", "record_id": session.Id})
	if err != nil {
		return "", fmt.Errorf("reading the session's audit log: %w", err)
	}
	for _, entry := range entries {
		var after map[string]any
		if err := entry.UnmarshalJSONField("after", &after); err != nil {
			return "", fmt.Errorf("reading audit log entry %s: %w", entry.Id, err)
		}
		for _, f := range nameFields {
			if name := session.GetString(f); name != "" && after[f] == name {
				return f, nil
			}
		}
	}
	return "", nil
}

func anyRow(app core.App, query string, params dbx.Params) (bool, error) {
	var rows []struct {
		One int `db:"one"`
	}
	if err := app.DB().NewQuery(query).Bind(params).All(&rows); err != nil {
		return false, fmt.Errorf("query: %w", err)
	}
	return len(rows) > 0, nil
}
