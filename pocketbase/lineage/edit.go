package lineage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/audit"
	"github.com/camp/kindred/pocketbase/fastapi"
	pbsync "github.com/camp/kindred/pocketbase/sync"
)

// RowsPath is the edit endpoint: it saves the row changes a lineage edit was planned as.
const RowsPath = "/api/custom/lineage/rows"

const (
	opUpsert = "upsert"
	opDelete = "delete"

	maxOps     = 200
	maxEditLen = 40
	// maxBodyBytes holds maxOps rows with every text at its limit and every character escaped
	// (about 1.8 MB).
	maxBodyBytes = 2 << 20
	// maxDetailBytes leaves room under admin_audit_log.detail's 8192.
	maxDetailBytes = 8000
	detailRows     = "rows"

	cacheClearTimeout = 5 * time.Second
)

// invalidateCachesFn is a seam: tests swap it, production never does.
var invalidateCachesFn = fastapi.InvalidateCaches

// ErrStale means the table is not the one the edit was planned on.
var ErrStale = errors.New("the rows changed since they were read")

// BadRowError lists everything wrong with an edit's rows. Unlike the file loader's messages,
// which reach a public log, these go only to the person editing and may name a session id.
type BadRowError struct{ Problems []string }

func (e *BadRowError) Error() string { return strings.Join(e.Problems, "; ") }

// WireRow is a Row as JSON. Row itself has no tags, because the file parser reads its keys by hand.
type WireRow struct {
	Year          int    `json:"year"`
	SessionCMID   int    `json:"session_cm_id"`
	LineageKey    string `json:"lineage_key"`
	Role          string `json:"role"`
	LineageSeason *int   `json:"lineage_season"` // null or 0 = unset
	Note          string `json:"note"`
	ReviewedName  string `json:"reviewed_name"`
}

func (w *WireRow) row() Row {
	r := Row{
		Year: w.Year, SessionCMID: w.SessionCMID, LineageKey: w.LineageKey, Role: w.Role,
		LineageSeason: w.LineageSeason, Note: w.Note, ReviewedName: w.ReviewedName,
	}
	if r.LineageSeason != nil && *r.LineageSeason == 0 {
		r.LineageSeason = nil
	}
	return r
}

func wireRow(r *Row) WireRow {
	return WireRow{
		Year: r.Year, SessionCMID: r.SessionCMID, LineageKey: r.LineageKey, Role: r.Role,
		LineageSeason: r.LineageSeason, Note: r.Note, ReviewedName: r.ReviewedName,
	}
}

// RowOp is one planned change. Expect is the `updated` of the stored row it was planned on;
// nil means there must be no row yet.
type RowOp struct {
	Op string `json:"op"`
	WireRow
	Expect *string `json:"expect"`
}

func (o *RowOp) key() rowKey { return rowKey{o.Year, o.SessionCMID} }

// RowImage is a stored row with its version.
type RowImage struct {
	WireRow
	Updated string `json:"updated"`
}

// RowChange is one row before and after an edit; nil means no row.
type RowChange struct {
	Year        int       `json:"year"`
	SessionCMID int       `json:"session_cm_id"`
	Before      *RowImage `json:"before"`
	After       *RowImage `json:"after"`
}

func imageOf(rec *core.Record) *RowImage {
	r := rowFromRecord(rec)
	return &RowImage{WireRow: wireRow(&r), Updated: rec.GetString("updated")}
}

func storedRecords(app core.App) ([]*core.Record, error) {
	recs, err := app.FindAllRecords(collectionName)
	if err != nil {
		return nil, fmt.Errorf("reading %s: %w", collectionName, err)
	}
	return recs, nil
}

// tableRevision is "<row count>:<newest updated>". The planner (bunking/session_lineage_edits.py)
// builds the same string from the rows it read, so the two must not drift.
func tableRevision(recs []*core.Record) string {
	newest := ""
	for _, rec := range recs {
		newest = max(newest, rec.GetString("updated"))
	}
	return fmt.Sprintf("%d:%s", len(recs), newest)
}

// ApplyRows writes ops and returns each row before and after, in ops' order. txApp must be a
// transaction: a failure part way through returns an error and relies on the caller to roll
// back. A revision of "" is not checked. It returns ErrStale when the table or a row is not
// the one the edit was planned on, and a *BadRowError when the edit itself is wrong.
func ApplyRows(txApp core.App, ops []RowOp, revision string) ([]RowChange, error) {
	if problems := shapeProblems(ops); len(problems) > 0 {
		return nil, &BadRowError{Problems: problems}
	}
	recs, err := storedRecords(txApp)
	if err != nil {
		return nil, err
	}
	if revision != "" && revision != tableRevision(recs) {
		return nil, ErrStale
	}
	byKey := make(map[rowKey]*core.Record, len(recs))
	for _, rec := range recs {
		byKey[rowKey{rec.GetInt("year"), rec.GetInt("session_cm_id")}] = rec
	}
	for i := range ops {
		if !expectHolds(&ops[i], byKey[ops[i].key()]) {
			return nil, ErrStale
		}
	}
	problems, err := rowProblems(txApp, ops)
	if err != nil {
		return nil, err
	}
	if len(problems) > 0 {
		return nil, &BadRowError{Problems: problems}
	}
	return writeOps(txApp, ops, byKey)
}

