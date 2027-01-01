// Package enrolledcounts serves the bunking session switcher's per-session
// enrollment counts as one GROUP BY, in place of the browser paging through every
// enrolled attendee of the year just to count them (#3198 fix 5).
//
// The numbers are the ones the old read produced: the same filter, run through
// PocketBase's own filter resolver (so `retired_at = ""` means exactly what it
// means in a list request), under the attendees collection's own list rule.
package enrolledcounts

import (
	"net/http"
	"strconv"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/search"

	"github.com/camp/kindred/pocketbase/sync"
)

// Path is the route: GET Path?year=N answers {"counts": {"<camp_sessions id>": n}}.
const Path = "/api/custom/attendees/enrolled-counts"

const collectionName = "attendees"

// enrolledFilter is the frontend's old read: enrolled (status_id 2), still returned by CampMinder
// (not retired, NG-02), in the year, and in a session staff did not mark cancelled.
var enrolledFilter = sync.RunningSignUpsFilter(`year = {:year} && status_id = 2 && retired_at = ""`)

// RegisterRoutes mounts the route. RequireAuth is the attendees list rule today
// (`@request.auth.id != ""`); the handler also applies whatever that rule is, so
// tightening it tightens this route too.
func RegisterRoutes(e *core.ServeEvent) {
	e.Router.GET(Path, handle).Bind(apis.RequireAuth())
}

func handle(e *core.RequestEvent) error {
	year, err := strconv.Atoi(e.Request.URL.Query().Get("year"))
	if err != nil || year <= 0 {
		return e.BadRequestError("year must be a positive integer, e.g. ?year=2026", err)
	}

	collection, err := e.App.FindCachedCollectionByNameOrId(collectionName)
	if err != nil {
		return e.InternalServerError("", err)
	}
	info, err := e.RequestInfo()
	if err != nil {
		return e.BadRequestError("", err)
	}
	superuser := info.HasSuperuserAuth()
	if collection.ListRule == nil && !superuser {
		return e.ForbiddenError("Only superusers can perform this action.", nil)
	}

	// The same resolver, rule and filter handling PocketBase's records list uses
	// (apis/record_crud.go recordsList).
	resolver := core.NewRecordFieldResolver(e.App, collection, info, true)
	query := e.App.DB().
		Select("[[attendees.session]] AS session", "COUNT(DISTINCT [[attendees.id]]) AS n").
		From(collectionName).
		GroupBy("attendees.session")

	if !superuser && *collection.ListRule != "" {
		ruleExpr, ruleErr := search.FilterData(*collection.ListRule).BuildExpr(resolver)
		if ruleErr != nil {
			return e.InternalServerError("", ruleErr)
		}
		query.AndWhere(ruleExpr)
	}
	resolver.SetAllowHiddenFields(superuser)

	filterExpr, err := search.FilterData(enrolledFilter).BuildExpr(resolver, dbx.Params{"year": year})
	if err != nil {
		return e.InternalServerError("", err)
	}
	query.AndWhere(filterExpr)

	// Adds any join a relation in the rule needs. COUNT(DISTINCT id) keeps a
	// to-many join from counting one attendee twice.
	if err = resolver.UpdateQuery(query); err != nil {
		return e.InternalServerError("", err)
	}

	rows := []struct {
		Session string `db:"session"`
		N       int    `db:"n"`
	}{}
	if err = query.All(&rows); err != nil {
		return e.InternalServerError("", err)
	}

	counts := make(map[string]int, len(rows))
	for _, r := range rows {
		counts[r.Session] = r.N
	}
	return e.JSON(http.StatusOK, map[string]map[string]int{"counts": counts})
}
