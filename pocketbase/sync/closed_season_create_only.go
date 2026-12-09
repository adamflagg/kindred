package sync

import (
	"log/slog"
	"slices"

	"github.com/pocketbase/pocketbase/core"
)

// Closed-season create-only (NOD-DB-6 follow-up, owner rulings 2026-12-08).
//
// CampMinder answers a closed season's custom-value questions with present-day values, and no
// longer returns some old answers at all (closed_season_freeze.go explains the household half of
// the same problem). A re-read of a closed season (isClosedSeason: older than the synced pair N,
// N-1) used to write those present-day answers over the stored ones, and every job built from the
// answers then rewrote its own rows to match. So on a run of a closed season the custom-values
// jobs and every job built from them (closedSeasonCreateOnlyJobs):
//   - create a row that is missing, as before. Two prod tasks depend on it: re-reading an old
//     season's aid-form rows that a parsing fix now keeps, and filling an old season's cabins;
//   - never update a stored row. Each update left out is counted on Stats.WouldUpdate and logged
//     (logClosedSeasonUpdatesLeft), and a dry run reports the same count, so an operator sees
//     what the run would have changed before running it;
//   - keep and count what their sweeps would delete: closedSeasonKeepOrphanJobs (replay_orphans.go)
//     for the custom values, family_camp_derived and financial_aid_applications, and the
//     closedSeasonRunner switch below for household_demographics, camper_dietary,
//     camper_transportation and quest_registrations. lodging_assignments already sweeps only the
//     synced seasons (sweepSeasons), and staff_skills, staff_applications and staff_vehicle_info
//     have no sweep (OD-05 = B).
//
// Where it is decided: in the two run wrappers (startSingleSync and RunSingleSyncWithService),
// from the year the run is filed under (runOrigin.year), when the job starts. Every route that
// runs one of these jobs for a closed year goes through one of them: a full replay and a named
// single job (RunSyncWithOptions), a staff run queued for N-1 that starts after the Oct 15
// rollover (seasonInstance), a Manage > Sync card, and Run Phase transform, which runs the
// registered instance (the switch is turned off again before the run's slot is freed).
// family_camp_derived and financial_aid_applications decide it in their own Sync from the year
// they run for, as #3457 made them decide their sweeps, so they take no switch. One window is
// left: a single job that starts before the rollover and is still writing after it. A lodging
// queue replay (newReplayScope, when staff tick a closed season's row resolved) is NOT
// create-only: it reads only stored values and the alias registry, never CampMinder, so a
// placement it moves is staff applying a registry correction. That is the one way to correct an
// old season's cabin; the season's next sync then finds the stored placement matching.
//
// What still writes on a closed season, deliberately: history and bookkeeping, never a stored
// answer or a row built from one. financial_aid_applications reconciles its registration-ask
// history and fires the intake trigger (the aid intake skips a closed season itself);
// lodging_assignments flushes its work queue and mapping status and appends history for a
// placement it creates. A placement left as stored still counts as placed, so the queue can close
// a row it answers: on a closed season the stored placement is the answer. When an Adult Reg
// adult's cabin value now resolves (through the current registry) to a different unit than their
// family's placement kept as stored, the person grain records a cabin_conflict for the closed
// season, deliberately: the disagreement is real, and a queue replay that moves the family (the
// staff correction path above) is what clears it. A newly created custom value gets its first
// history row.
//
// What it leaves alone, deliberately:
//   - session_groups, sessions, attendees and persons: the weekly all-seasons re-sync exists to
//     converge closed seasons on CampMinder (decision 42); persons has its own freeze
//     (closed_season_freeze.go), and attendees retires rather than deletes (NG-02);
//   - bunks, bunk_plans, bunk_assignments, staff and financial_transactions: CampMinder's records
//     of the season itself, not present-day answers. A late correction to an old season's ledger
//     line is real;
//   - normalize_geographic: Kindred's own normalizer output (owner ruling). It follows persons,
//     which update anyway, and its custom-value input (the congregation answers) is itself
//     create-only on a closed season, so it cannot take a present-day answer from there;
//   - aid_postings, enrollment_snapshots and stranded_assignment_cleanup: Kindred's own output,
//     built from the tables above.
//
// Nothing scheduled reaches it. The nightly, the hourly run and the weekly custom-values cron run
// only N and N-1, and the all-seasons re-sync runs none of these jobs, so no number staff read
// stops updating: only a replay or a named run of a closed season is create-only.

