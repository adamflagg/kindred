package sync

import (
	"context"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
)

// Closed-season create-only (NOD-DB-6 follow-up, closed_season_create_only.go): on a run of a
// closed season, the custom-values jobs and every job built from them create a missing row but
// never update a stored one, and count each update they left out (Stats.WouldUpdate).

// TestClosedSeasonCreateOnlySet pins the set: the custom-values jobs and the jobs built from
// them. CampMinder sources, ledgers and Kindred's own output stay out, and so does every job of
// the weekly all-seasons re-sync, which converges closed seasons on CampMinder by design
// (decision 42).
func TestClosedSeasonCreateOnlySet(t *testing.T) {
	t.Parallel()
	want := []string{
		serviceNamePersonCustomValues, serviceNameHouseholdCustomValues,
		serviceNameFamilyCampDerived, serviceNameFinancialAidApplications,
		"household_demographics", "camper_dietary", "camper_transportation", "quest_registrations",
		"lodging_assignments", "staff_skills", "staff_applications", "staff_vehicle_info",
	}
	got := slices.Sorted(slices.Values(closedSeasonCreateOnlyJobs))
	if !slices.Equal(got, slices.Sorted(slices.Values(want))) {
		t.Errorf("closedSeasonCreateOnlyJobs = %v, want %v", got, slices.Sorted(slices.Values(want)))
	}
	for _, job := range closedSeasonCreateOnlyJobs {
		if slices.Contains(allSeasonsResyncJobs, job) {
			t.Errorf("%s is in the all-seasons re-sync; that pass updates closed seasons by design", job)
		}
		if !slices.ContainsFunc(syncJobMeta, func(m JobMeta) bool { return m.ID == job }) {
			t.Errorf("%s is not a registry job", job)
		}
	}
}

// TestClosedSeasonCreateOnlyReachesTheRealInstances: every real season instance of a job in the
// set takes the run wrappers' switch, the scoped family-camp custom-values variants included,
// except family_camp_derived and financial_aid_applications, which decide it in their own Sync
// from their year (#3457). A service that cannot take the switch would be skipped silently.
func TestClosedSeasonCreateOnlyReachesTheRealInstances(t *testing.T) {
	t.Parallel()
	checked := 0
	for id, svc := range NewOrchestrator(nil).servicesForYear(2019, false) {
		base := JobBase(id)
		if !slices.Contains(closedSeasonCreateOnlyJobs, base) ||
			base == serviceNameFamilyCampDerived || base == serviceNameFinancialAidApplications {
			continue
		}
		checked++
		if _, ok := svc.(closedSeasonRunner); !ok {
			t.Errorf("%s (%T) cannot be switched to a closed-season run", id, svc)
		}
	}
	// Eight derived jobs, the two custom-values jobs and their two scoped variants.
	if checked != 12 {
		t.Errorf("checked %d instances, want 12", checked)
	}
}

// closedRunRecorder is a recorder that remembers whether the run wrappers had switched it to a
// closed-season run while it synced, and whether the switch was off again afterwards.
type closedRunRecorder struct {
	yearRecorder
	mu         sync.Mutex
	on         bool
	onWhileRan bool
}

func (r *closedRunRecorder) setClosedSeasonRun(on bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.on = on
}

func (r *closedRunRecorder) Sync(ctx context.Context) error {
	r.mu.Lock()
	r.onWhileRan = r.on
	r.mu.Unlock()
	return r.yearRecorder.Sync(ctx)
}

func (r *closedRunRecorder) state() (onWhileRan, onAfter bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.onWhileRan, r.on
}

// TestRunWrappersSwitchAClosedSeasonsCreateOnlyJobs: whichever route runs a job of the set for a
// closed year -- a Manage > Sync card (RunSingleSyncWithService), Run Phase on the registered
// instance (runSyncAndWait), a full replay or a named single job (RunSyncWithOptions) -- the job
// runs switched, and the switch is off again when it ends. An open season, and a job outside the
// set, are never switched.
func TestRunWrappersSwitchAClosedSeasonsCreateOnlyJobs(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover) // primary 2027: 2027 and 2026 are synced, 2025 and older closed
	client := newTestCampMinderClient(t, 2027)

	for _, tc := range []struct {
		name   string
		job    string
		year   int
		route  string
		closed bool
	}{
		{"card, closed year", "camper_dietary", 2019, "card", true},
		{"card, 2025 is closed", "household_demographics", 2025, "card", true},
		{"card, N-1", "camper_dietary", 2026, "card", false},
		{"card, primary", "camper_dietary", 2027, "card", false},
		{"card, job outside the set", "normalize_geographic", 2019, "card", false},
		{"run phase, closed year", "quest_registrations", 2019, "phase", true},
		{"run phase, N-1", "quest_registrations", 2026, "phase", false},
		{"named single job, closed year", "lodging_assignments", 2019, "replay", true},
		{"named custom values, closed year", serviceNamePersonCustomValues, 2019, "replay", true},
		{"named single job, N-1", "lodging_assignments", 2026, "replay", false},
		{"named job outside the set", "aid_postings", 2019, "replay", false},
	} {
		runInBubble(t, func(t *testing.T) {
			o, rec := newRecordingOrchestrator(t, nil, client, tc.job)
			svc := &closedRunRecorder{yearRecorder: yearRecorder{id: tc.job, year: tc.year, rec: rec}}
			origin := newBatch(triggerManual).forYear(tc.year)
			switch tc.route {
			case "card":
				if err := o.RunSingleSyncWithService(context.Background(), tc.job, svc, origin); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
			case "phase":
				o.RegisterService(tc.job, svc)
				if err := o.runSyncAndWait(context.Background(), tc.job, origin); err != nil {
					t.Fatal(err)
				}
			case "replay":
				o.yearServicesFn = func(int, bool) map[string]Service { return map[string]Service{tc.job: svc} }
				opts := Options{Year: tc.year, IncludeCustomValues: true, Services: []string{tc.job}}
				if err := o.RunSyncWithOptions(context.Background(), opts); err != nil {
					t.Fatal(err)
				}
			}
			if !rec.Ran(tc.job, tc.year) {
				t.Fatalf("%s: %s never ran: %v", tc.name, tc.job, rec.Runs())
			}
			onWhileRan, onAfter := svc.state()
			if onWhileRan != tc.closed {
				t.Errorf("%s: switched while it ran = %v, want %v", tc.name, onWhileRan, tc.closed)
			}
			if onAfter {
				t.Errorf("%s: still switched after the run", tc.name)
			}
		})
	}
}
