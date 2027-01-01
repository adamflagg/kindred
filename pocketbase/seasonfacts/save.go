// Package seasonfacts saves the season facts FastAPI guards, the session fees, the aid application deadline, the
// sessions' short names and which sessions camp cancelled, together with the audit row that says who changed them.
//
// Only Kindred's service account may call these routes. FastAPI (api/routers/season_facts.py) checks the person's
// registration.manage, the Round 1 lock and the rules for fees and names, then names the person here. A person calling
// a route directly is refused, so none of those checks needs a second copy in Go.
package seasonfacts

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/audit"
)

// The routes, all POST. api/services/season_facts_repository.py calls them.
const (
	DeadlinePath = "/api/custom/season-facts/aid-deadline"
	PricesPath   = "/api/custom/season-facts/session-prices"
	NamesPath    = "/api/custom/season-facts/session-names"

	CancelledPath = "/api/custom/season-facts/cancelled-sessions"
)

const (
	configCollection   = "config"
	sessionsCollection = "camp_sessions"

	deadlineCategory = "registration"
	deadlineKey      = "aid_application_deadline"
	valueField       = "value"
	yearKey          = "year"
)

// errBadSave is a save that can't be made as asked; the caller is answered 400.
var errBadSave = errors.New("bad season facts save")

// RegisterRoutes mounts the routes.
func RegisterRoutes(e *core.ServeEvent) {
	e.Router.POST(DeadlinePath, audit.RequireService(handleDeadline))
	e.Router.POST(PricesPath, audit.RequireService(handlePrices))
	e.Router.POST(NamesPath, audit.RequireService(handleNames))
	e.Router.POST(CancelledPath, audit.RequireService(handleCancelled))
}

// editor is the season being edited and who is editing it.
type editor struct {
	Year int    `json:"year"`
	By   string `json:"by"` // the person's email
}

func (r editor) check() error {
	if r.Year < 1 || r.By == "" {
		return fmt.Errorf("%w: year and by are required", errBadSave)
	}
	return nil
}

func (r editor) detail() map[string]any { return map[string]any{yearKey: r.Year} }

// save runs write in one transaction, so the change and its audit rows commit or roll back together.
func save(e *core.RequestEvent, write func(txApp core.App) error) error {
	err := e.App.RunInTransaction(write)
	switch {
	case errors.Is(err, errBadSave):
		return apis.NewBadRequestError(err.Error(), nil)
	case err != nil:
		slog.Error("season facts not saved", "path", e.Request.URL.Path, "error", err)
		return apis.NewInternalServerError("The change was not saved.", err)
	}
	return e.NoContent(http.StatusNoContent) //nolint:wrapcheck // the response itself
}

// ---------------------------------------------------------------------------
// The aid application deadline
// ---------------------------------------------------------------------------

type deadlineRequest struct {
	editor
	Deadline json.RawMessage `json:"deadline"` // "YYYY-MM-DD", or an explicit null to clear it
}

// day is the deadline asked for; nil clears it.
func (r *deadlineRequest) day() (any, error) {
	if string(r.Deadline) == "null" {
		return nil, nil //nolint:nilnil // nil is the blank deadline, not a missing answer
	}
	var day string
	if err := json.Unmarshal(r.Deadline, &day); err != nil {
		return nil, fmt.Errorf("%w: deadline must be a date or null", errBadSave)
	}
	if _, err := time.Parse(time.DateOnly, day); err != nil {
		return nil, fmt.Errorf("%w: deadline must be YYYY-MM-DD", errBadSave)
	}
	return day, nil
}

func handleDeadline(e *core.RequestEvent) error {
	var req deadlineRequest
	if err := e.BindBody(&req); err != nil {
		return apis.NewBadRequestError("The deadline could not be read.", err)
	}
	return save(e, func(txApp core.App) error {
		if err := req.check(); err != nil {
			return err
		}
		day, err := req.day()
		if err != nil {
			return err
		}
		return saveDeadline(txApp, e, &req, day)
	})
}

