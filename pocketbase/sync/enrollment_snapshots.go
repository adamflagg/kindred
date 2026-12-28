package sync

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// EnrollmentSnapshotsSync captures daily enrollment counts per session.
// This is a Transform phase job: reads PocketBase, writes PocketBase, no CampMinder API calls.
type EnrollmentSnapshotsSync struct {
	App    core.App
	Year   int
	DryRun bool
	Debug  bool
	Stats  Stats
}

// NewEnrollmentSnapshotsSync creates a new enrollment snapshots sync service
func NewEnrollmentSnapshotsSync(app core.App) *EnrollmentSnapshotsSync {
	return &EnrollmentSnapshotsSync{
		App: app,
	}
}

// GetStats returns the current stats
func (s *EnrollmentSnapshotsSync) GetStats() Stats {
	return s.Stats
}

// SetDebug enables or disables debug logging
func (s *EnrollmentSnapshotsSync) SetDebug(debug bool) {
	s.Debug = debug
}

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2334) so a
// unified sync run with dry_run=true reaches the DryRun field that this service's
// Sync() already checks before it writes.
func (s *EnrollmentSnapshotsSync) SetDryRun(dryRun bool) {
	s.DryRun = dryRun
}

// SetYear sets the year for this sync service
func (s *EnrollmentSnapshotsSync) SetYear(year int) {
	s.Year = year
}

// countByGender counts male and female attendees using a person gender map.
// Persons with gender other than "M" or "F" (or missing from the map) are excluded.
func countByGender(records []*core.Record, personGenderMap map[int]string) (male, female int) {
	for _, r := range records {
		pid := 0
		if v, ok := r.Get("person_id").(float64); ok {
			pid = int(v)
		}
		if pid == 0 {
			continue
		}
		switch personGenderMap[pid] {
		case "M":
			male++
		case "F":
			female++
		}
	}
	return male, female
}

// buildPersonGenderMap queries all persons for the year and returns a map of cm_id → gender.
func buildPersonGenderMap(app core.App, year int) (map[int]string, error) {
	filter := fmt.Sprintf("year = %d", year)
	persons, err := app.FindRecordsByFilter("persons", filter, "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading persons for gender map: %w", err)
	}

	genderMap := make(map[int]string, len(persons))
	for _, p := range persons {
		cmID := 0
		if v, ok := p.Get("cm_id").(float64); ok {
			cmID = int(v)
		}
		if cmID == 0 {
			continue
		}
		if g := p.GetString("gender"); g != "" {
			genderMap[cmID] = g
		}
	}
	return genderMap, nil
}

