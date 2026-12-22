package lineage

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/camp/kindred/pocketbase/audit"
	"github.com/camp/kindred/pocketbase/audit/audittest"
)

// ---------------------------------------------------------------------------
// ApplyRows
// ---------------------------------------------------------------------------

// stored reads one row as an image; the zero image means "no row".
func stored(t testing.TB, app core.App, year, cmID int) RowImage {
	t.Helper()
	recs, err := app.FindRecordsByFilter(collectionName, "year = {:y} && session_cm_id = {:c}", "", 0, 0,
		map[string]any{"y": year, "c": cmID})
	if err != nil {
		t.Fatal(err)
	}
	if len(recs) == 0 {
		return RowImage{}
	}
	r := rowFromRecord(recs[0])
	return RowImage{WireRow: wireRow(&r), Updated: recs[0].GetString("updated")}
}

// storedVersion is the raw text SQLite holds, which is what every other reader compares.
func storedVersion(t testing.TB, app core.App, year, cmID int) string {
	t.Helper()
	var v string
	if err := app.DB().NewQuery("SELECT updated FROM session_lineages WHERE year = {:y} AND session_cm_id = {:c}").
		Bind(map[string]any{"y": year, "c": cmID}).Row(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

// snapshot is the whole table, versions included, for "nothing changed" checks.
func snapshot(t testing.TB, app core.App) map[rowKey]string {
	t.Helper()
	recs, err := app.FindAllRecords(collectionName)
	if err != nil {
		t.Fatal(err)
	}
	out := map[rowKey]string{}
	for _, rec := range recs {
		r := rowFromRecord(rec)
		raw, err := json.Marshal(RowImage{WireRow: wireRow(&r), Updated: rec.GetString("updated")})
		if err != nil {
			t.Fatal(err)
		}
		out[rowKey{r.Year, r.SessionCMID}] = rec.Id + string(raw)
	}
	return out
}

func strPtr(s string) *string { return &s }

func memberRow(year, cmID int, key string) WireRow {
	return WireRow{Year: year, SessionCMID: cmID, LineageKey: key, Role: RoleMember}
}

func upsert(row WireRow, expect *string) RowOp { //nolint:gocritic // a test literal, copied once
	return RowOp{Op: opUpsert, WireRow: row, Expect: expect}
}

func remove(year, cmID int, expect string) RowOp {
	return RowOp{Op: opDelete, WireRow: WireRow{Year: year, SessionCMID: cmID}, Expect: &expect}
}

func seedMember(t testing.TB, app core.App, year, cmID int, key string) {
	t.Helper()
	seedRow(t, app, &Row{Year: year, SessionCMID: cmID, LineageKey: key, Role: RoleMember})
}

// apply runs ApplyRows in a transaction of its own, as the route does.
func apply(app core.App, revision string, ops ...RowOp) ([]RowChange, error) {
	var changes []RowChange
	err := app.RunInTransaction(func(txApp core.App) error {
		var err error
		changes, err = ApplyRows(txApp, ops, revision)
		return err
	})
	return changes, err //nolint:wrapcheck // the tests read the error's identity
}

func revisionNow(t testing.TB, app core.App) string {
	t.Helper()
	rows, err := storedRecords(app)
	if err != nil {
		t.Fatal(err)
	}
	return tableRevision(rows)
}

// wantRefused applies ops, wants an error check accepts, and wants the table untouched.
func wantRefused(t *testing.T, app core.App, revision string, check func(error) string, ops ...RowOp) {
	t.Helper()
	before := snapshot(t, app)
	changes, err := apply(app, revision, ops...)
	if err == nil {
		t.Fatalf("applied %+v, want a refusal", changes)
	}
	if problem := check(err); problem != "" {
		t.Errorf("error = %v: %s", err, problem)
	}
	if after := snapshot(t, app); !maps.Equal(before, after) {
		t.Errorf("the table changed:\nbefore %v\nafter  %v", before, after)
	}
}

func isStale(err error) string {
	if !errors.Is(err, ErrStale) {
		return "want ErrStale"
	}
	return ""
}

// isBadRow wants a BadRowError whose words contain every given piece.
func isBadRow(pieces ...string) func(error) string {
	return func(err error) string {
		var bad *BadRowError
		if !errors.As(err, &bad) || len(bad.Problems) == 0 {
			return "want a BadRowError with a problem"
		}
		for _, p := range pieces {
			if !strings.Contains(err.Error(), p) {
				return "want it to say " + strconv.Quote(p)
			}
		}
		return ""
	}
}

func editSessions(t testing.TB, app core.App) {
	t.Helper()
	addCampSessions(t, app,
		sess{year: 2026, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100001, name: "Session A", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100002, name: "Session B", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100003, name: "Session C", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100005, name: "Session E", typ: "main", nights: 12},
		sess{year: 2027, cmID: 9100006, name: "Quest North", typ: "other", nights: 12},
		sess{year: 2027, cmID: 9100007, name: "Session G", typ: "main", nights: 12, retired: true},
	)
}

func TestApplyRowsWritesAndReturnsBothImages(t *testing.T) {
	app := newLineageApp(t)
	editSessions(t, app)
	seedMember(t, app, 2027, 9100002, "SUM:old")
	seedMember(t, app, 2027, 9100003, "SUM:gone")
	oldB, oldC := stored(t, app, 2027, 9100002), stored(t, app, 2027, 9100003)

	season := 2026
	created := memberRow(2027, 9100001, "ID:9100001")
	created.LineageSeason = &season
	updated := WireRow{
		Year: 2027, SessionCMID: 9100002, LineageKey: "SUM:new", Role: RolePart,
		Note: "kept", ReviewedName: "Session B",
	}
	changes, err := apply(app, revisionNow(t, app),
		upsert(created, nil), upsert(updated, &oldB.Updated), remove(2027, 9100003, oldC.Updated))
	if err != nil {
		t.Fatal(err)
	}
	if len(changes) != 3 {
		t.Fatalf("changes = %+v, want 3", changes)
	}
	if c := changes[0]; c.Before != nil || c.After == nil || c.SessionCMID != 9100001 || c.Year != 2027 {
		t.Errorf("create = %+v", c)
	}
	if c := changes[1]; c.Before == nil || c.After == nil || c.Before.LineageKey != "SUM:old" ||
		c.Before.Updated != oldB.Updated {
		t.Errorf("update = %+v", c)
	}
	if c := changes[2]; c.Before == nil || c.After != nil || c.Before.LineageKey != "SUM:gone" {
		t.Errorf("delete = %+v", c)
	}
	for i, want := range []WireRow{created, updated} {
		after := changes[i].After
		if after == nil {
			t.Fatalf("change %d has no after image", i)
		}
		now := stored(t, app, 2027, want.SessionCMID)
		got, wanted := after.row(), want.row()
		if !sameRow(&got, &wanted) || after.Updated != now.Updated || after.Updated == "" {
			t.Errorf("after = %+v, stored = %+v, want %+v", after, now, want)
		}
		if raw := storedVersion(t, app, 2027, want.SessionCMID); after.Updated != raw {
			t.Errorf("after.Updated = %q, SQLite holds %q", after.Updated, raw)
		}
	}
	if len(tableRows(t, app)) != 2 {
		t.Errorf("table = %v, want 2 rows", tableRows(t, app))
	}
}

func TestApplyRowsRefusesAStaleRow(t *testing.T) {
	for name, op := range map[string]RowOp{
		"the row is newer":          upsert(memberRow(2027, 9100002, "SUM:new"), strPtr("2020-01-01 00:00:00.000Z")),
		"the row should be absent":  upsert(memberRow(2027, 9100002, "SUM:new"), nil),
		"the row is gone":           upsert(memberRow(2027, 9100003, "SUM:new"), strPtr("2020-01-01 00:00:00.000Z")),
		"the row to delete is new":  remove(2027, 9100002, "2020-01-01 00:00:00.000Z"),
		"the row to delete is gone": remove(2027, 9100003, "2020-01-01 00:00:00.000Z"),
	} {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			editSessions(t, app)
			seedMember(t, app, 2027, 9100002, "SUM:old")
			wantRefused(t, app, "", isStale, op)
		})
	}
}

