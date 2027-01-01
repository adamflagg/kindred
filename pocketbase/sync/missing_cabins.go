package sync

import (
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// missingCabins is one season with summer sessions that ran while Kindred has no cabin for many of
// their campers. The figures cover those sessions only, and a camper in two of them counts once.
type missingCabins struct {
	Year     int `db:"year" json:"year"`
	Sessions int `db:"sessions" json:"sessions"`
	Campers  int `db:"campers" json:"campers"`
	// WithoutCabin is how many of Campers have no cabin in at least one of the sessions.
	WithoutCabin int `db:"without_cabin" json:"without_cabin"`
	// NonePlaced says that nobody has a cabin in any of the sessions.
	NonePlaced bool `db:"none_placed" json:"none_placed"`
}

// seasonsMissingCabins finds the summer sessions (main, embedded, all-gender) that have begun and where
// fewer than 9 in 10 of the enrolled campers have a cabin, and adds them up by season, newest first. It
// reads every season, whatever the reason the cabins are missing: a season loaded once whose cabin job
// failed shows on no other standing screen. Quest, SCIT, TLI, B*Mitzvah and the weekends stay out,
// because CampMinder often really has no cabins for them. So does a cancelled session. The rule starts
// from the sign-ups, so staff, who have a cabin and no sign-up, are never counted.
//
// A session counts from the end of the first nightly after its first day, not from that morning: a
// cabin given in CampMinder on the first day must not read as missing before Kindred has asked for it.
func seasonsMissingCabins(app core.App, now time.Time) ([]missingCabins, error) {
	seasons := []missingCabins{}
	err := app.DB().NewQuery(`
		WITH enrolled AS (
			SELECT s.year, s.id AS session, a.person_id AS camper, EXISTS (
				SELECT 1 FROM bunk_assignments b
				WHERE b.year = a.year AND b.person = a.person AND b.session = a.session
			) AS placed
			FROM camp_sessions s
			JOIN attendees a ON a.session = s.id AND a.year = s.year
			WHERE s.session_type IN ('` + sessionTypeMain + `', '` + sessionTypeEmbedded + `', 'ag')
			  AND s.` + retiredAtField + ` = '' AND s.` + RunningFilter + ` AND a.` + retiredAtField + ` = '' AND a.status_id = 2
			  AND s.start_date != '' AND substr(s.start_date, 1, 10) < {:day}
		), short AS (
			SELECT session FROM enrolled GROUP BY session HAVING SUM(placed) * 10 < COUNT(*) * 9
		)
		SELECT year, COUNT(DISTINCT session) AS sessions, COUNT(DISTINCT camper) AS campers,
			COUNT(DISTINCT CASE WHEN placed = 0 THEN camper END) AS without_cabin,
			MAX(placed) = 0 AS none_placed
		FROM enrolled WHERE session IN (SELECT session FROM short)
		GROUP BY year ORDER BY year DESC`).
		Bind(dbx.Params{"day": now.Add(-nightlyWindowEnd).In(campLocation()).Format("2006-01-02")}).All(&seasons)
	if err != nil {
		return nil, fmt.Errorf("reading which summer sessions have no cabins: %w", err)
	}
	return seasons, nil
}

// handleMissingCabins answers Manage > Sync's line under Assignments.
func handleMissingCabins(e *core.RequestEvent) error {
	seasons, err := seasonsMissingCabins(e.App, nowFn())
	if err != nil {
		slog.Error("missing cabins endpoint failed", "err", err)
		return e.JSON(http.StatusInternalServerError, map[string]string{"error": "the cabin check could not run"})
	}
	return e.JSON(http.StatusOK, map[string]any{"seasons": seasons})
}