// shapeProblems checks what must hold before an op can be matched to a stored row.
func shapeProblems(ops []RowOp) []string {
	if len(ops) == 0 || len(ops) > maxOps {
		return []string{fmt.Sprintf("rows: must hold 1 to %d rows", maxOps)}
	}
	var problems []string
	first := make(map[rowKey]int, len(ops))
	for i := range ops {
		op := &ops[i]
		if op.Op != opUpsert && op.Op != opDelete {
			problems = append(problems, fmt.Sprintf("rows[%d].op: must be %s or %s", i, opUpsert, opDelete))
		}
		if op.Op == opDelete && op.Expect == nil {
			problems = append(problems, fmt.Sprintf("rows[%d].expect: a delete must name the stored version", i))
		}
		if j, dup := first[op.key()]; dup {
			problems = append(problems,
				fmt.Sprintf("rows[%d]: duplicates rows[%d] (same year and session_cm_id)", i, j))
		} else {
			first[op.key()] = i
		}
	}
	return problems
}

func expectHolds(op *RowOp, rec *core.Record) bool {
	if rec == nil || op.Expect == nil {
		return rec == nil && op.Expect == nil
	}
	return rec.GetString("updated") == *op.Expect
}

// rowProblems checks each upsert against the row rules and the live sessions. A delete is held
// to neither: a retired session's row may always go.
func rowProblems(txApp core.App, ops []RowOp) ([]string, error) {
	var problems []string
	oldest := maxYear
	for i := range ops {
		if ops[i].Op != opUpsert {
			continue
		}
		r := ops[i].row()
		for _, err := range validateRow(i, &r) {
			problems = append(problems, err.Error())
		}
		oldest = min(oldest, r.Year)
	}
	if len(problems) > 0 {
		return problems, nil
	}
	sessions, err := loadSessions(txApp, oldest)
	if err != nil {
		return nil, err
	}
	for i := range ops {
		op := &ops[i]
		if op.Op != opUpsert {
			continue
		}
		s, live := sessions[op.key()]
		// A placeholder or duplicate marks a session of any type; a lineage needs one in scope.
		marker := op.Role == RolePlaceholder || op.Role == RoleDuplicate
		if !live || (!marker && !slices.Contains(scopeTypes, s.typ)) {
			problems = append(problems,
				fmt.Sprintf("session %d in %d is not a live session", op.SessionCMID, op.Year))
		}
	}
	return problems, nil
}

// writeOps does the deletes and then the upserts.
func writeOps(txApp core.App, ops []RowOp, byKey map[rowKey]*core.Record) ([]RowChange, error) {
	col, err := txApp.FindCollectionByNameOrId(collectionName)
	if err != nil {
		return nil, fmt.Errorf("finding %s collection: %w", collectionName, err)
	}
	changes := make([]RowChange, len(ops))
	for i := range ops {
		changes[i] = RowChange{Year: ops[i].Year, SessionCMID: ops[i].SessionCMID}
		if rec := byKey[ops[i].key()]; rec != nil {
			changes[i].Before = imageOf(rec)
		}
	}
	for i := range ops {
		if ops[i].Op != opDelete {
			continue
		}
		if err := txApp.Delete(byKey[ops[i].key()]); err != nil {
			return nil, fmt.Errorf("deleting row %d: %w", i, err)
		}
	}
	for i := range ops {
		if ops[i].Op != opUpsert {
			continue
		}
		rec := byKey[ops[i].key()]
		if rec == nil {
			rec = core.NewRecord(col)
		}
		r := ops[i].row()
		setRow(rec, &r)
		if err := txApp.Save(rec); err != nil {
			return nil, fmt.Errorf("saving row %d: %w", i, err)
		}
		changes[i].After = imageOf(rec)
	}
	return changes, nil
}

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

// RegisterEditRoute mounts the edit endpoint. It may be served only while the boot loader leaves
// a table with rows alone: one that made the table equal to the private file would erase every
// edit at the next restart. tests/unit/scripts/test_lineage_switch_order.py holds that.
func RegisterEditRoute(e *core.ServeEvent) {
	e.Router.POST(RowsPath, pbsync.RequirePermission("registration.manage", handleEdit))
}

type editSubject struct {
	Year int `json:"year"`
	CMID int `json:"cm_id"`
}

type editRequest struct {
	Edit     string      `json:"edit"` // what the person did, for the audit log
	Undo     bool        `json:"undo"`
	Subject  editSubject `json:"subject"`  // the session they did it to
	Revision string      `json:"revision"` // the table's version it was planned on; for an undo, the save's reply
	Rows     []RowOp     `json:"rows"`
}