// Both plans are made at one revision and link a session to one prior. The second one's own
// row is still absent, so only the revision can see that the first has landed.
func TestApplyRowsSecondEditorOnAnotherRowIsRefused(t *testing.T) {
	app := newLineageApp(t)
	editSessions(t, app)
	revision := revisionNow(t, app)
	if _, err := apply(app, revision, upsert(memberRow(2027, 9100002, "ID:9100001"), nil)); err != nil {
		t.Fatal(err)
	}
	wantRefused(t, app, revision, isStale, upsert(memberRow(2027, 9100005, "ID:9100001"), nil))
}

// The same race, run at once: exactly one of many editors wins.
func TestApplyRowsLetsOneOfManyRacingEditorsWin(t *testing.T) {
	app := newLineageApp(t)
	editSessions(t, app)
	revision := revisionNow(t, app)
	ids := []int{9100001, 9100002, 9100003, 9100005}
	errs := make([]error, len(ids))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, id := range ids {
		wg.Go(func() {
			<-start
			_, errs[i] = apply(app, revision, upsert(memberRow(2027, id, "SUM:one-place"), nil))
		})
	}
	close(start)
	wg.Wait()
	won := 0
	for _, err := range errs {
		if err == nil {
			won++
		} else if !errors.Is(err, ErrStale) {
			t.Errorf("a loser got %v, want ErrStale", err)
		}
	}
	if rows := len(tableRows(t, app)); won != 1 || rows != 1 {
		t.Errorf("%d editors won and %d rows are stored, want 1 and 1", won, rows)
	}
}

func TestApplyRowsIsAllOrNothing(t *testing.T) {
	app := newLineageApp(t)
	editSessions(t, app)
	seedMember(t, app, 2027, 9100003, "SUM:kept")
	good := upsert(memberRow(2027, 9100002, "SUM:good"), nil)
	del := remove(2027, 9100003, stored(t, app, 2027, 9100003).Updated)
	wantRefused(t, app, "", isBadRow("role"), good, del,
		upsert(WireRow{Year: 2027, SessionCMID: 9100005, LineageKey: "SUM:x", Role: "other"}, nil))

	// And when a write itself fails after another one landed: the third save is refused.
	saves := 0
	app.OnRecordCreate(collectionName).BindFunc(func(e *core.RecordEvent) error {
		saves++
		if saves == 2 {
			return errors.New("disk full")
		}
		return e.Next() //nolint:wrapcheck // standard PocketBase hook pattern
	})
	wantRefused(t, app, "", func(err error) string {
		if !strings.Contains(err.Error(), "disk full") || saves != 2 {
			return fmt.Sprintf("want the write failure on the second save, saves = %d", saves)
		}
		return ""
	}, good, del, upsert(memberRow(2027, 9100005, "SUM:x"), nil))
}

