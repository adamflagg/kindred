package sync

import (
	"fmt"
	"log/slog"
	"slices"
)

// A parent's Women's or Men's Weekend answers do not mark their family's Family
// Camp card (owner ruling, 2026-12-23).
//
// The adult form is one form for two programs. An adult-weekend guest fills it
// in, and from 2027 so does an Adult Reg adult, who IS at Family Camp. The
// answer hangs off the person and names neither, so the person's registrations
// decide which one it was for. The guest's own card is not touched: it reads
// the person's answers directly (api/services/adult_need_answers.py).

// adultFormQuestions are the adult form's housing questions and the free text
// that explains them, by the names processRegistrations and processMedical route
// on. "Accomodation-Explain" is accommodationExplainFieldNames' one-m successor.
var adultFormQuestions = []string{
	"Housing Accomodation",
	fieldAdultBathroom,
	fieldAdultCPAP,
	fieldAdultInfant,
	fieldAdultOptOut,
	"Accommodation-Explain",
	"Accomodation-Explain",
	"Bathroom-Yes",
}

// loadAdultWeekendGuests returns the persons (PB ids) whose adult form was for an
// adult weekend: registered for one, in any status, and not themselves enrolled
// in Family Camp. Someone enrolled in both filled in one form for both, so their
// answers still count for the family.
func (s *FamilyCampDerivedSync) loadAdultWeekendGuests(year int) (map[string]bool, error) {
	adultWeekends, err := LoadSessionWindows(s.App, year, []string{sessionTypeAdult})
	if err != nil {
		return nil, fmt.Errorf("loading adult weekends for %d: %w", year, err)
	}
	familyCamp, err := LoadSessionWindows(s.App, year, familyCampSessionTypes)
	if err != nil {
		return nil, fmt.Errorf("loading Family Camp sessions for %d: %w", year, err)
	}
	attendees, err := findAllRecords(s.App, "attendees", liveRowsFilter(fmt.Sprintf("year = %d", year)))
	if err != nil {
		return nil, err
	}

	guests := make(map[string]bool)
	atFamilyCamp := make(map[string]bool)
	for _, attendee := range attendees {
		person, session := attendee.GetString("person"), attendee.GetString("session")
		if _, ok := adultWeekends[session]; ok {
			guests[person] = true
		}
		if _, ok := familyCamp[session]; ok && attendee.GetInt("status_id") == statusIDActiveEnrolled {
			atFamilyCamp[person] = true
		}
	}
	for person := range atFamilyCamp {
		delete(guests, person)
	}
	return guests, nil
}

// dropAdultWeekendAnswers removes the adult-form answers those guests gave. Done
// once, before the rows are built, so a flag and the words that explain it
// cannot disagree. Their answers to any other question stay.
//
// Only for a household with a Family Camp registration in some status, which is
// what familyCampStatus holds. The others have no card, and emptying their rows
// would sweep them for nothing.
func dropAdultWeekendAnswers(
	values []customValueEntry, guests map[string]bool, familyCampStatus map[string]string,
) []customValueEntry {
	kept := make([]customValueEntry, 0, len(values))
	for _, v := range values {
		_, hasCard := familyCampStatus[v.householdPBID]
		if hasCard && guests[v.personPBID] && slices.Contains(adultFormQuestions, v.fieldName) {
			continue
		}
		kept = append(kept, v)
	}
	if dropped := len(values) - len(kept); dropped > 0 {
		// The count only: these are answers about people's health.
		slog.Info("Left adult weekend answers off the Family Camp rows", "answers", dropped)
	}
	return kept
}
