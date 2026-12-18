package lineage

import (
	"cmp"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	pbsync "github.com/camp/kindred/pocketbase/sync"
)

// The kinds of Finding. The unreviewed_* kinds and not_loaded warn; the other two are
// counted in the audit's summary line.
const (
	KindNewID       = "unreviewed_new_id"
	KindRenamed     = "unreviewed_renamed"
	KindTypeChanged = "unreviewed_type_changed"
	// KindInheritedOffset: a session with no row inherits last season's key, but last season's
	// row shifts that session to another season. The read rule ignores the shift for the
	// inheriting session (it sits at its own year), so it can collide with whatever already
	// sits at that position.
	KindInheritedOffset = "unreviewed_inherited_offset"
	KindLengthChanged   = "length_changed"
	KindRowWithoutSess  = "row_without_session"
	KindNotLoaded       = "not_loaded"
)

// lengthTolerance is the nights a long (both sides over 100 nights) session may drift
// between seasons without being a finding; shorter sessions must match exactly.
const (
	lengthTolerance = 2
	longSession     = 100
)

// scopeTypes are the session types a lineage can name; ag and family_adult are folded into
// another session and never a lineage, and every other type is out of scope.
var scopeTypes = []string{"main", "embedded", "quest", "scit", "tli", "teen", "bmitzvah", "family", "adult"}

// Finding is one thing the audit wants a person to look at.
type Finding struct {
	Kind        string
	Year        int
	SessionCMID int
	Name        string
	PrevNights  int
	Nights      int
}

type liveSession struct {
	year, cmID int
	name, typ  string
	nights     int
}

// Audit compares the live camp_sessions of seasons fromSeason and later with the lineage
// table and with each session's own previous season, and returns what no lineage row has
// reviewed. An empty table yields exactly one not_loaded finding and nothing else: with
// no file nothing can have been reviewed, and one line beats one per session.
func Audit(app core.App, fromSeason int) ([]Finding, error) {
	rows, err := loadRows(app)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return []Finding{{Kind: KindNotLoaded}}, nil
	}
	sessions, err := loadSessions(app, fromSeason-1)
	if err != nil {
		return nil, err
	}

	var out []Finding
	for _, s := range sessions {
		if s.year >= fromSeason && slices.Contains(scopeTypes, s.typ) {
			out = append(out, auditSession(s, rows, sessions)...)
		}
	}
	for key, r := range rows {
		if key.year < fromSeason {
			continue
		}
		s, ok := sessions[key]
		// A placeholder or duplicate row is a marker, not a lineage: it may name a live session of any type.
		marker := ok && (r.Role == RolePlaceholder || r.Role == RoleDuplicate)
		if !ok || (!marker && !slices.Contains(scopeTypes, s.typ)) {
			out = append(out, Finding{Kind: KindRowWithoutSess, Year: r.Year, SessionCMID: r.SessionCMID})
		}
	}
	sortFindings(out)
	return out, nil
}

func loadRows(app core.App) (map[rowKey]Row, error) {
	recs, err := app.FindAllRecords(collectionName)
	if err != nil {
		return nil, fmt.Errorf("reading %s: %w", collectionName, err)
	}
	rows := make(map[rowKey]Row, len(recs))
	for _, rec := range recs {
		r := rowFromRecord(rec)
		rows[rowKey{r.Year, r.SessionCMID}] = r
	}
	return rows, nil
}

// loadSessions reads the non-retired sessions of every season from `from` on, of every type
// (a type change is detected against last season's type, in scope or not).
func loadSessions(app core.App, from int) (map[rowKey]liveSession, error) {
	recs, err := app.FindRecordsByFilter("camp_sessions", "year >= {:from} && retired_at = ''", "", 0, 0,
		map[string]any{"from": from})
	if err != nil {
		return nil, fmt.Errorf("reading camp_sessions: %w", err)
	}
	sessions := make(map[rowKey]liveSession, len(recs))
	for _, rec := range recs {
		s := liveSession{
			year: rec.GetInt("year"), cmID: rec.GetInt("cm_id"), name: rec.GetString("name"),
			typ:    rec.GetString("session_type"),
			nights: nightsBetween(rec.GetDateTime("start_date"), rec.GetDateTime("end_date")),
		}
		sessions[rowKey{s.year, s.cmID}] = s
	}
	return sessions, nil
}