// followerSessions is one session and the two later ones that continue it.
func followerSessions(t testing.TB, app core.App) (keys []rowKey) {
	t.Helper()
	keys = []rowKey{{2026, 9100011}, {2027, 9100012}, {2028, 9100013}}
	for _, k := range keys {
		addCampSessions(t, app, sess{year: k.year, cmID: k.cmID, name: "Session F", typ: "main", nights: 12})
		seedMember(t, app, k.year, k.cmID, "SUM:old")
	}
	return keys
}

// rekey moves every session to a new lineage, each op expecting its stored version.
func rekey(t testing.TB, app core.App, keys []rowKey) []RowOp {
	t.Helper()
	ops := make([]RowOp, 0, len(keys))
	for _, k := range keys {
		version := stored(t, app, k.year, k.cmID).Updated
		ops = append(ops, upsert(memberRow(k.year, k.cmID, "SUM:new"), &version))
	}
	return ops
}

func TestApplyRowsMovesFollowersTogether(t *testing.T) {
	app := newLineageApp(t)
	keys := followerSessions(t, app)
	ops := rekey(t, app, keys)

	stale := slices.Clone(ops)
	stale[2].Expect = strPtr("2020-01-01 00:00:00.000Z")
	wantRefused(t, app, revisionNow(t, app), isStale, stale...)

	changes, err := apply(app, revisionNow(t, app), ops...)
	if err != nil {
		t.Fatal(err)
	}
	if len(changes) != 3 {
		t.Fatalf("changes = %+v, want 3", changes)
	}
	for i, k := range keys {
		c := changes[i]
		if (rowKey{c.Year, c.SessionCMID}) != k || c.Before == nil || c.After == nil ||
			c.Before.LineageKey != "SUM:old" || c.Before.Updated != *ops[i].Expect ||
			*c.After != stored(t, app, k.year, k.cmID) || c.After.LineageKey != "SUM:new" {
			t.Errorf("change %d = %+v", i, c)
		}
	}
}

func TestApplyRowsRefusesABadRow(t *testing.T) {
	good := memberRow(2027, 9100002, "SUM:ok")
	with := func(change func(*WireRow)) RowOp {
		row := good
		change(&row)
		return upsert(row, nil)
	}
	far := 2029
	for name, c := range map[string]struct {
		field string
		ops   []RowOp
	}{
		"a lower-case prefix": {"lineage_key", []RowOp{with(func(r *WireRow) { r.LineageKey = "sum:x" })}},
		"an ID that is not a number": {
			"lineage_key", []RowOp{with(func(r *WireRow) { r.LineageKey = "ID:abc" })},
		},
		"an unknown role":    {"role", []RowOp{with(func(r *WireRow) { r.Role = "other" })}},
		"a far-off season":   {"lineage_season", []RowOp{with(func(r *WireRow) { r.LineageSeason = &far })}},
		"a note too long":    {"note", []RowOp{with(func(r *WireRow) { r.Note = strings.Repeat("é", 501) })}},
		"a session twice":    {"rows[1]", []RowOp{upsert(good, nil), upsert(good, nil)}},
		"an unknown op":      {"op", []RowOp{{Op: "move", WireRow: good}}},
		"a delete of no row": {"expect", []RowOp{{Op: opDelete, WireRow: good}}},
		"no rows":            {"rows", nil},
		"too many rows":      {"rows", slices.Repeat([]RowOp{upsert(good, nil)}, 201)},
	} {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			editSessions(t, app)
			wantRefused(t, app, "", isBadRow(c.field), c.ops...)
		})
	}
}

func notLive(year, cmID int) string {
	return fmt.Sprintf("session %d in %d is not a live session", cmID, year)
}

func TestApplyRowsRefusesASessionThatIsNotLive(t *testing.T) {
	marker := func(cmID int) RowOp {
		return upsert(WireRow{Year: 2027, SessionCMID: cmID, LineageKey: "SUM:x", Role: RolePlaceholder}, nil)
	}
	for name, c := range map[string]struct {
		op    RowOp
		words string // none when the op is accepted
	}{
		"an unknown id":      {upsert(memberRow(2027, 9100009, "SUM:x"), nil), notLive(2027, 9100009)},
		"the wrong season":   {upsert(memberRow(2026, 9100002, "SUM:x"), nil), notLive(2026, 9100002)},
		"a retired session":  {upsert(memberRow(2027, 9100007, "SUM:x"), nil), notLive(2027, 9100007)},
		"a retired marker":   {marker(9100007), notLive(2027, 9100007)},
		"a type with none":   {upsert(memberRow(2027, 9100006, "SUM:x"), nil), notLive(2027, 9100006)},
		"a marker, any type": {marker(9100006), ""},
	} {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			editSessions(t, app)
			if c.words != "" {
				wantRefused(t, app, "", isBadRow(c.words), c.op)
				return
			}
			if _, err := apply(app, "", c.op); err != nil {
				t.Fatal(err)
			}
		})
	}
	t.Run("a retired session's row can go", func(t *testing.T) {
		app := newLineageApp(t)
		editSessions(t, app)
		seedMember(t, app, 2027, 9100007, "SUM:x")
		if _, err := apply(app, "", remove(2027, 9100007, stored(t, app, 2027, 9100007).Updated)); err != nil {
			t.Fatal(err)
		}
		if len(tableRows(t, app)) != 0 {
			t.Error("the row is still there")
		}
	})
}