func saveDeadline(txApp core.App, e *core.RequestEvent, req *deadlineRequest, day any) error {
	rows, err := txApp.FindRecordsByFilter(configCollection,
		"category = {:category} && subcategory = {:year} && config_key = {:key}", "", 1, 0,
		dbx.Params{"category": deadlineCategory, yearKey: strconv.Itoa(req.Year), "key": deadlineKey})
	if err != nil {
		return fmt.Errorf("reading the deadline: %w", err)
	}
	var row *core.Record
	var before any
	switch {
	case len(rows) == 1:
		row = rows[0]
		if err = json.Unmarshal([]byte(row.GetString(valueField)), &before); err != nil {
			return fmt.Errorf("reading the stored deadline: %w", err)
		}
	case day == nil:
		return nil // nothing to clear
	default:
		if row, err = newDeadlineRow(txApp, req.Year); err != nil {
			return err
		}
	}
	switch day {
	case before:
		return nil
	case nil:
		err = txApp.Delete(row)
	default:
		row.Set(valueField, day)
		err = txApp.Save(row)
	}
	if err != nil {
		return fmt.Errorf("saving the deadline: %w", err)
	}
	return audit.WriteOnBehalf(txApp, e, req.By, &audit.Change{ //nolint:wrapcheck // already names the audit log
		Action: audit.ActionAidDeadline, Collection: configCollection, RecordID: row.Id,
		Label:  fmt.Sprintf("%s.%d.%s", deadlineCategory, req.Year, deadlineKey), // as every config row's label
		Before: map[string]any{valueField: before}, After: map[string]any{valueField: day}, Detail: req.detail(),
	})
}

// newDeadlineRow is a season's first deadline, shaped like the registration dates beside it. SeasonFactsRepository
// (Python) writes the same row for the carry-over script; change both together.
func newDeadlineRow(txApp core.App, year int) (*core.Record, error) {
	col, err := txApp.FindCollectionByNameOrId(configCollection)
	if err != nil {
		return nil, fmt.Errorf("finding %s: %w", configCollection, err)
	}
	row := core.NewRecord(col)
	row.Load(map[string]any{
		"category": deadlineCategory, "subcategory": strconv.Itoa(year), "config_key": deadlineKey,
		"metadata": map[string]any{
			"business_category": deadlineCategory, "component_type": "date",
			"friendly_name": "Aid Application Deadline", "source": "default_config",
		},
		"description": "Last day a family may apply for aid",
	})
	return row, nil
}

// ---------------------------------------------------------------------------
// Session fees
// ---------------------------------------------------------------------------

type sessionPrice struct {
	CMID               int      `json:"cm_id"`
	Price              *float64 `json:"price"` // null is blank
	FamilyRateStandard *float64 `json:"family_rate_standard"`
	FamilyRateInfant   *float64 `json:"family_rate_infant"`
}

func (p *sessionPrice) fields() map[string]*float64 {
	return map[string]*float64{
		"price": p.Price, "family_rate_standard": p.FamilyRateStandard, "family_rate_infant": p.FamilyRateInfant,
	}
}

type pricesRequest struct {
	editor
	Prices []sessionPrice `json:"prices"`
}

func handlePrices(e *core.RequestEvent) error {
	var req pricesRequest
	if err := e.BindBody(&req); err != nil {
		return apis.NewBadRequestError("The fees could not be read.", err)
	}
	return save(e, func(txApp core.App) error {
		if err := req.check(); err != nil {
			return err
		}
		for i := range req.Prices {
			if err := savePrice(txApp, e, req.editor, &req.Prices[i]); err != nil {
				return err
			}
		}
		return nil
	})
}

// savePrice writes one session's three price fields, and one audit row when any of them moved.
func savePrice(txApp core.App, e *core.RequestEvent, who editor, p *sessionPrice) error {
	session, err := findSession(txApp, who.Year, p.CMID)
	if err != nil {
		return err
	}
	before, after, changed := map[string]any{}, map[string]any{}, false
	for field, asked := range p.fields() {
		// PocketBase has no blank number: 0 is stored for a session with no fee.
		amount, stored := 0.0, session.GetFloat(field)
		if asked != nil {
			amount = *asked
		}
		if amount < 0 {
			return fmt.Errorf("%w: session %d: a fee can't be below 0", errBadSave, p.CMID)
		}
		before[field], after[field] = blankZero(stored), blankZero(amount)
		changed = changed || amount != stored
		session.Set(field, amount)
	}
	if !changed {
		return nil
	}
	if err := txApp.Save(session); err != nil {
		return fmt.Errorf("saving session %d's fees: %w", p.CMID, err)
	}
	return audit.WriteOnBehalf(txApp, e, who.By, &audit.Change{ //nolint:wrapcheck // already names the audit log
		Action: audit.ActionSessionFee, Collection: sessionsCollection, RecordID: session.Id,
		Label: session.GetString("name"), Before: before, After: after, Detail: who.detail(),
	})
}

func findSession(txApp core.App, year, cmID int) (*core.Record, error) {
	rows, err := txApp.FindRecordsByFilter(sessionsCollection, "year = {:year} && cm_id = {:cm}", "", 1, 0,
		dbx.Params{yearKey: year, "cm": cmID})
	if err != nil {
		return nil, fmt.Errorf("reading session %d: %w", cmID, err)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("%w: session %d has no row in %d", errBadSave, cmID, year)
	}
	return rows[0], nil
}

func blankZero(amount float64) any {
	if amount == 0 {
		return nil
	}
	return amount
}