// closedSeasonCreateOnlyJobs are the jobs that create but never update on a run of a closed
// season, matched by JobBase so the scoped custom-values variants are covered.
var closedSeasonCreateOnlyJobs = []string{
	serviceNamePersonCustomValues,
	serviceNameHouseholdCustomValues,
	serviceNameFamilyCampDerived,
	serviceNameFinancialAidApplications,
	"household_demographics",
	"camper_dietary",
	"camper_transportation",
	"quest_registrations",
	"lodging_assignments",
	"staff_skills",
	"staff_applications",
	"staff_vehicle_info",
}

// closedSeasonRunner is a service the run wrappers switch to a closed-season run: it creates
// missing rows, leaves stored ones as they are (counting them), and keeps and counts what its
// sweep would delete.
type closedSeasonRunner interface {
	setClosedSeasonRun(on bool)
}

// closedSeasonRunnerFor is svc's closed-season switch when this run is filed under a closed
// season and job is in closedSeasonCreateOnlyJobs, nil otherwise. A run filed under no year
// (origin.year 0) is the primary's, which is never closed.
func closedSeasonRunnerFor(job string, origin runOrigin, svc Service) closedSeasonRunner {
	if origin.year <= 0 || !slices.Contains(closedSeasonCreateOnlyJobs, JobBase(job)) ||
		!isClosedSeason(origin.year, nowFn()) {
		return nil
	}
	r, _ := svc.(closedSeasonRunner)
	return r
}

// closedSeasonMode is the switch a derived job embeds to take closed-season runs.
type closedSeasonMode struct {
	// closedSeasonRun is set by the run wrappers for the length of a run of a closed season.
	closedSeasonRun bool
}

func (m *closedSeasonMode) setClosedSeasonRun(on bool) { m.closedSeasonRun = on }

// setClosedSeasonRun switches the custom-values jobs. A closed season's run also keeps and counts
// their sweeps (closedSeasonKeepOrphanJobs), which keepReplayOrphans has already switched on for
// a replay's instances; switching it here too covers a run that reaches the job after the
// rollover. Off clears all three: the instance is a season instance dropped after the run.
func (b *BaseSyncService) setClosedSeasonCreateOnly(on bool) {
	b.createOnly = on
	b.keepOrphans = on
	b.countKeptOrphans = on
}

func (s *PersonCustomFieldValuesSync) setClosedSeasonRun(on bool)    { s.setClosedSeasonCreateOnly(on) }
func (s *HouseholdCustomFieldValuesSync) setClosedSeasonRun(on bool) { s.setClosedSeasonCreateOnly(on) }

// logClosedSeasonUpdatesLeft reports a closed-season run's updates it left out: rows stored and
// computed (or returned by CampMinder) differently, kept as stored. Counts only.
func logClosedSeasonUpdatesLeft(entity string, year, wouldUpdate int) {
	slog.Info("Closed season: stored rows kept as they are, no updates",
		"entity", entity, "year", year, "would_update", wouldUpdate)
}

// countKeysMissingFrom counts the stored rows (keyed as the write path keys them) whose key this
// run's computed set does not hold: the rows a closed season's sweep would have deleted and kept.
func countKeysMissingFrom[V, C any](stored map[string]V, computed map[string]C) int {
	n := 0
	for key := range stored {
		if _, ok := computed[key]; !ok {
			n++
		}
	}
	return n
}

// recordDiffersFromStored reports whether any field set on rec since it was loaded now holds a
// different value than the stored one. For a job that sets every column on the loaded record and
// keeps no compare list of its own (quest_registrations).
func recordDiffersFromStored(rec *core.Record) bool {
	stored := rec.Original()
	for _, field := range rec.Collection().Fields {
		name := field.GetName()
		if !compareFieldEquals(stored.Get(name), rec.Get(name)) {
			return true
		}
	}
	return false
}