// The revision is also computed in Python from the API's `updated` text, so its format is part
// of the contract: UTC, milliseconds, a trailing Z.
func TestApplyRowsRevisionMatchesTheTable(t *testing.T) {
	app := newLineageApp(t)
	editSessions(t, app)
	if got := revisionNow(t, app); got != "0:" {
		t.Errorf("an empty table's revision = %q, want 0:", got)
	}
	seedMember(t, app, 2027, 9100003, "SUM:first")
	time.Sleep(5 * time.Millisecond) // the version has millisecond grain
	seedMember(t, app, 2027, 9100002, "SUM:second")
	newer := storedVersion(t, app, 2027, 9100002)
	if older := storedVersion(t, app, 2027, 9100003); older >= newer {
		t.Fatalf("seeds are not in order: %q then %q", older, newer)
	}
	if !regexp.MustCompile(`^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}Z$`).MatchString(newer) {
		t.Errorf("updated is stored as %q", newer)
	}
	if got, want := revisionNow(t, app), "2:"+newer; got != want {
		t.Errorf("revision = %q, want %q", got, want)
	}
	// ApplyRows itself holds the caller to that string.
	op := upsert(memberRow(2027, 9100005, "SUM:third"), nil)
	wantRefused(t, app, "1:"+newer, isStale, op)
	if _, err := apply(app, "2:"+newer, op); err != nil {
		t.Errorf("the current revision was refused: %v", err)
	}
}

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

type cacheCall struct {
	syncType string
	rows     int
	bounded  bool
}

type editScenario struct {
	signIn   func(t testing.TB, app core.App, headers map[string]string)
	noAudit  bool // the audit log is registered but its collection is missing
	setup    func(t testing.TB, app core.App)
	body     func(t testing.TB, app core.App) any
	cacheErr error
	status   int
	after    func(t testing.TB, app core.App, raw []byte, cache []cacheCall)
}

func registrar(t testing.TB, app core.App, h map[string]string) {
	signInWith(t, app, h, false, "registration.manage")
}

// linkBody is a good request: link one session, at the table's current revision.
func linkBody(t testing.TB, app core.App) any { return requestFor(t, app, linkOp()) }

func linkOp() RowOp { return upsert(memberRow(2027, 9100002, "ID:9100001"), nil) }

func requestFor(t testing.TB, app core.App, ops ...RowOp) editRequest {
	t.Helper()
	return editRequest{
		Edit: "link", Subject: editSubject{Year: 2027, CMID: 9100002}, Revision: revisionNow(t, app), Rows: ops,
	}
}

// runEdit serves one POST. The body is built after the setup, so it can name stored versions,
// and is sent as raw JSON when it is a string.
func runEdit(t *testing.T, name string, o *editScenario) {
	t.Helper()
	var cache []cacheCall
	prev := invalidateCachesFn
	t.Cleanup(func() { invalidateCachesFn = prev })

	headers := map[string]string{"Content-Type": "application/json"}
	body := &lateBody{}
	(&tests.ApiScenario{
		Name: name, Method: http.MethodPost, URL: RowsPath, Headers: headers, Body: body,
		TestAppFactory: newLineageApp,
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			if o.noAudit {
				audit.Register(app, audit.Config{ServiceEmail: audittest.ServiceEmail})
			} else {
				audittest.Setup(t, app)
			}
			RegisterEditRoute(e)
			editSessions(t, app)
			if o.setup != nil {
				o.setup(t, app)
			}
			if o.signIn != nil {
				o.signIn(t, app, headers)
			}
			invalidateCachesFn = func(ctx context.Context, _, syncType string) error {
				deadline, ok := ctx.Deadline()
				// app reads committed rows only: a clear before the commit would count too few.
				rows, err := app.CountRecords(collectionName)
				if err != nil {
					t.Error(err)
				}
				cache = append(cache, cacheCall{
					syncType: syncType, rows: int(rows),
					bounded: ok && time.Until(deadline) <= 5*time.Second && ctx.Err() == nil,
				})
				return o.cacheErr
			}
			makeBody := o.body
			if makeBody == nil {
				makeBody = linkBody
			}
			switch b := makeBody(t, app).(type) {
			case string:
				body.Reader = strings.NewReader(b)
			default:
				raw, err := json.Marshal(b)
				if err != nil {
					t.Fatal(err)
				}
				body.Reader = strings.NewReader(string(raw))
			}
		},
		ExpectedStatus: o.status,
		// ApiScenario insists on a body assertion; the real ones run in AfterTestFunc.
		NotExpectedContent: []string{"\x00"},
		AfterTestFunc: func(t testing.TB, app *tests.TestApp, res *http.Response) {
			raw, err := io.ReadAll(res.Body)
			if err != nil {
				t.Fatal(err)
			}
			if o.status != http.StatusOK && len(cache) != 0 {
				t.Errorf("a refused edit cleared the cache: %+v", cache)
			}
			if o.after != nil {
				o.after(t, app, raw, cache)
			}
		},
	}).Test(t)
}

// lateBody is a request body filled in once the scenario's app exists.
type lateBody struct{ io.Reader }