func sortFindings(out []Finding) {
	slices.SortFunc(out, func(a, b Finding) int {
		return cmp.Or(cmp.Compare(a.Year, b.Year), cmp.Compare(a.SessionCMID, b.SessionCMID),
			cmp.Compare(a.Kind, b.Kind))
	})
}

// auditSession returns the findings for one in-scope live session.
func auditSession(s liveSession, rowAt map[rowKey]Row, byKey map[rowKey]liveSession) []Finding {
	prev, kept := byKey[rowKey{s.year - 1, s.cmID}]
	row, hasRow := rowAt[rowKey{s.year, s.cmID}]
	base := Finding{Year: s.year, SessionCMID: s.cmID, Name: s.name, Nights: s.nights}
	var out []Finding
	add := func(kind string) {
		f := base
		f.Kind = kind
		if kept {
			f.PrevNights = prev.nights
		}
		out = append(out, f)
	}
	switch {
	case hasRow:
		if row.ReviewedName != "" && row.ReviewedName != s.name {
			add(KindRenamed)
		}
	case !kept:
		add(KindNewID)
	case prev.typ != s.typ:
		// A kept id whose previous-season type is out of scope (say it was a folded or
		// unlisted type) still reports as type-changed, not new: byKey holds every non-retired
		// session of the previous season whatever its type, and "this id existed last
		// season as something else" is the more useful thing to review than "new".
		add(KindTypeChanged)
	case prev.name != s.name:
		add(KindRenamed)
	}
	if !hasRow && kept && prev.typ == s.typ && hasOffsetRow(rowAt, s.year-1, s.cmID) {
		add(KindInheritedOffset)
	}
	// Length is compared only across an unchanged type: a type change is already a
	// finding, and comparing a different program's nights would only add noise to it.
	if kept && prev.typ == s.typ && lengthChanged(prev.nights, s.nights) {
		add(KindLengthChanged)
	}
	return out
}

// hasOffsetRow reports whether the table has a row at (year, cmID) with a lineage_season set.
func hasOffsetRow(rowAt map[rowKey]Row, year, cmID int) bool {
	r, ok := rowAt[rowKey{year, cmID}]
	return ok && r.LineageSeason != nil && *r.LineageSeason != 0
}

func lengthChanged(prev, now int) bool {
	if prev > longSession && now > longSession {
		d := prev - now
		return d > lengthTolerance || d < -lengthTolerance
	}
	return prev != now
}

// nightsBetween is the difference of the two dates' calendar days.
func nightsBetween(start, end types.DateTime) int {
	s, e := start.Time().UTC(), end.Time().UTC()
	sd := time.Date(s.Year(), s.Month(), s.Day(), 0, 0, 0, 0, time.UTC)
	ed := time.Date(e.Year(), e.Month(), e.Day(), 0, 0, 0, 0, time.UTC)
	return int(ed.Sub(sd).Hours() / 24)
}

// auditFromSeason is the first season the live audit covers: the one before the primary
// season. LogAudit and the admin endpoint share it so they always report the same thing.
func auditFromSeason() (int, error) {
	season, err := pbsync.PrimarySeason(time.Now())
	if err != nil {
		return 0, fmt.Errorf("primary season: %w", err)
	}
	return season - 1, nil
}

// LogAudit runs Audit for the previous and current season and logs what it finds: a WARN
// per unreviewed finding (a session can carry two: a rename and an inherited season shift; or
// the single not_loaded), and one INFO line of finding counts. It never
// returns an error, because an audit must never stop a sync or a boot.
func LogAudit(app core.App) {
	from, err := auditFromSeason()
	if err != nil {
		slog.Error("session lineage audit skipped: no primary season", "err", err)
		return
	}
	findings, err := Audit(app, from)
	if err != nil {
		slog.Error("session lineage audit failed", "err", err)
		return
	}
	var length, noSession, unreviewed int
	for _, f := range findings {
		switch f.Kind {
		case KindLengthChanged:
			length++
		case KindRowWithoutSess:
			noSession++
		case KindNotLoaded:
			slog.Warn("session lineages not loaded; renamed sessions read as new", "kind", f.Kind)
		default:
			unreviewed++
			slog.Warn("session no lineage row has reviewed",
				"year", f.Year, "cm_id", f.SessionCMID, "name", f.Name, "kind", f.Kind)
		}
	}
	slog.Info("session lineage audit", "length_changed", length, "rows_without_session", noSession,
		"unreviewed", unreviewed)
}
