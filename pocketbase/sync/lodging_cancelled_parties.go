package sync

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
)

// CampMinder's attendee statuses for a registration that was given up.
const (
	statusIDCancelled = 32
	statusIDWithdrawn = 256
)

// cancelledParties holds the households and people, by CampMinder id, whose every weekend
// registration of the season is cancelled or withdrawn.
//
// CampMinder keeps one cabin per household or person per season and does not empty it when they
// cancel, so the value comes back every night. Kindred ignores it (owner ruling 2026-12-26,
// kindred#2464). A waitlisted, applied or incomplete registration, or none at all, is not a
// cancellation: that cabin still gets its no_session note.
type cancelledParties struct {
	households map[int]bool
	persons    map[int]bool
}

// has reports whether the one party a cabin value belongs to has cancelled.
func (c *cancelledParties) has(householdCMID, personCMID int) bool {
	if householdCMID > 0 {
		return c.households[householdCMID]
	}
	return c.persons[personCMID]
}

// loadCancelledParties reads the season's weekend registrations. A person whose two household
// pointers differ counts for both (lodging_two_households.go), as they do for enrollment.
func loadCancelledParties(app core.App, year int) (cancelledParties, error) {
	out := cancelledParties{households: make(map[int]bool), persons: make(map[int]bool)}
	weekend, params := equalsAnyFilter("session.session_type",
		[]string{sessionTypeFamily, sessionTypeFamilyAdult, sessionTypeAdult})
	registrations, err := findAllRecords(app, "attendees",
		liveRowsFilter(fmt.Sprintf("year = %d && %s", year, weekend)), params)
	if err != nil {
		return out, fmt.Errorf("reading weekend registrations for %d: %w", year, err)
	}
	households, err := loadPersonHouseholds(app, year)
	if err != nil {
		return out, fmt.Errorf("reading the households of weekend registrations for %d: %w", year, err)
	}

	// One registration that still stands settles it for good, whatever order they come in.
	note := func(parties map[int]bool, cmID int, cancelled bool) {
		if cmID == 0 {
			return
		}
		sofar, seen := parties[cmID]
		parties[cmID] = cancelled && (sofar || !seen)
	}
	for _, r := range registrations {
		status := r.GetInt("status_id")
		cancelled := status == statusIDCancelled || status == statusIDWithdrawn
		person := r.GetInt("person_id")
		note(out.persons, person, cancelled)
		hh := households[person]
		note(out.households, hh.Typed, cancelled)
		if hh.Card != hh.Typed {
			note(out.households, hh.Card, cancelled)
		}
	}
	return out, nil
}