type editReply struct {
	Changes      []RowChange `json:"changes"`
	CacheCleared *bool       `json:"cache_cleared"`
	Revision     string      `json:"revision"`
	Error        string      `json:"error"`
}

func readReply(t testing.TB, raw []byte) editReply {
	t.Helper()
	var r editReply
	if err := json.Unmarshal(raw, &r); err != nil {
		t.Fatalf("body %s: %v", raw, err)
	}
	return r
}

func wantRowCount(t testing.TB, app core.App, want int) {
	t.Helper()
	if n, err := app.CountRecords(collectionName); err != nil || int(n) != want {
		t.Errorf("the table has %d rows (err %v), want %d", n, err, want)
	}
}

func TestEditRouteGate(t *testing.T) {
	refused := func(t testing.TB, app core.App, _ []byte, _ []cacheCall) { wantRowCount(t, app, 0) }
	stored := func(t testing.TB, app core.App, _ []byte, _ []cacheCall) { wantRowCount(t, app, 1) }
	for name, c := range map[string]editScenario{
		"anonymous": {status: http.StatusUnauthorized, after: refused},
		"bunking.manage only": {
			signIn: manager, status: http.StatusForbidden, after: refused,
		},
		"registration.manage": {signIn: registrar, status: http.StatusOK, after: stored},
		"admin": {
			signIn: func(t testing.TB, app core.App, h map[string]string) { signInWith(t, app, h, true) },
			status: http.StatusOK, after: stored,
		},
	} {
		runEdit(t, name, &c)
	}
}

// The reply's field names are what the browser's Undo is built from.
func TestEditRouteReplyShape(t *testing.T) {
	runEdit(t, "reply", &editScenario{
		signIn: registrar, status: http.StatusOK,
		after: func(t testing.TB, app core.App, raw []byte, _ []cacheCall) {
			var r struct {
				Changes []map[string]any `json:"changes"`
			}
			if err := json.Unmarshal(raw, &r); err != nil || len(r.Changes) != 1 {
				t.Fatalf("body = %s (err %v)", raw, err)
			}
			c := r.Changes[0]
			after, _ := c["after"].(map[string]any)
			if before, present := c["before"]; !present || before != nil ||
				c["year"] != 2027.0 || c["session_cm_id"] != 9100002.0 {
				t.Errorf("change = %v", c)
			}
			want := map[string]any{
				"year": 2027.0, "session_cm_id": 9100002.0, "lineage_key": "ID:9100001", "role": "member",
				"lineage_season": nil, "note": "", "reviewed_name": "", "updated": storedVersion(t, app, 2027, 9100002),
			}
			if !maps.Equal(after, want) {
				t.Errorf("after = %v, want %v", after, want)
			}
		},
	})
}

func TestEditRouteWritesOneAuditRow(t *testing.T) {
	runEdit(t, "audit", &editScenario{
		signIn: registrar, status: http.StatusOK,
		setup: func(t testing.TB, app core.App) { seedMember(t, app, 2027, 9100002, "SUM:old") },
		body: func(t testing.TB, app core.App) any {
			version := stored(t, app, 2027, 9100002).Updated
			season := 2026
			row := WireRow{Year: 2027, SessionCMID: 9100002, LineageKey: "ID:9100001", Role: RolePart, LineageSeason: &season}
			req := requestFor(t, app, upsert(row, &version))
			req.Undo = true
			return req
		},
		after: func(t testing.TB, app core.App, _ []byte, _ []cacheCall) {
			rows := audittest.Rows(t, app)
			if len(rows) != 1 || rows[0].GetString("action") != "session_lineage" ||
				rows[0].GetString("type") != audit.TypeSettings ||
				rows[0].GetString("actor_email") != "emma.johnson@example.com" {
				t.Fatalf("audit rows = %v", rows)
			}
			got, err := json.Marshal(audittest.JSON(t, rows[0], "detail"))
			if err != nil {
				t.Fatal(err)
			}
			want := `{"edit":"link","rows":[{"after":{"lineage_key":"ID:9100001","lineage_season":2026,"role":"part"},` +
				`"before":{"lineage_key":"SUM:old","lineage_season":null,"role":"member"},"session_cm_id":9100002,"year":2027}],` +
				`"rows_omitted":0,"subject":{"cm_id":9100002,"year":2027},"undo":true}`
			if string(got) != want {
				t.Errorf("detail = %s\nwant     %s", got, want)
			}
		},
	})
}

func TestEditRouteAuditDetailStaysUnderItsCap(t *testing.T) {
	const note = "nnn-private-note-"
	runEdit(t, "cap", &editScenario{
		signIn: registrar, status: http.StatusOK,
		body: func(t testing.TB, app core.App) any {
			ops := make([]RowOp, 0, 200)
			for i := range 200 {
				id := 9200000 + i
				addCampSessions(t, app, sess{year: 2027, cmID: id, name: "Session", typ: "main", nights: 5})
				row := memberRow(2027, id, "SUM:"+strings.Repeat("k", 60))
				row.Note = note + strings.Repeat("x", 500-len(note))
				ops = append(ops, upsert(row, nil))
			}
			req := requestFor(t, app, ops...)
			req.Edit = strings.Repeat("<", maxEditLen) // the worst case JSON escaping makes of it
			return req
		},
		after: func(t testing.TB, app core.App, _ []byte, _ []cacheCall) {
			wantRowCount(t, app, 200)
			rows := audittest.Rows(t, app)
			if len(rows) != 1 {
				t.Fatalf("%d audit rows, want 1", len(rows))
			}
			raw := rows[0].GetString("detail")
			detail := audittest.JSON(t, rows[0], "detail")
			kept, _ := detail["rows"].([]any)
			omitted, _ := detail["rows_omitted"].(float64)
			if len(raw) > 8192 || omitted <= 0 || len(kept) == 0 || len(kept)+int(omitted) != 200 {
				t.Errorf("detail is %d bytes, %d rows kept, %v omitted", len(raw), len(kept), omitted)
			}
			if strings.Contains(raw, note) {
				t.Error("a note reached the audit log")
			}
		},
	})
}