// Sync executes the enrollment snapshot capture
func (s *EnrollmentSnapshotsSync) Sync(ctx context.Context) error {
	s.Stats = Stats{}

	// Determine year
	year := s.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			return fmt.Errorf("year resolution failed: %w", err)
		}
	}

	slog.Info("Starting enrollment snapshots",
		"year", year,
		"dry_run", s.DryRun,
	)

	// Get current UTC timestamp for the snapshot (no midnight truncation)
	now := time.Now().UTC()
	snapshotDateStr := now.Format("2006-01-02 15:04:05.000Z")

	// Fetch all live sessions for the year. A retired session (OD-08) is kept only because
	// something references it; a nightly zero snapshot would draw a live line for it.
	sessionFilter := liveRowsFilter(fmt.Sprintf(
		"year = %d && (session_type = 'main' || session_type = 'embedded' || session_type = 'ag')", year))
	sessions, err := s.App.FindRecordsByFilter("camp_sessions", sessionFilter, "", 0, 0)
	if err != nil {
		return fmt.Errorf("loading sessions: %w", err)
	}

	if len(sessions) == 0 {
		slog.Info("No sessions found for year", "year", year)
		return nil
	}

	slog.Info("Found sessions for enrollment snapshots", "count", len(sessions), "year", year)

	// Build person gender map for gender counting
	personGenderMap, genderErr := buildPersonGenderMap(s.App, year)
	if genderErr != nil {
		// The totals are right without it, and tomorrow cannot count today's, so they are kept.
		slog.Error("Could not build person gender map, gender counts are not written", "error", genderErr)
		s.Stats.Errors++
	}

	// Get the enrollment_snapshots collection
	col, err := s.App.FindCollectionByNameOrId("enrollment_snapshots")
	if err != nil {
		return fmt.Errorf("finding enrollment_snapshots collection: %w", err)
	}

	for _, session := range sessions {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		sessionPBID := session.Id
		sessionCMID := 0
		if cmID, ok := session.Get("cm_id").(float64); ok {
			sessionCMID = int(cmID)
		}
		if sessionCMID == 0 {
			continue
		}

		// Count enrolled: status_id = 2
		sessionParam := dbx.Params{"session": sessionPBID}
		// NG-02: a retired enrollment (retired_at set) counts nowhere, exactly as a deleted one did.
		enrolledFilter := liveRowsFilter(fmt.Sprintf("year = %d && session = {:session} && status_id = 2", year))
		enrolledRecords, err := s.App.FindRecordsByFilter("attendees", enrolledFilter, "", 0, 0, sessionParam)
		if err != nil {
			slog.Error("Error counting enrolled attendees", "session", sessionCMID, "error", err)
			s.Stats.Errors++
			continue
		}
		enrolledCount := len(enrolledRecords)

		// Count waitlisted
		waitlistedFilter := liveRowsFilter(fmt.Sprintf("year = %d && session = {:session} && status = 'waitlisted'", year))
		waitlistedRecords, err := s.App.FindRecordsByFilter("attendees", waitlistedFilter, "", 0, 0, sessionParam)
		if err != nil {
			slog.Error("Error counting waitlisted attendees", "session", sessionCMID, "error", err)
			s.Stats.Errors++
			continue
		}
		waitlistedCount := len(waitlistedRecords)

		// Count cancelled
		cancelledFilter := liveRowsFilter(fmt.Sprintf("year = %d && session = {:session} && status = 'cancelled'", year))
		cancelledRecords, err := s.App.FindRecordsByFilter("attendees", cancelledFilter, "", 0, 0, sessionParam)
		if err != nil {
			slog.Error("Error counting cancelled attendees", "session", sessionCMID, "error", err)
			s.Stats.Errors++
			continue
		}
		cancelledCount := len(cancelledRecords)

		// Count by gender using already-fetched record slices
		enrolledMale, enrolledFemale := countByGender(enrolledRecords, personGenderMap)
		waitlistedMale, waitlistedFemale := countByGender(waitlistedRecords, personGenderMap)
		cancelledMale, cancelledFemale := countByGender(cancelledRecords, personGenderMap)

		if s.Debug {
			slog.Info("Enrollment counts",
				"session_cm_id", sessionCMID,
				"enrolled", enrolledCount,
				"waitlisted", waitlistedCount,
				"cancelled", cancelledCount,
				"enrolled_m", enrolledMale,
				"enrolled_f", enrolledFemale,
			)
		}

		if s.DryRun {
			s.Stats.Created++
			continue
		}

		// Upsert: match on date portion of snapshot_datetime + session + year
		datePrefix := now.Format("2006-01-02")
		existingFilter := fmt.Sprintf(
			"snapshot_datetime ~ {:datePrefix} && session_cm_id = %d && year = %d",
			sessionCMID, year,
		)
		var record *core.Record
		// sql.ErrNoRows means no match: nil existing, so create a new record. Any other error says
		// nothing about whether there is one, and a second row for the day would be stored beside it.
		existing, err := s.App.FindFirstRecordByFilter("enrollment_snapshots", existingFilter,
			dbx.Params{"datePrefix": datePrefix})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			slog.Error("Error looking up today's enrollment snapshot", "session_cm_id", sessionCMID, "error", err)
			s.Stats.Errors++
			continue
		}
		if existing != nil {
			record = existing
		} else {
			record = core.NewRecord(col)
		}

		record.Set("snapshot_datetime", snapshotDateStr)
		record.Set("year", year)
		record.Set("session_cm_id", sessionCMID)
		record.Set("session", sessionPBID)
		record.Set("enrolled_count", enrolledCount)
		record.Set("waitlisted_count", waitlistedCount)
		record.Set("cancelled_count", cancelledCount)
		if genderErr == nil { // else the counts an earlier run of the day stored stay
			record.Set("enrolled_male_count", enrolledMale)
			record.Set("enrolled_female_count", enrolledFemale)
			record.Set("waitlisted_male_count", waitlistedMale)
			record.Set("waitlisted_female_count", waitlistedFemale)
			record.Set("cancelled_male_count", cancelledMale)
			record.Set("cancelled_female_count", cancelledFemale)
		}

		if err := s.App.Save(record); err != nil {
			slog.Error("Error saving enrollment snapshot",
				"session_cm_id", sessionCMID,
				"error", err,
			)
			s.Stats.Errors++
			continue
		}
		if existing != nil {
			s.Stats.Updated++
		} else {
			s.Stats.Created++
		}
	}

	slog.Info("Enrollment snapshots completed",
		"year", year,
		"created", s.Stats.Created,
		"updated", s.Stats.Updated,
		"skipped", s.Stats.Skipped,
		"errors", s.Stats.Errors,
	)

	return nil
}
