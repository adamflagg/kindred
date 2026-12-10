package sync

import (
	"log/slog"
	"slices"
)

// A historical replay (POST /api/custom/sync/run for a year outside the synced pair N, N-1)
// keeps every session group, session, person and household it would otherwise sweep -- except in
// a CLOSED season, where sessions, persons and households follow the rule the weekly all-seasons
// re-sync applies (all_seasons_resync.go): an orphan nothing references is retired, a referenced
// one kept, nothing deleted. Only session groups are kept there.
//
// A replay re-fetches one old season from CampMinder, and CampMinder's answer for an old season
// is not what Kindred stored when that season was live: people merged since, records purged,
// staff-only people the feed no longer returns, sessions renamed or removed. Each of those reads
// as an orphan, and the delete cascades into history a replay never rebuilds. A camp_sessions
// row takes that season's bunk_assignments, bunk_plans and lodging rows with it; a persons row
// its bunk_assignments, financial_aid_applications, household_demographics,
// original_bunk_requests and person_custom_values; a households row its family_camp_* rows and
// household_demographics. So on a replay those sweeps delete nothing and log how many rows they
// kept.
//
// A CLOSED season (isClosedSeason: older than the synced pair N, N-1) keeps more (owner ruling
// NOD-DB-6 = A): the custom-values sweeps (person_custom_values, household_custom_values and their
// scoped family-camp variants), family_camp_derived's three sweeps (adults, registrations,
// medical) and financial_aid_applications' sweep keep and count too. CampMinder no longer returns
// some of an old season's answers, so a re-read swept those answer rows, and the derived rows
// rebuilt from them went next: that is how five second-adult family_camp_adults rows for
// 2017-2019 were lost on the 2026-10-16 replay. financial_aid_applications derives from the
// stored FA- answers just as family_camp_derived derives from the stored Family Camp ones, so it
// keeps with its input. A full replay and a named single job (?service=X&year=<closed>) both
// reach this through RunSyncWithOptions. family_camp_derived and financial_aid_applications also
// decide it themselves from the year each Sync runs for (closedSeason), because their own
// Manage > Sync cards and Run Phase transform accept a closed year and run an instance no replay
// switched. The custom-values jobs decide it when their instance is built: a staff run queued for
// N-1 that starts after the Oct 15 rollover goes through seasonInstance, which switches it the
// same way, and every other route refuses a year outside N, N-1 at its start. The run wrappers
// also switch each custom-values job when it starts (closed_season_create_only.go), so the one
// window left (owner ruling, accepted) is a single job of N-1 that STARTS before the Oct 15
// rollover and is still sweeping after it: it sweeps, because its decision was made at its
// start. The open seasons still delete.
//
// A closed season's household_demographics, camper_dietary, camper_transportation and
// quest_registrations sweeps keep and count too. They are built from the same custom values, and
// the run wrappers switch them per job (closedSeasonRunner in closed_season_create_only.go, which
// also makes every job built from custom values create but never update on a closed season).
// The guard against a collapsed computed set still refuses on those kept paths.
//
// Every other sweep runs as normal. The attendees sweep must: a stale enrollment (a person
// CampMinder merged into another) would otherwise count twice. The other derived jobs' sweeps
// judge a row by whether this run recomputed it from the stored tables; with persons and
// households kept, none of them deletes a row only because its person or household is gone.
//
// The flag is run-scoped: RunSyncWithOptions sets it on the season instances a replay builds
// (replayOverrides), which are never registered and are dropped when the run ends, so the
// registered instances the nightly and the hourly run use are never touched.

// replayKeepOrphanJobs are the jobs whose sweeps keep every row on a historical replay of a season
// that is not closed (one past the primary). persons owns two sweeps: the persons one
// (BaseSyncService) and the households one (deleteHouseholdOrphans).
var replayKeepOrphanJobs = []string{"session_groups", "sessions", "persons"}

// closedReplayKeepOrphanJobs are the jobs whose sweeps keep every row on a replay of a CLOSED
// season: exactly the all-seasons re-sync's keep set (allSeasonsResyncJobs minus
// allSeasonsSweepingJobs, pinned by TestReplayKeepSetMatchesTheAllSeasonsResync). sessions and
// persons sweep by the closed-season rule -- retire what nothing references, keep the rest, delete
// nothing -- so a dry-run replay of a closed season lists, with ids, what Saturday's pass would
// retire.
var closedReplayKeepOrphanJobs = []string{"session_groups"}

// closedSeasonKeepOrphanJobs are the jobs whose sweeps ALSO keep every row on a run of a closed
// season (NOD-DB-6 = A, above), matched by JobBase so the scoped custom-values variants are
// covered. This set deliberately goes past the all-seasons re-sync's keep set: that pass runs
// none of these jobs, so it is unaffected (TestClosedSeasonKeepSetStaysOutOfTheAllSeasonsResync).
var closedSeasonKeepOrphanJobs = []string{
	serviceNamePersonCustomValues,
	serviceNameHouseholdCustomValues,
	serviceNameFamilyCampDerived,
	serviceNameFinancialAidApplications,
}

// replayOrphanKeeper is a service whose sweeps a historical replay can switch to keep-and-count.
type replayOrphanKeeper interface {
	keepOrphansForReplay()
}

// keepOrphansForReplay makes every sweep this service owns keep its rows for the run, and count
// them: the read-only scan still runs, so the log says how many rows the replay kept.
func (b *BaseSyncService) keepOrphansForReplay() {
	b.keepOrphans = true
	b.countKeptOrphans = true
}

// keepReplayOrphans switches the replay's own instance of each replayKeepOrphanJobs job to keep
// its orphans, and, when closed (the run's season is closed: isClosedSeason), each
// closedSeasonKeepOrphanJobs job too. overrides are the season instances replayOverrides built
// for this run; a job with no instance there runs its registered one, which is left alone.
func keepReplayOrphans(overrides map[string]Service, closed bool) {
	for job, svc := range overrides {
		keepSet := replayKeepOrphanJobs
		if closed {
			keepSet = closedReplayKeepOrphanJobs
		}
		keep := slices.Contains(keepSet, job) ||
			(closed && slices.Contains(closedSeasonKeepOrphanJobs, JobBase(job)))
		if !keep {
			continue
		}
		if k, ok := svc.(replayOrphanKeeper); ok {
			k.keepOrphansForReplay()
		}
	}
}

// logReplayKeptOrphans logs a sweep a historical replay kept, with the number of rows it would
// have deleted. A failed sync's processed set is incomplete, so its count would overstate; that
// case says it kept the rows without counting them.
func logReplayKeptOrphans(entityName string, syncSuccessful bool, orphans func() (int, error)) {
	if !syncSuccessful {
		slog.Info("Keeping orphans on a historical or closed-season run: the sync failed, so they are not counted",
			"entity", entityName)
		return
	}
	n, err := orphans()
	if err != nil {
		slog.Warn("Keeping orphans on a historical or closed-season run: they could not be counted",
			"entity", entityName, "error", err)
		return
	}
	slog.Info("Keeping orphans on a historical or closed-season run: deleting none",
		"entity", entityName, "kept", n)
}