func TestEditRouteRollsBackWhenTheAuditRowFails(t *testing.T) {
	runEdit(t, "no audit collection", &editScenario{
		signIn: registrar, noAudit: true, status: http.StatusInternalServerError,
		after: func(t testing.TB, app core.App, raw []byte, _ []cacheCall) {
			wantRowCount(t, app, 0)
			if r := readReply(t, raw); r.Error == "" || strings.Contains(r.Error, "admin_audit_log") {
				t.Errorf("body = %s, want generic words", raw)
			}
		},
	})
}

func TestEditRouteClearsTheCache(t *testing.T) {
	runEdit(t, "cache", &editScenario{
		signIn: registrar, status: http.StatusOK,
		after: func(t testing.TB, _ core.App, raw []byte, cache []cacheCall) {
			if want := []cacheCall{{syncType: "session_lineages", rows: 1, bounded: true}}; !slices.Equal(cache, want) {
				t.Errorf("cache calls = %+v, want %+v", cache, want)
			}
			if r := readReply(t, raw); r.CacheCleared == nil || !*r.CacheCleared {
				t.Errorf("body = %s, want cache_cleared true", raw)
			}
		},
	})
}

func TestEditRouteSaysWhenTheCacheClearFailed(t *testing.T) {
	logs := captureLogs(t)
	runEdit(t, "cache down", &editScenario{
		signIn: registrar, status: http.StatusOK, cacheErr: errors.New("api is down"),
		after: func(t testing.TB, app core.App, raw []byte, _ []cacheCall) {
			wantRowCount(t, app, 1)
			if r := readReply(t, raw); r.CacheCleared == nil || *r.CacheCleared {
				t.Errorf("body = %s, want cache_cleared false", raw)
			}
			if n := strings.Count(logs.String(), "level=WARN msg=\"session lineage edit"); n != 1 {
				t.Errorf("%d warnings, want 1:\n%s", n, logs)
			}
		},
	})
}

func TestEditRouteStatuses(t *testing.T) {
	with := func(change func(*editRequest)) func(testing.TB, core.App) any {
		return func(t testing.TB, app core.App) any {
			req := requestFor(t, app, linkOp())
			change(&req)
			return req
		}
	}
	for name, c := range map[string]struct {
		body   func(testing.TB, core.App) any
		status int
		words  string
	}{
		"a stale revision": {
			with(func(r *editRequest) { r.Revision = "9:x" }), http.StatusConflict,
			"Someone else just changed this session.",
		},
		"a bad row": {
			with(func(r *editRequest) { r.Rows[0].Role = "other" }), http.StatusBadRequest, "role",
		},
		"no rows":     {with(func(r *editRequest) { r.Rows = nil }), http.StatusBadRequest, "rows"},
		"201 rows":    {with(func(r *editRequest) { r.Rows = slices.Repeat(r.Rows, 201) }), http.StatusBadRequest, "rows"},
		"no revision": {with(func(r *editRequest) { r.Revision = "" }), http.StatusBadRequest, "revision"},
		"undo, no revision": {
			with(func(r *editRequest) { r.Revision, r.Undo = "", true }), http.StatusBadRequest, "revision",
		},
		"undo, stale revision": {
			with(func(r *editRequest) { r.Revision, r.Undo = "9:x", true }), http.StatusConflict, undoRefused,
		},
		"no edit name":  {with(func(r *editRequest) { r.Edit = "" }), http.StatusBadRequest, "edit"},
		"a long name":   {with(func(r *editRequest) { r.Edit = strings.Repeat("e", 41) }), http.StatusBadRequest, "edit"},
		"no subject":    {with(func(r *editRequest) { r.Subject = editSubject{} }), http.StatusBadRequest, "subject"},
		"not JSON":      {func(testing.TB, core.App) any { return "{" }, http.StatusBadRequest, "read"},
		"an empty body": {func(testing.TB, core.App) any { return "{}" }, http.StatusBadRequest, "edit"},
		"a body past the cap": {
			with(func(r *editRequest) { r.Rows[0].Note = strings.Repeat("n", maxBodyBytes) }),
			http.StatusBadRequest, "read",
		},
	} {
		runEdit(t, name, &editScenario{
			signIn: registrar, status: c.status, body: c.body,
			after: func(t testing.TB, app core.App, raw []byte, _ []cacheCall) {
				wantRowCount(t, app, 0)
				if n := len(audittest.Rows(t, app)); n != 0 {
					t.Errorf("a refused edit left %d audit rows", n)
				}
				if r := readReply(t, raw); !strings.Contains(r.Error, c.words) {
					t.Errorf("body = %s, want it to say %q", raw, c.words)
				}
			},
		})
	}
}