func (r *editRequest) problems() []string {
	var problems []string
	if n := utf8.RuneCountInString(r.Edit); n < 1 || n > maxEditLen {
		problems = append(problems, fmt.Sprintf("edit: must be 1 to %d characters", maxEditLen))
	}
	if !validYear(r.Subject.Year) || r.Subject.CMID < 1 {
		problems = append(problems, "subject: must name a session's year and cm_id")
	}
	if r.Revision == "" {
		problems = append(problems, "revision: is required")
	}
	return problems
}

type editResponse struct {
	Changes      []RowChange `json:"changes"`
	Revision     string      `json:"revision"` // the table's version after this edit: what its undo sends back
	CacheCleared bool        `json:"cache_cleared"`
}

// staleWords is what the person reads when a link changed since their plan or save. An undo
// checks the whole table's version too: its own row can be untouched while someone else has
// filled the place it would put back, and two sessions in one place change what staff count.
func staleWords(undo bool) string {
	if undo {
		return "Someone else just changed a link, so this wasn't undone. " +
			"Check the session and change it back by hand if you still want to."
	}
	return "Someone else just changed this session."
}

type errorResponse struct {
	Error string `json:"error"`
}

func handleEdit(re *core.RequestEvent) error {
	re.Request.Body = http.MaxBytesReader(re.Response, re.Request.Body, maxBodyBytes)
	var req editRequest
	if err := re.BindBody(&req); err != nil {
		return editError(re, http.StatusBadRequest, "the edit could not be read")
	}
	if problems := req.problems(); len(problems) > 0 {
		return editError(re, http.StatusBadRequest, strings.Join(problems, "; "))
	}

	var changes []RowChange
	var revision string
	err := re.App.RunInTransaction(func(txApp core.App) error {
		var err error
		if changes, err = ApplyRows(txApp, req.Rows, req.Revision); err != nil {
			return err
		}
		recs, err := storedRecords(txApp)
		if err != nil {
			return err
		}
		revision = tableRevision(recs)
		detail, err := auditDetail(&req, changes)
		if err != nil {
			return err
		}
		return audit.WriteAction(txApp, re, audit.ActionSessionLineage, detail)
	})
	var bad *BadRowError
	switch {
	case errors.Is(err, ErrStale):
		return editError(re, http.StatusConflict, staleWords(req.Undo))
	case errors.As(err, &bad):
		return editError(re, http.StatusBadRequest, bad.Error())
	case err != nil:
		slog.Error("session lineage edit not saved", "err", err)
		return editError(re, http.StatusInternalServerError, "the edit could not be saved")
	}
	return re.JSON(http.StatusOK, editResponse{
		Changes: changes, Revision: revision, CacheCleared: clearCache(re),
	})
}

func editError(re *core.RequestEvent, status int, words string) error {
	return re.JSON(status, errorResponse{Error: words})
}

// clearCache runs after the commit, so FastAPI rebuilds from the new rows. It outlives the
// request: a browser that has gone away does not make the caches right. A failure is reported,
// not returned, because the edit is already saved.
func clearCache(re *core.RequestEvent) bool {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(re.Request.Context()), cacheClearTimeout)
	defer cancel()
	if err := invalidateCachesFn(ctx, fastapi.BaseURL(), collectionName); err != nil {
		slog.Warn("session lineage edit saved, but the metrics cache was not cleared", "err", err)
		return false
	}
	return true
}

type auditImage struct {
	LineageKey    string `json:"lineage_key"`
	Role          string `json:"role"`
	LineageSeason *int   `json:"lineage_season"`
}

type auditChange struct {
	Year        int         `json:"year"`
	SessionCMID int         `json:"session_cm_id"`
	Before      *auditImage `json:"before"`
	After       *auditImage `json:"after"`
}

func auditImageOf(img *RowImage) *auditImage {
	if img == nil {
		return nil
	}
	return &auditImage{LineageKey: img.LineageKey, Role: img.Role, LineageSeason: img.LineageSeason}
}

// auditDetail is the audit row's detail: who changed what link, without the notes. A long edit
// lists the rows that fit the column and counts the rest, since an over-long detail would
// refuse the whole edit.
func auditDetail(req *editRequest, changes []RowChange) (map[string]any, error) {
	rows := []auditChange{}
	detail := func() map[string]any {
		return map[string]any{
			"edit": req.Edit, "undo": req.Undo, "subject": req.Subject,
			detailRows: rows, "rows_omitted": len(changes) - len(rows),
		}
	}
	raw, err := json.Marshal(detail())
	if err != nil {
		return nil, fmt.Errorf("sizing the audit detail: %w", err)
	}
	size := len(raw)
	for _, c := range changes {
		row := auditChange{
			Year: c.Year, SessionCMID: c.SessionCMID,
			Before: auditImageOf(c.Before), After: auditImageOf(c.After),
		}
		raw, err := json.Marshal(row)
		if err != nil {
			return nil, fmt.Errorf("sizing the audit detail: %w", err)
		}
		if size += len(raw) + 1; size > maxDetailBytes { // +1 for the comma
			break
		}
		rows = append(rows, row)
	}
	return detail(), nil
}