// editServer serves the route on one app, for a test that sends more than one request.
func editServer(t *testing.T, app *tests.TestApp) (post func(editRequest) (int, editReply)) {
	t.Helper()
	prev := invalidateCachesFn
	t.Cleanup(func() { invalidateCachesFn = prev })
	invalidateCachesFn = func(context.Context, string, string) error { return nil }

	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	RegisterEditRoute(&core.ServeEvent{App: app, Router: router})
	mux, err := router.BuildMux()
	if err != nil {
		t.Fatal(err)
	}
	headers := map[string]string{}
	registrar(t, app, headers)
	return func(r editRequest) (int, editReply) {
		raw, err := json.Marshal(r)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, RowsPath, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", headers["Authorization"])
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, req)
		return res.Code, readReply(t, res.Body.Bytes())
	}
}

// reversed is the browser's Undo: each change turned round, expecting its after image.
func reversed(changes []RowChange) []RowOp {
	ops := make([]RowOp, 0, len(changes))
	for _, c := range changes {
		op := RowOp{Op: opDelete, WireRow: WireRow{Year: c.Year, SessionCMID: c.SessionCMID}}
		if c.Before != nil {
			op = RowOp{Op: opUpsert, WireRow: c.Before.WireRow}
		}
		if c.After != nil {
			op.Expect = &c.After.Updated
		}
		ops = append(ops, op)
	}
	return ops
}

// undoRefused is what staff read when a link changed since the save they are undoing.
const undoRefused = "Someone else just changed a link, so this wasn't undone. " +
	"Check the session and change it back by hand if you still want to."

// undoOf is the browser's Undo of a save: its changes turned round, at the version its reply gave.
func undoOf(t testing.TB, app core.App, saved editReply) editRequest {
	t.Helper()
	r := requestFor(t, app, reversed(saved.Changes)...)
	r.Undo, r.Revision = true, saved.Revision
	return r
}

func TestEditRouteReplyCarriesTheNewRevision(t *testing.T) {
	for name, op := range map[string]func(t testing.TB, app core.App) RowOp{
		"a create": func(testing.TB, core.App) RowOp {
			return upsert(memberRow(2027, 9100002, "SUM:new"), nil)
		},
		"an update": func(t testing.TB, app core.App) RowOp {
			return upsert(memberRow(2027, 9100003, "SUM:new"), new(stored(t, app, 2027, 9100003).Updated))
		},
		"a delete": func(t testing.TB, app core.App) RowOp {
			return remove(2027, 9100003, stored(t, app, 2027, 9100003).Updated)
		},
	} {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			audittest.Setup(t, app)
			editSessions(t, app)
			seedMember(t, app, 2027, 9100001, "SUM:stays")
			seedMember(t, app, 2027, 9100003, "SUM:old")
			original := tableRows(t, app)
			post := editServer(t, app)

			time.Sleep(5 * time.Millisecond) // the version has millisecond grain
			status, saved := post(requestFor(t, app, op(t, app)))
			if status != http.StatusOK {
				t.Fatalf("status %d, reply %+v", status, saved)
			}
			if want := revisionNow(t, app); saved.Revision != want {
				t.Errorf("revision = %q, the stored table's is %q", saved.Revision, want)
			}
			if status, reply := post(undoOf(t, app, saved)); status != http.StatusOK {
				t.Fatalf("undo: status %d, reply %+v", status, reply)
			}
			if got := tableRows(t, app); !maps.Equal(got, original) {
				t.Errorf("after undo = %v, want %v", got, original)
			}
		})
	}
}

// An Undo whose own row is untouched can still double up a place someone else has since filled.
func TestEditRouteUndoIsRefusedAfterAnyLinkChanged(t *testing.T) {
	for name, since := range map[string]func(t testing.TB, app core.App) RowOp{
		"another session took the place": func(testing.TB, core.App) RowOp {
			return upsert(memberRow(2027, 9100005, "ID:9100001"), nil)
		},
		"an unrelated row changed": func(t testing.TB, app core.App) RowOp {
			return upsert(memberRow(2027, 9100003, "SUM:new"), new(stored(t, app, 2027, 9100003).Updated))
		},
		"a row was deleted": func(t testing.TB, app core.App) RowOp {
			return remove(2027, 9100003, stored(t, app, 2027, 9100003).Updated)
		},
	} {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			audittest.Setup(t, app)
			editSessions(t, app)
			seedMember(t, app, 2027, 9100002, "ID:9100001")
			seedMember(t, app, 2027, 9100003, "SUM:unrelated")
			post := editServer(t, app)

			status, saved := post(requestFor(t, app, remove(2027, 9100002, stored(t, app, 2027, 9100002).Updated)))
			if status != http.StatusOK {
				t.Fatalf("unlink: status %d, reply %+v", status, saved)
			}
			time.Sleep(5 * time.Millisecond) // the version has millisecond grain
			if status, reply := post(requestFor(t, app, since(t, app))); status != http.StatusOK {
				t.Fatalf("the edit in between: status %d, reply %+v", status, reply)
			}
			before, logged := snapshot(t, app), len(audittest.Rows(t, app))

			status, reply := post(undoOf(t, app, saved))
			if status != http.StatusConflict || reply.Error != undoRefused {
				t.Errorf("undo: status %d, error %q, want 409 %q", status, reply.Error, undoRefused)
			}
			if after := snapshot(t, app); !maps.Equal(before, after) {
				t.Errorf("a refused undo changed the table:\n%v\n%v", before, after)
			}
			if n := len(audittest.Rows(t, app)); n != logged {
				t.Errorf("a refused undo left %d audit rows", n-logged)
			}
		})
	}
}

// One save that moves a session and its followers is one entry in the log and one Undo.
func TestEditRouteMovesAndUndoesFollowersTogether(t *testing.T) {
	for name, editedSince := range map[string]bool{"undone": false, "one edited since": true} {
		t.Run(name, func(t *testing.T) {
			app := newLineageApp(t)
			audittest.Setup(t, app)
			keys := followerSessions(t, app)
			original := tableRows(t, app)
			post := editServer(t, app)

			status, reply := post(requestFor(t, app, rekey(t, app, keys)...))
			if status != http.StatusOK || len(reply.Changes) != 3 {
				t.Fatalf("status %d, reply %+v", status, reply)
			}
			rows := audittest.Rows(t, app)
			if len(rows) != 1 {
				t.Fatalf("%d audit rows, want 1", len(rows))
			}
			logged, _ := audittest.JSON(t, rows[0], "detail")["rows"].([]any)
			if len(logged) != 3 {
				t.Fatalf("the audit row lists %v, want 3 sessions", logged)
			}
			for i, k := range keys {
				if c := reply.Changes[i]; (rowKey{c.Year, c.SessionCMID}) != k {
					t.Errorf("change %d is for %d/%d, want %v", i, c.Year, c.SessionCMID, k)
				}
				if m, _ := logged[i].(map[string]any); m["session_cm_id"] != float64(k.cmID) || m["year"] != float64(k.year) {
					t.Errorf("audit row %d = %v, want %v", i, m, k)
				}
			}

			undo := undoOf(t, app, reply)
			time.Sleep(5 * time.Millisecond) // the version has millisecond grain
			wantStatus := http.StatusOK
			if editedSince {
				wantStatus = http.StatusConflict
				last := keys[2]
				if _, err := apply(app, "", rekey(t, app, []rowKey{last})...); err != nil {
					t.Fatal(err)
				}
			}
			before := snapshot(t, app)
			if status, reply = post(undo); status != wantStatus {
				t.Fatalf("undo: status %d, reply %+v, want %d", status, reply, wantStatus)
			}
			if editedSince {
				if after := snapshot(t, app); !maps.Equal(before, after) {
					t.Errorf("a refused undo changed the table:\n%v\n%v", before, after)
				}
				return
			}
			if got := tableRows(t, app); !maps.Equal(got, original) {
				t.Errorf("after undo = %v, want %v", got, original)
			}
		})
	}
}

// ---------------------------------------------------------------------------
// The switch
// ---------------------------------------------------------------------------

// editSymbols are the ways into the edit: naming any of them is how it could be served.
var editSymbols = []string{"RegisterEditRoute", "handleEdit", "ApplyRows", "RowsPath"}

// editUses lists where src's code names an edit symbol or spells the path out. It reads the
// syntax tree, so a comment is not a use, and an import alias or a line break hides nothing.
func editUses(t *testing.T, name string, src any) []string {
	t.Helper()
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, name, src, parser.SkipObjectResolution)
	if err != nil {
		t.Fatal(err)
	}
	var uses []string
	ast.Inspect(file, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.Ident:
			if slices.Contains(editSymbols, n.Name) {
				uses = append(uses, n.Name)
			}
		case *ast.BasicLit:
			if n.Kind == token.STRING && strings.Contains(n.Value, "lineage/rows") {
				uses = append(uses, n.Value)
			}
		}
		return true
	})
	return uses
}

// main.go is the only file that may switch the edit route on, and
// tests/unit/scripts/test_lineage_switch_order.py decides when it may. That test reads main.go
// alone, so this one makes sure there is nowhere else to look.
func TestOnlyMainMayRegisterTheEditRoute(t *testing.T) {
	seen := 0
	err := filepath.WalkDir("..", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if d.Name() == "node_modules" || d.Name() == "pb_data" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		seen++
		slash := filepath.ToSlash(path)
		if slash == "../lineage/edit.go" || slash == "../main.go" {
			return nil
		}
		if uses := editUses(t, path, nil); len(uses) > 0 {
			t.Errorf("%s names %v: only main.go may register the lineage edit route", slash, uses)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if seen < 100 {
		t.Fatalf("only %d Go files read: the walk is not covering pocketbase/", seen)
	}
}

func TestEditUsesSeesThroughAliasesAndLineBreaks(t *testing.T) {
	for name, c := range map[string]struct {
		body string
		want int
	}{
		"a call":           {"lineage.RegisterEditRoute(e)", 1},
		"an alias":         {"ln.RegisterEditRoute(e)", 1},
		"a line break":     {"lineage.\n\t\tRegisterEditRoute(e)", 1},
		"a function value": {"f := lineage.RegisterEditRoute; f(e)", 1},
		"the bare path":    {`e.Router.POST("/api/custom/lineage/rows", h)`, 1},
		"a comment":        {"// lineage.RegisterEditRoute(e)\n/* lineage.RowsPath */", 0},
		"its sibling":      {"lineage.RegisterRoutes(e)", 0},
	} {
		t.Run(name, func(t *testing.T) {
			if got := editUses(t, "x.go", "package x\nfunc init() {\n"+c.body+"\n}\n"); len(got) != c.want {
				t.Errorf("uses = %v, want %d", got, c.want)
			}
		})
	}
}
