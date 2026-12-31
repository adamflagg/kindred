// Package sync provides synchronization services between CampMinder and PocketBase
package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/camp/kindred/pocketbase/campminder"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// personsCollection is the PocketBase collection name for persons.
const personsCollection = "persons"

// householdsCollection is the PocketBase collection name for households.
// Households have no independent sync service — they are extracted from the
// persons response and written by PersonsSync in this file. This constant
// exists only for lodging_replay.go, which needs the collection name as a
// string.
const householdsCollection = "households"

// adultAgeCutoff mirrors frontend/src/utils/age.ts's ADULT_AGE (owner ruling
// 2026-09-22, raised from 18 to 21). CampMinder's yy.mm age format encodes
// months as two-digit hundredths (never exceeding .11), so a plain float
// comparison against a whole-number cutoff is always safe on either side --
// e.g. 20.11 and 21.05 both order correctly around 21.0. Keep the two
// constants in sync if the cutoff ever moves — see kindred#2777.
const adultAgeCutoff = 21.0

// PersonsSync handles syncing person records from CampMinder
type PersonsSync struct {
	BaseSyncService

	// Track data quality issues
	missingDataStats map[string]int
	skippedStaff     int

	// staffFetchFailed records that this run could not read the CampMinder staff
	// feed, so its computed set is known-incomplete and the orphan sweep must not
	// run. Set from gatherPersonIDs, read by deleteOrphans. See kindred#2394.
	staffFetchFailed bool

	// Sub-entity stats for combined sync (households)
	// Note: person_tags removed - tags are now a multi-select relation on persons
	householdStats *Stats

	// The run's other writes outside its own persons upserts, each reported as a SubStats entry
	// (GetStats) so IsNoOp sees it (kindred#3197) without changing the persons counts staff read:
	// the household relations re-pointed on persons rows, the attendees.person back-fill, and
	// the Camperships households.aid_adults rewrite.
	householdRelationStats Stats
	attendeeRelationStats  Stats
	aidAdultsWriteStats    Stats
	// The households the orphan sweep retired. Not in the persons Updated count, which the toast
	// and Sync card read as persons (owner ruling 2026-12-09); Updated here is the retire count.
	householdsRetiredStats Stats

	freeze *closedSeasonFreeze
}

// The persons run's SubStats keys, as sync_runs.sub_stats records them.
const (
	subStatsHouseholds               = "households"
	subStatsPersonHouseholdRelations = "person_household_relations"
	subStatsAttendeePersonRelations  = "attendee_person_relations"
	subStatsAidHouseholdAdults       = "aid_household_adults"
	subStatsHouseholdsRetired        = "households_retired"
)

// personHouseholdIDs holds the CampMinder IDs for a person's households
// Used temporarily during sync to populate relation fields
type personHouseholdIDs struct {
	PrincipalID          int
	PrimaryChildhoodID   int
	AlternateChildhoodID int
}

// gatherPersonIDsResult holds person IDs and their camper status from gatherPersonIDs
type gatherPersonIDsResult struct {
	personIDs    []int        // All unique person IDs (from attendees + staff)
	camperIDsSet map[int]bool // IDs from attendees (true campers)
}

// NewPersonsSync creates a new persons sync service
func NewPersonsSync(app core.App, client *campminder.Client) *PersonsSync {
	return &PersonsSync{
		BaseSyncService:  NewBaseSyncService(app, client),
		missingDataStats: make(map[string]int),
	}
}

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2351). Declared
// explicitly rather than inherited by embedding BaseSyncService -- see that field's doc
// comment on BaseSyncService for why a promoted setter is not safe. Setting it also gates
// this file's own App.Save/App.Delete call sites (the person and household upserts, the
// attendee-relation backfill, the household-relation update, and deleteHouseholdOrphans), all of
// which are outside BaseSyncService's write sites.
func (s *PersonsSync) SetDryRun(dryRun bool) {
	s.DryRun = dryRun
}

// GetStats returns stats for this sync, including sub-entity stats for combined sync.
//
// households is reported whenever the run reached it, as before. The other four entries appear
// only when they wrote or failed something, so a quiet run records the same sub_stats it always
// has. None of them is folded into the top-level counts: those are what the persons toast and
// sync_runs' updated_count show, and a household or attendee row is not a person.
func (s *PersonsSync) GetStats() Stats {
	stats := s.Stats
	subs := make(map[string]Stats)
	if s.householdStats != nil {
		subs[subStatsHouseholds] = *s.householdStats
	}
	for _, sub := range []struct {
		name  string
		stats *Stats
	}{
		{subStatsPersonHouseholdRelations, &s.householdRelationStats},
		{subStatsAttendeePersonRelations, &s.attendeeRelationStats},
		{subStatsAidHouseholdAdults, &s.aidAdultsWriteStats},
		{subStatsHouseholdsRetired, &s.householdsRetiredStats},
	} {
		if !sub.stats.IsNoOp() {
			subs[sub.name] = *sub.stats
		}
	}
	if len(subs) > 0 {
		stats.SubStats = subs
	}
	return stats
}

// getPersonIDsFromAttendees gets unique person IDs from attendees for a specific year
func (s *PersonsSync) getPersonIDsFromAttendees(year int) ([]int, error) {
	// Query attendees for this year. NG-02: a retired enrollment asks CampMinder for nobody, as a
	// deleted one did not; the person is then swept like any other CampMinder stopped returning.
	filter := liveRowsFilter(fmt.Sprintf("year = %d", year))
	attendees, err := s.App.FindRecordsByFilter("attendees", filter, "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("querying attendees: %w", err)
	}

	// Extract unique person IDs
	personIDMap := make(map[int]bool)
	for _, attendee := range attendees {
		if cmPersonID, ok := attendee.Get("person_id").(float64); ok {
			personIDMap[int(cmPersonID)] = true
		}
	}

	// Convert map to slice
	personIDs := make([]int, 0, len(personIDMap))
	for id := range personIDMap {
		personIDs = append(personIDs, id)
	}

	return personIDs, nil
}

// Sync performs the combined persons/households synchronization
// This is a combined sync that fetches persons data once and populates both tables:
// 1. persons - Core person data with CamperDetails fields (tags as multi-select relation)
// 2. households - Deduplicated household records (shared across family members)
func (s *PersonsSync) Sync(ctx context.Context) error {
	s.LogSyncStart("persons (combined: persons + households)")
	s.Stats = Stats{}
	// Every sub-entity count is this run's alone: a run that returns early must not report the
	// households of the run before it.
	s.householdStats = nil
	s.householdRelationStats = Stats{}
	s.attendeeRelationStats = Stats{}
	s.aidAdultsWriteStats = Stats{}
	s.householdsRetiredStats = Stats{}
	s.SyncSuccessful = false
	s.staffFetchFailed = false
	s.freeze = nil
	s.ClearProcessedKeys()

	year := s.Client.GetSeasonID()

	// Gather person IDs from attendees and staff
	gatherResult, err := s.gatherPersonIDs(year)
	if err != nil {
		return err
	}
	if len(gatherResult.personIDs) == 0 {
		slog.Info("No attendees or staff found, skipping persons sync", "year", year)
		s.SyncSuccessful = true
		return nil
	}

	filter := fmt.Sprintf("year = %d", year)

	// Pre-load lookup data
	existingPersons, err := s.preloadExistingPersons(filter, year)
	if err != nil {
		return err
	}
	existingHouseholds, err := s.preloadExistingHouseholds(filter, year)
	if err != nil {
		return err
	}
	// A closed season keeps its family structure (closed_season_freeze.go); nil when open.
	s.freeze = s.seasonFreeze(year, existingPersons)
	tagDefsByName, err := s.preloadTagDefinitions()
	if err != nil {
		return err
	}
	divisionsByID, err := s.preloadDivisions()
	if err != nil {
		return err
	}

	// Process persons and collect household data
	processResult, err := s.processPersonBatches(
		ctx, gatherResult.personIDs, gatherResult.camperIDsSet, existingPersons, tagDefsByName, divisionsByID, year)
	if err != nil {
		return err
	}

	// Process households. A closed season may create only the households its new persons name.
	s.freeze.allowHouseholdsOfNewPersons(processResult.personHouseholdMap)
	// ...and leaves a stored household CampMinder names only as today's household to the sweep.
	s.freeze.leaveTodayOnlyHouseholdsToTheSweep(processResult.extractedHouseholds,
		processResult.processedHouseholdIDs, existingHouseholds)
	householdStats := s.processHouseholds(processResult.extractedHouseholds, existingHouseholds, year)

	// Reload households for relation updates
	householdsByID, reloadErr := s.preloadExistingHouseholds(filter, year)

	// Update relations and cleanup
	s.updateRelationsAndCleanup(year, householdsByID, processResult.personHouseholdMap,
		processResult.processedHouseholdIDs)
	if reloadErr != nil {
		// The rows are written, so the run goes on. Without the households no person was linked to
		// one: counted, so the run is failed. The next run links them.
		slog.Error("Failed to reload households for relation updates", "error", reloadErr)
		s.householdRelationStats.Errors++
	}

	// Camperships: name the aid cohort's households' adults (aid_adults.go). After the orphan
	// sweep, so no household it writes is about to go. Counted, not propagated, like the sweep:
	// the persons and households above are already saved and stay correct.
	s.runAidAdults(ctx, year, processResult)

	// Final reporting
	s.householdStats = &householdStats
	s.printDataQualitySummary()
	s.logSyncResults(householdStats)
	s.freeze.log()
	s.LogSyncComplete("Persons (combined)")

	if err := s.updateAttendeeRelations(year); err != nil {
		slog.Warn("Failed to update attendee relations", "error", err)
	}

	return nil
}

// gatherPersonIDs collects person IDs from both attendees and staff.
// Returns a result containing both the merged IDs and a set indicating which are campers (from attendees).
func (s *PersonsSync) gatherPersonIDs(year int) (*gatherPersonIDsResult, error) {
	attendeePersonIDs, err := s.getPersonIDsFromAttendees(year)
	if err != nil {
		return nil, fmt.Errorf("getting person IDs from attendees: %w", err)
	}

	// Build camper set from attendee IDs (before merging with staff)
	camperIDsSet := make(map[int]bool, len(attendeePersonIDs))
	for _, id := range attendeePersonIDs {
		camperIDsSet[id] = true
	}

	staffPersonIDs, err := s.getPersonIDsFromStaff()
	if err != nil {
		slog.Warn("Error getting staff person IDs, continuing with attendees only", "error", err)
		staffPersonIDs = nil
		// Set on the service here rather than returned and copied across by the
		// caller: one writer, one reader, and no assignment a later refactor can
		// drop without the compiler noticing. Sync clears it per run.
		s.staffFetchFailed = true
	}

	personIDs := s.mergePersonIDs(attendeePersonIDs, staffPersonIDs)
	slog.Info("Found unique persons",
		"attendees", len(attendeePersonIDs),
		"staff", len(staffPersonIDs),
		"total", len(personIDs),
		"year", year)

	return &gatherPersonIDsResult{
		personIDs:    personIDs,
		camperIDsSet: camperIDsSet,
	}, nil
}

// preloadExistingPersons loads existing person records indexed by cm_id.
func (s *PersonsSync) preloadExistingPersons(filter string, year int) (map[int]*core.Record, error) {
	result := make(map[int]*core.Record)
	records, err := s.App.FindRecordsByFilter("persons", filter, "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading existing persons: %w", err)
	}
	for _, record := range records {
		if cmID, ok := record.Get("cm_id").(float64); ok {
			result[int(cmID)] = record
		}
	}
	slog.Info("Loaded existing persons from database", "count", len(result), "year", year)
	return result, nil
}

// preloadExistingHouseholds loads existing household records indexed by cm_id.
func (s *PersonsSync) preloadExistingHouseholds(filter string, year int) (map[int]*core.Record, error) {
	result := make(map[int]*core.Record)
	records, err := s.App.FindRecordsByFilter("households", filter, "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading existing households: %w", err)
	}
	for _, record := range records {
		if cmID, ok := record.Get("cm_id").(float64); ok {
			result[int(cmID)] = record
		}
	}
	slog.Info("Loaded existing households from database", "count", len(result), "year", year)
	return result, nil
}

// preloadTagDefinitions loads tag definitions indexed by name.
func (s *PersonsSync) preloadTagDefinitions() (map[string]string, error) {
	result := make(map[string]string)
	tagDefs, err := s.App.FindRecordsByFilter("person_tag_defs", "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading person_tag_defs: %w", err)
	}
	for _, td := range tagDefs {
		if name, ok := td.Get("name").(string); ok && name != "" {
			result[name] = td.Id
		}
	}
	slog.Info("Loaded tag definitions for tags field", "count", len(result))
	return result, nil
}

// preloadDivisions loads division records indexed by cm_id.
func (s *PersonsSync) preloadDivisions() (map[int]string, error) {
	result := make(map[int]string)
	divisions, err := s.App.FindRecordsByFilter("divisions", "", "", 0, 0)
	if err != nil {
		return nil, fmt.Errorf("loading divisions: %w", err)
	}
	for _, div := range divisions {
		if cmID, ok := div.Get("cm_id").(float64); ok && cmID > 0 {
			result[int(cmID)] = div.Id
		}
	}
	slog.Info("Loaded divisions for division relation", "count", len(result))
	return result, nil
}

// personBatchResult holds results from processing person batches.
type personBatchResult struct {
	extractedHouseholds   map[int]map[string]any
	processedHouseholdIDs map[int]bool
	personHouseholdMap    map[int]personHouseholdIDs
	// relatives is each person's CampMinder Relatives, kept for the aid step (aid_adults.go).
	relatives map[int][]relativeRef
}

// processPersonBatches processes persons in batches and collects household data.
func (s *PersonsSync) processPersonBatches(
	ctx context.Context,
	personIDs []int,
	camperIDsSet map[int]bool,
	existingPersons map[int]*core.Record,
	tagDefsByName map[string]string,
	divisionsByID map[int]string,
	year int,
) (*personBatchResult, error) {
	result := &personBatchResult{
		extractedHouseholds:   make(map[int]map[string]any),
		processedHouseholdIDs: make(map[int]bool),
		personHouseholdMap:    make(map[int]personHouseholdIDs),
	}

	// Fetch everyone before writing anyone: a person's household is written after the last batch, so a
	// run that stopped at a refused one would leave the people before it without theirs. A batch may
	// still be more than one request: GetPersons splits what is too long for one address.
	batches := personBatches(personIDs)
	fetched := make([][]map[string]any, 0, len(batches))
	for i, batch := range batches {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		slog.Info("Fetching persons batch", "batch", i+1, "batches", len(batches), "total", len(personIDs))
		persons, err := s.Client.GetPersons(ctx, batch)
		if err != nil {
			return nil, fmt.Errorf("fetching persons batch: %w", err)
		}
		fetched = append(fetched, persons)
	}
	// The last look at ctx: from here on, stopping would leave people without their household too.
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	s.SyncSuccessful = len(fetched) > 0 && len(fetched[0]) > 0
	for i, persons := range fetched {
		s.recordNotReturned(batches[i], persons, camperIDsSet, year)
		s.processBatchPersons(persons, camperIDsSet, existingPersons, tagDefsByName, divisionsByID, year, result)
		fetched[i] = nil // written: free it before the next batch
	}

	slog.Info("Extracted unique households from persons", "count", len(result.extractedHouseholds))
	return result, nil
}

// personBatchSize is how many people one GetPersons call asks for.
const personBatchSize = 500

// personBatches cuts ids into GetPersons calls. A last batch that is too short for an answer with
// nobody to count as a failed request (campminder.FewestPeopleNeverAllGone) goes with the one before
// it, so only a list that short as a whole is ever believed to be all gone.
func personBatches(ids []int) [][]int {
	batches := slices.Collect(slices.Chunk(ids, personBatchSize))
	if last := len(batches) - 1; last > 0 && len(batches[last]) < campminder.FewestPeopleNeverAllGone {
		batches[last-1] = slices.Concat(batches[last-1], batches[last])
		batches = batches[:last]
	}
	return batches
}

// recordNotReturned warns about, and counts, every id in asked that CampMinder did not
// send back. Campers (ids from attendees) and staff-only ids are counted separately.
func (s *PersonsSync) recordNotReturned(asked []int, returned []map[string]any, camperIDsSet map[int]bool, year int) {
	got := make(map[int]bool, len(returned))
	for _, p := range returned {
		if id, ok := p["ID"].(float64); ok {
			got[int(id)] = true
		}
	}
	for _, id := range asked {
		if got[id] {
			continue
		}
		if camperIDsSet[id] {
			s.Stats.NotReturned++
		} else {
			s.Stats.NotReturnedStaff++
		}
		slog.Warn("Person id requested from CampMinder was not returned, so no persons row is written or refreshed",
			"personID", id,
			"isCamper", camperIDsSet[id],
			"year", year,
		)
	}
}

// processBatchPersons processes a batch of person records.
func (s *PersonsSync) processBatchPersons(
	persons []map[string]any,
	camperIDsSet map[int]bool,
	existingPersons map[int]*core.Record,
	tagDefsByName map[string]string,
	divisionsByID map[int]string,
	year int,
	result *personBatchResult,
) {
	for _, personData := range persons {
		// Determine if this person is a camper (from attendees) or staff-only
		personID, hasID := personData["ID"].(float64)
		isCamper := hasID && camperIDsSet[int(personID)]

		if err := s.processPerson(personData, isCamper, existingPersons, tagDefsByName, divisionsByID, year); err != nil {
			if errors.Is(err, errRejectedRecord) {
				slog.Warn("Rejected person", "error", err)
				s.Stats.Rejected++
			} else {
				slog.Error("Error processing person", "error", err)
				s.Stats.Errors++
			}
		}

		batchHouseholds := s.extractUniqueHouseholds([]map[string]any{personData})
		for _, household := range batchHouseholds {
			if id, ok := household["ID"].(float64); ok && id > 0 {
				result.extractedHouseholds[int(id)] = household
				result.processedHouseholdIDs[int(id)] = true
			}
		}

		if hasID {
			result.personHouseholdMap[int(personID)] = s.extractHouseholdIDsFromPerson(personData)
			if result.relatives == nil {
				result.relatives = make(map[int][]relativeRef)
			}
			result.relatives[int(personID)] = relativesOf(personData)
		}
	}
}

// processHouseholds processes all collected households.
func (s *PersonsSync) processHouseholds(
	households map[int]map[string]any,
	existingHouseholds map[int]*core.Record,
	year int,
) Stats {
	householdStats := Stats{}
	// billing_address JSON field removed - only discrete fields are compared
	compareFields := []string{
		"cm_id", "greeting", "mailing_title", "alternate_mailing_title",
		"billing_mailing_title", "household_phone",
		"billing_address1", "billing_address2", "billing_city", "billing_state",
		"billing_postal_code", "billing_country", retiredAtField,
	}

	for householdID, householdData := range households {
		// A closed season creates only the households new persons need (closed_season_freeze.go).
		if existingHouseholds[householdID] == nil && s.freeze.refusesNewHousehold(householdID) {
			continue
		}
		pbData, err := s.transformHouseholdToPB(householdData, year)
		if err != nil {
			slog.Error("Error transforming household", "id", householdID, "error", err)
			householdStats.Rejected++
			continue
		}
		// CampMinder returned this household, so the row is live: a retired one is un-retired by the
		// compare like any other changed field.
		pbData[retiredAtField] = ""

		// A closed season keeps an existing household's fields, filling only blanks.
		if existing := existingHouseholds[householdID]; existing != nil {
			s.freeze.keepHouseholdFields(existing, pbData, s.FieldEquals)
		}
		err = s.processHouseholdRecord(householdID, pbData, existingHouseholds, compareFields, &householdStats)
		if err != nil {
			slog.Error("Error processing household", "id", householdID, "error", err)
			householdStats.Errors++
		}
	}

	return householdStats
}

// updateRelationsAndCleanup handles relation updates and orphan deletion.
func (s *PersonsSync) updateRelationsAndCleanup(
	year int,
	householdsByID map[int]*core.Record,
	personHouseholdMap map[int]personHouseholdIDs,
	processedHouseholdIDs map[int]bool,
) {
	if err := s.updatePersonHouseholdRelations(year, householdsByID, personHouseholdMap); err != nil {
		slog.Warn("Failed to update person-household relations", "error", err)
	}

	// COUNT rather than propagate, decided deliberately per kindred#2347 rather
	// than left as the slog.Warn that reached nothing. This function has no error
	// return, and giving it one would abort the rest of Sync -- the household
	// stats, the data-quality summary and updateAttendeeRelations -- on a sweep
	// problem that has already left the data intact.
	//
	// One caveat, recorded so the next reader does not think it was overlooked:
	// deleteOrphans returns the collapse guard's REFUSAL as well as real query
	// failures, and the derived jobs (camper_dietary.go and its kind) do not count a
	// refusal: it is the guard working, not an infrastructure failure (kindred#2293).
	// That rests on the refusal already reaching the operator as the error
	// Sync() returns, which is true there and false here. So it is counted, and the
	// refusal's own message -- thresholds, ratio and hint -- is preserved in the
	// Error log line below; only the run's summary string generalises to
	// "N database operations failed".
	if err := s.deleteOrphans(year); err != nil {
		slog.Error("Failed to sweep orphaned persons", "error", err)
		s.Stats.Errors++
	}

	// deleteHouseholdOrphans has no guard, so its error is only ever a real query
	// failure; the caveat above does not apply to this one. It does not read SyncSuccessful either,
	// so an answer with nobody in it, which skips the persons sweep, has to skip this one here.
	if !s.SyncSuccessful {
		slog.Info("Skipping orphan deletion due to sync failure", "entity", "household")
	} else if err := s.deleteHouseholdOrphans(year, processedHouseholdIDs); err != nil {
		slog.Error("Failed to sweep orphaned households", "error", err)
		s.Stats.Errors++
	}

	// Not BaseSyncService.ForceWALCheckpoint: it reads only the persons Created/Updated, and a run
	// that only retired households or re-pointed links still wrote rows (kindred#3197).
	if s.walCheckpointNeeded() {
		if _, err := s.App.DB().NewQuery("PRAGMA wal_checkpoint(FULL)").Execute(); err != nil {
			slog.Warn("WAL checkpoint failed", "error", err)
		}
	}
}

// walCheckpointNeeded reports whether the run wrote anything, persons or any sub-entity, by the
// same write census the hourly no-op check reads (Stats.IsNoOp over GetStats).
func (s *PersonsSync) walCheckpointNeeded() bool {
	stats := s.GetStats()
	return !stats.IsNoOp()
}

// logSyncResults logs the final sync statistics.
//
//nolint:gocritic // hugeParam: Stats grew past 80B with ProdAuditWarnings; signature refactor out of scope for #1439
func (s *PersonsSync) logSyncResults(householdStats Stats) {
	slog.Info("Combined sync complete",
		"persons_created", s.Stats.Created,
		"persons_updated", s.Stats.Updated,
		"persons_skipped", s.Stats.Skipped,
		"persons_errors", s.Stats.Errors,
		"households_created", householdStats.Created,
		"households_updated", householdStats.Updated,
		"households_skipped", householdStats.Skipped,
		"households_errors", householdStats.Errors)
}

// processPerson processes a single person using pre-loaded existing persons
func (s *PersonsSync) processPerson(
	personData map[string]any,
	isCamper bool,
	existingPersons map[int]*core.Record,
	tagDefsByName map[string]string,
	divisionsByID map[int]string,
	year int,
) error {
	// Transform to PocketBase format
	pbData, err := s.transformPersonToPB(personData, year, isCamper)
	if err != nil {
		return err
	}

	// Skip if transformation returned nil (e.g., staff member)
	if pbData == nil {
		s.skippedStaff++
		s.Stats.Skipped++

		// ...but still track the key (kindred#2394). These are people the run
		// fetched from CampMinder ON PURPOSE -- getPersonIDsFromStaff pulls staff
		// person IDs in so staff.person can be populated -- who then get no row
		// because they have never been a camper. Returning here without tracking
		// left their stored row untracked, and the sweep reads untracked as
		// "CampMinder no longer returns this person" and deletes it. That is the
		// opposite of what the run observed: it saw them. It happened every night,
		// each delete blanking staff.person as it went.
		//
		// Skipped stays as it was, deliberately: no row was written, and that is
		// what Skipped counts. Skipped and orphaned are different facts, and this
		// branch only ever meant the first one.
		if personID, ok := personData["ID"].(float64); ok {
			s.TrackProcessedKey(int(personID), year)
			// Seen, so live: a row this person already has is un-retired, as the write path
			// below does for a camper.
			if existing := existingPersons[int(personID)]; existing != nil &&
				!existing.GetDateTime(retiredAtField).IsZero() && !s.DryRun {
				existing.Set(retiredAtField, "")
				if err := s.App.Save(existing); err != nil {
					return fmt.Errorf("un-retiring person %d: %w", int(personID), err)
				}
				s.Stats.Updated++
			}
		}
		return nil
	}

	// CampMinder returned this person, so the row is live: a retired one is un-retired by the
	// compare below like any other changed field.
	pbData[retiredAtField] = ""

	// Extract tags and populate multi-select relation field
	// Use year-filtered extraction to exclude future-year tags (e.g., "2026 Early Registration" on 2025 records)
	if tagIDs := s.extractTagIDsWithYearFilter(personData, tagDefsByName, year); tagIDs != nil {
		pbData["tags"] = tagIDs
	}

	// Resolve division relation from DivisionID in CamperDetails
	if divisionCMID, ok := pbData["division_cm_id"].(int); ok && divisionCMID > 0 {
		if divisionPBID, exists := divisionsByID[divisionCMID]; exists {
			pbData["division"] = divisionPBID
		}
	}
	// Remove temporary field
	delete(pbData, "division_cm_id")

	// Get person ID. Missing here is malformed upstream data, not an
	// infrastructure failure -- kindred#2292.
	personID, ok := personData["ID"].(float64)
	if !ok {
		return fmt.Errorf("%w: missing person ID", errRejectedRecord)
	}
	personIDInt := int(personID)

	// Check if person already exists
	existing := existingPersons[personIDInt]

	// Track this person as processed for orphan detection with year
	s.TrackProcessedKey(personIDInt, year)

	// Fields to compare for updates (includes expanded CamperDetails fields)
	// Note: Household relation fields (household, primary_childhood_household, alternate_childhood_household)
	// are excluded because updatePersonHouseholdRelations sets them after save, filling and re-pointing
	// them to the households CampMinder names this run.
	// Tags field IS included - FieldEquals normalizes []interface{} vs []string for proper comparison.
	// Removed: phone_numbers, email_addresses (JSON), address (JSON) - fields dropped from schema
	compareFields := []string{"cm_id", "first_name", "last_name", "preferred_name",
		"birthdate", "gender", "age", "grade", "grade_name", "school", "years_at_camp",
		"last_year_attended", "gender_identity_id", "gender_identity_name", "gender_identity_write_in",
		"gender_pronoun_id", "gender_pronoun_name", "gender_pronoun_write_in",
		"address_city", "address_state", "primary_email", "secondary_email",
		"household_id", "is_camper", "year", "parent_names", "relatives",
		"division", "partition_id", "lead_date", "tshirt_size", "cm_lead_date",
		"tags", retiredAtField}

	if existing != nil {
		// A closed season keeps an existing row's legacy household_id and as-of-season fields, and
		// takes CampMinder's corrections (closed_season_freeze.go). Before the compare, so the
		// write-everything update below cannot carry a kept field.
		s.freeze.keepLegacyHouseholdID(existing, pbData)
		s.freeze.keepPersonFields(existing, pbData, s.FieldEquals)

		// Check if update is needed
		needsUpdate := false
		for _, field := range compareFields {
			if value, exists := pbData[field]; exists {
				if !s.FieldEquals(existing.Get(field), value) {
					// DIAGNOSTIC: Log field differences to identify false-positive updates
					slog.Debug("Person field differs",
						"personID", personIDInt,
						"field", field,
						"existingValue", existing.Get(field),
						"newValue", value)
					needsUpdate = true
					break
				}
			}
		}

		if needsUpdate {
			// Update existing record
			for field, value := range pbData {
				existing.Set(field, value)
			}

			if s.DryRun {
				s.Stats.Updated++
				return nil
			}

			if err := s.App.Save(existing); err != nil {
				return fmt.Errorf("updating person %d: %w", personIDInt, err)
			}
			s.Stats.Updated++
		} else {
			s.Stats.Skipped++
		}
	} else {
		// Create new person record
		collection, err := s.App.FindCollectionByNameOrId("persons")
		if err != nil {
			return fmt.Errorf("finding persons collection: %w", err)
		}

		record := core.NewRecord(collection)
		for field, value := range pbData {
			record.Set(field, value)
		}

		if s.DryRun {
			s.Stats.Created++
			return nil
		}

		if err := s.App.Save(record); err != nil {
			return fmt.Errorf("creating person %d: %w", personIDInt, err)
		}
		s.Stats.Created++
	}

	return nil
}

// transformPersonToPB transforms CampMinder person data to PocketBase format
// isCamper indicates whether this person came from attendees (true) or staff-only (false)
//
//nolint:gocyclo // data transform function with many field mappings
func (s *PersonsSync) transformPersonToPB(
	cmPerson map[string]any,
	year int,
	isCamper bool,
) (map[string]any, error) {
	// Skip if no CamperDetails (means they're not a camper)
	camperDetails, ok := cmPerson["CamperDetails"].(map[string]any)
	if !ok || camperDetails == nil {
		s.missingDataStats["skipped_no_camper_details"]++
		if isCamper {
			// An attendee with no CamperDetails gets no persons row; say so (P-25).
			s.Stats.NoCamperDetails++
			slog.Warn("Skipping attendee - CampMinder returned no CamperDetails, so no persons row is written",
				"personID", cmPerson["ID"],
				"year", year,
			)
		} else {
			s.Stats.NoCamperDetailsStaff++
			slog.Debug("Skipping person - no CamperDetails (not a camper)",
				"name", s.getPersonName(cmPerson),
				"personID", cmPerson["ID"],
			)
		}
		return nil, nil
	}

	pbData := make(map[string]any)

	// Extract base fields
	if id, ok := cmPerson["ID"].(float64); ok {
		pbData["cm_id"] = int(id)
	}

	// Name fields - fix ALL CAPS names from CampMinder while preserving mixed-case
	if nameData, ok := cmPerson["Name"].(map[string]any); ok {
		firstName := s.getString(nameData, "First", fmt.Sprintf("MISSING_FIRST_%.0f", cmPerson["ID"]))
		lastName := s.getString(nameData, "Last", fmt.Sprintf("MISSING_LAST_%.0f", cmPerson["ID"]))

		// Only convert ALL CAPS to Title Case - preserves McDonald, DeVos, O'Brien, etc.
		pbData["first_name"] = s.fixAllCapsName(firstName)
		pbData["last_name"] = s.fixAllCapsName(lastName)

		if preferred := s.getString(nameData, "Preferred", ""); preferred != "" {
			pbData["preferred_name"] = s.fixAllCapsName(preferred)
		}

		fnStr, _ := pbData["first_name"].(string)
		if fnStr == "" || strings.HasPrefix(fnStr, "MISSING_") {
			s.missingDataStats["missing_name"]++
		}
		lnStr, _ := pbData["last_name"].(string)
		if lnStr == "" || strings.HasPrefix(lnStr, "MISSING_") {
			s.missingDataStats["missing_name"]++
		}
	}

	// Date of birth - store as string directly from CampMinder
	if dob, ok := cmPerson["DateOfBirth"].(string); ok && dob != "" {
		pbData["birthdate"] = dob
	}

	// Gender
	if genderID, ok := cmPerson["GenderID"].(float64); ok {
		// Map gender (CampMinder: 0=Female, 1=Male, 3=Undefined)
		switch int(genderID) {
		case 1:
			pbData["gender"] = "M"
		case 0:
			pbData["gender"] = "F"
		default:
			pbData["gender"] = "Other"
		}
	}

	// Age - use CampMinder's age directly (already represents age as of that year's data)
	if age, ok := cmPerson["Age"].(float64); ok && age > 0 {
		pbData["age"] = age // Use CampMinder's age directly
	} else {
		// Don't set age if missing - let it be null
		s.missingDataStats["missing_age"]++
	}

	pbData["grade"], pbData["grade_name"] = s.extractGrade(camperDetails)

	// Extract V2 fields from CamperDetails
	pbData["school"] = s.getString(camperDetails, "School", "")
	pbData["years_at_camp"] = s.getInt(camperDetails, "YearsAtCamp", 0)

	// Extract expanded CamperDetails fields (database expansion)
	pbData["division_cm_id"] = s.getInt(camperDetails, "DivisionID", 0)
	pbData["partition_id"] = s.getInt(camperDetails, "PartitionID", 0)
	pbData["lead_date"] = s.getString(camperDetails, "LeadDate", "")
	pbData["tshirt_size"] = s.getString(camperDetails, "TShirtSize", "")
	pbData["cm_lead_date"] = s.getString(camperDetails, "LeadDate", "")

	// Cap last_year_attended at current year (since we only sync enrolled attendees)
	lastYear := s.getInt(camperDetails, "LastYearAttended", 0)
	pbData["last_year_attended"] = min(lastYear, year)

	// Gender identity and pronouns
	pbData["gender_identity_id"] = s.getInt(cmPerson, "GenderIdentityID", 0)
	pbData["gender_identity_name"] = s.getString(cmPerson, "GenderIdentityName", "")
	pbData["gender_identity_write_in"] = s.getString(cmPerson, "GenderIdentityWriteIn", "")
	pbData["gender_pronoun_id"] = s.getInt(cmPerson, "GenderPronounID", 0)
	pbData["gender_pronoun_name"] = s.getString(cmPerson, "GenderPronounName", "")
	pbData["gender_pronoun_write_in"] = s.getString(cmPerson, "GenderPronounWriteIn", "")

	// Contact details - extract emails to discrete fields
	// phone_numbers and email_addresses JSON fields removed (unused in application)
	pbData["primary_email"] = ""
	pbData["secondary_email"] = ""
	if contactDetails, ok := cmPerson["ContactDetails"].(map[string]any); ok {
		if emails := contactDetails["Emails"]; emails != nil {
			// Extract primary and secondary emails to discrete fields
			if emailList, ok := emails.([]any); ok && len(emailList) > 0 {
				primaryEmail, secondaryEmail := s.extractPrimarySecondaryEmails(emailList)
				pbData["primary_email"] = primaryEmail
				pbData["secondary_email"] = secondaryEmail
			}
		}
	}

	// Extract address fields, trying household sources in age-based priority
	// order, then falling back to the top-level PrimaryMailingAddress
	// (kindred#2777). Note: Household CampMinder IDs are extracted separately
	// in extractHouseholdIDsFromPerson and used to populate relation fields
	// after households are saved. address JSON field removed - only discrete
	// fields are populated.
	pbData["address_city"] = ""
	pbData["address_state"] = ""
	if households, ok := cmPerson["Households"].(map[string]any); ok {
		for _, hType := range addressHouseholdOrder(cmPerson) {
			household, ok := households[hType].(map[string]any)
			if !ok {
				continue
			}
			billing, ok := household["BillingAddress"].(map[string]any)
			if !ok {
				continue
			}
			city := s.getString(billing, "City", "")
			if city == "" {
				continue
			}
			pbData["address_city"] = city

			// Try StateProvince first, fall back to State
			state := s.getString(billing, "StateProvince", "")
			if state == "" {
				state = s.getString(billing, "State", "")
			}
			pbData["address_state"] = state
			break
		}
	}
	if pbData["address_city"] == "" {
		if mailing, ok := cmPerson["PrimaryMailingAddress"].(map[string]any); ok {
			if city := s.getString(mailing, "City", ""); city != "" {
				pbData["address_city"] = city

				state := s.getString(mailing, "StateProvince", "")
				if state == "" {
					state = s.getString(mailing, "State", "")
				}
				pbData["address_state"] = state
			}
		}
	}

	// Extract household ID from FamilyPersons (legacy field, kept for backward compatibility)
	if familyPersons, ok := cmPerson["FamilyPersons"].([]any); ok {
		for _, fp := range familyPersons {
			if fpMap, ok := fp.(map[string]any); ok {
				if familyID, ok := fpMap["FamilyID"].(float64); ok && familyID > 0 {
					pbData["household_id"] = int(familyID)
					break
				}
			}
		}
	}

	// Extract parent/guardian names by parsing the household's MailingTitle
	// (e.g. "Sarah Johnson and David Garcia"). The Relatives array carries ids and
	// flags (IsGuardian, IsPrimary; kept in persons.relatives below) but no names,
	// so a salutation parse is the only name source
	// available without a follow-up GetPersons call. See #1393.
	//
	// Always set parent_names (to "" on failure) so the upsert path clears any
	// stale value from a prior sync when the source MailingTitle changes to
	// something unparseable — the PB update loop skips fields not present in
	// pbData, so an unset key would freeze old data indefinitely.
	mailing, alternate := extractHouseholdSalutations(cmPerson)
	parents := s.parseHouseholdSalutation(mailing, alternate)
	if len(parents) > 0 {
		if parentsJSON, err := json.Marshal(parents); err == nil {
			pbData["parent_names"] = string(parentsJSON)
		} else {
			pbData["parent_names"] = ""
			s.missingDataStats["missing_parent_names"]++
		}
	} else {
		pbData["parent_names"] = ""
		s.missingDataStats["missing_parent_names"]++
	}

	// relatives: CampMinder's Relatives as ids and flags, in CampMinder's order (parent_names keeps
	// the mailing-title order). IsPrimary is CampMinder's "parent 1". Always set (to "" when there
	// are none) so the upsert path clears a stale value, as parent_names does.
	pbData["relatives"] = relativesJSON(relativesOf(cmPerson))

	// Set camper status based on whether this person came from attendees
	pbData["is_camper"] = isCamper

	// Add year to make persons year-scoped
	pbData["year"] = year

	s.missingDataStats["total_campers"]++

	return pbData, nil
}

// Helper methods

func (s *PersonsSync) getPersonName(person map[string]any) string {
	if nameData, ok := person["Name"].(map[string]any); ok {
		first := s.getString(nameData, "First", "")
		last := s.getString(nameData, "Last", "")
		return fmt.Sprintf("%s %s", first, last)
	}
	return "Unknown"
}

// extractGrade maps CampMinder's grade to (grade, grade_name) -- kindred#2779.
//
// CampGradeID runs Infant -3, Toddler -2, Nursery -1, Pre-K 0, K 1 .. 12th+ 14,
// and grade is `id - 1` for every one of them, so K stays 0 and Pre-K is -1.
// A null id means CampMinder has no grade (adults, and the odd "Unknown"); only
// then does the school grade stand in, and its name comes with it so the two
// fields never describe different grades.
//
// grade cannot say "no grade" -- it is a NOT NULL number, so K and nothing both
// read 0 -- which is why grade_name exists: it is empty exactly when there is no
// grade. Both are always written, so a correction in CampMinder overwrites.
func (s *PersonsSync) extractGrade(camperDetails map[string]any) (grade int, gradeName string) {
	for _, prefix := range []string{"Camp", "School"} {
		id, ok := camperDetails[prefix+"GradeID"].(float64)
		if !ok {
			continue
		}
		name := s.getString(camperDetails, prefix+"GradeName", "")
		if name == "Unknown" {
			name = ""
		}
		return int(id) - 1, name
	}
	s.missingDataStats["missing_grade"]++
	return 0, ""
}

// addressHouseholdOrder returns the "Households" keys to try, in priority
// order, when extracting a person's hometown (kindred#2777).
//
// Owner ruling 2026-09-23: an adult (21+, CampMinder's age) most likely lives
// away from their childhood home — some adult weekend guests measured with
// a childhood household on file are former campers in their late twenties
// whose childhood household is still their parents' home in another city, so
// their own household (PrincipalHousehold) is tried first. Anyone under 21,
// or anyone with no age on file at all, keeps the existing childhood-first
// order: for a parent with kids the kids' childhood household IS the
// parent's own household, so the two agree, and childhood-first is the safe
// default when age can't settle it either way.
func addressHouseholdOrder(cmPerson map[string]any) []string {
	if age, ok := cmPerson["Age"].(float64); ok && age >= adultAgeCutoff {
		return []string{"PrincipalHousehold", "PrimaryChildhoodHousehold"}
	}
	return []string{"PrimaryChildhoodHousehold", "PrincipalHousehold"}
}

func (s *PersonsSync) getString(data map[string]any, key, defaultValue string) string {
	if val, ok := data[key].(string); ok {
		return val
	}
	return defaultValue
}

func (s *PersonsSync) getInt(data map[string]any, key string, defaultValue int) int {
	if val, ok := data[key].(float64); ok {
		return int(val)
	}
	return defaultValue
}

// isAllUppercase checks if a string contains only uppercase letters (ignoring non-letters)
func (s *PersonsSync) isAllUppercase(name string) bool {
	hasLetter := false
	for _, r := range name {
		if unicode.IsLetter(r) {
			hasLetter = true
			if !unicode.IsUpper(r) {
				return false
			}
		}
	}
	return hasLetter // Must have at least one letter
}

// honorificsRe matches a leading honorific with or without trailing period and
// either followed by whitespace or end-of-string ("Mr.", "Mr. Smith", "Dr").
var honorificsRe = regexp.MustCompile(`(?i)^(mr|mrs|ms|miss|dr|rev|rabbi|father|sister|br|sr|prof)\.?(\s+|$)`)

// hasLetterRe checks that a string contains at least one ASCII alphabetic
// character — used to reject garbage like "???" or "..." that would otherwise
// slip through as a surname.
var hasLetterRe = regexp.MustCompile(`[A-Za-z]`)

// suffixesRe matches a trailing generational suffix (Jr/Sr/II/III/IV) with
// optional period and surrounding whitespace.
var suffixesRe = regexp.MustCompile(`(?i)\s+(jr|sr|ii|iii|iv)\.?$`)

// conjunctionRe splits on " and " or " & " (case-insensitive, whitespace-bounded).
var conjunctionRe = regexp.MustCompile(`(?i)\s+(?:and|&)\s+`)

// extractHouseholdSalutations pulls the primary childhood household's
// MailingTitle and AlternateMailingTitle from a CampMinder Person payload.
// Returns empty strings if the nested structure is missing.
func extractHouseholdSalutations(cmPerson map[string]any) (mailing, alternate string) {
	households, ok := cmPerson["Households"].(map[string]any)
	if !ok {
		return "", ""
	}
	pch, ok := households["PrimaryChildhoodHousehold"].(map[string]any)
	if !ok {
		return "", ""
	}
	mailing, _ = pch["MailingTitle"].(string)
	alternate, _ = pch["AlternateMailingTitle"].(string)
	return mailing, alternate
}

// parseHouseholdSalutation extracts parent records (first/last name pairs) from
// a household's MailingTitle string. Falls back to alternate when the primary
// is empty or doesn't yield any parents.
//
// Patterns handled:
//   - "Sarah Johnson and David Garcia"  → 2 parents, distinct surnames
//   - "Sarah and David Johnson"         → 2 parents, shared surname inferred
//   - "Mr. David Johnson"               → 1 parent, honorific stripped
//   - "Mr. and Mrs. Johnson"            → 2 parents, surname-only
//   - "Mr. Johnson and Mrs. Garcia"     → 2 parents, surname-only, distinct
//
// Output shape matches what Python's Person.parents consumer expects
// (bunking/sync/bunk_request_processor/core/models.py): each entry has
// first/last/relationship/is_primary keys. is_primary is left false since the
// salutation order is not reliably the same as Relatives[].IsPrimary.
func (s *PersonsSync) parseHouseholdSalutation(mailing, alternate string) []map[string]any {
	if parents := s.tryParseSalutation(mailing); len(parents) > 0 {
		return parents
	}
	return s.tryParseSalutation(alternate)
}

func (s *PersonsSync) tryParseSalutation(raw string) []map[string]any {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}

	parts := conjunctionRe.Split(raw, 2)
	var out []map[string]any
	switch len(parts) {
	case 1:
		// Single parent: "Mr. David Johnson"
		if p := parseSingleParent(parts[0]); p != nil {
			out = []map[string]any{p}
		}
	case 2:
		left := strings.TrimSpace(parts[0])
		right := strings.TrimSpace(parts[1])
		out = parseJointSalutation(left, right)
	}

	// Reject the whole parse if any surname lacks alphabetic content
	// (catches "???", "...", and similar garbage).
	for _, p := range out {
		if last, _ := p["last"].(string); !hasLetterRe.MatchString(last) {
			return nil
		}
	}
	return out
}

// parseSingleParent parses one half of a salutation into a parent record.
// A bare single token without an explicit honorific prefix is rejected
// (e.g. "Smith" alone is ambiguous and likely not a parent salutation), but
// "Mr. Smith" yields {last: "Smith"} because the honorific anchors intent.
func parseSingleParent(raw string) map[string]any {
	stripped, hadHonorific := stripHonorificDetect(raw)
	cleaned := stripSuffix(stripped)
	tokens := strings.Fields(cleaned)

	switch len(tokens) {
	case 0:
		return nil
	case 1:
		// Single token — only treat as a surname if we saw an honorific.
		if !hadHonorific {
			return nil
		}
		return parent("", titleCase(tokens[0]), false)
	default:
		// 2+ tokens → first = everything but last, last = last token.
		first := titleCase(strings.Join(tokens[:len(tokens)-1], " "))
		last := titleCase(tokens[len(tokens)-1])
		return parent(first, last, false)
	}
}

// parseJointSalutation handles two parents separated by " and "/" & ".
// Infers a shared surname when one side is a single first name.
func parseJointSalutation(left, right string) []map[string]any {
	leftStripped, leftHadHonorific := stripHonorificDetect(left)
	rightStripped, _ := stripHonorificDetect(right)
	leftStripped = stripSuffix(leftStripped)
	rightStripped = stripSuffix(rightStripped)
	leftTokens := strings.Fields(leftStripped)
	rightTokens := strings.Fields(rightStripped)

	// Left strips to nothing (honorific-only): right side carries the shared
	// surname for both parents. Covers:
	//   "Mr. and Mrs. Garcia"        → both parents surname-only
	//   "Mr. and Mrs. David Garcia"  → left surname-only, right has first name
	if len(leftTokens) == 0 && len(rightTokens) >= 1 {
		sharedLast := titleCase(rightTokens[len(rightTokens)-1])
		rightFirst := ""
		if len(rightTokens) >= 2 {
			rightFirst = titleCase(strings.Join(rightTokens[:len(rightTokens)-1], " "))
		}
		return []map[string]any{
			parent("", sharedLast, false),
			parent(rightFirst, sharedLast, false),
		}
	}

	// "Sarah and David Johnson" — left is one first name (no honorific
	// stripped), right has first+last. Borrow the right's surname for the
	// left parent. The leftHadHonorific guard prevents misfiring on
	// "Mr. Garcia and Mrs. Sarah Johnson" where left's single token is
	// actually a surname.
	if len(leftTokens) == 1 && len(rightTokens) >= 2 && !leftHadHonorific {
		sharedLast := titleCase(rightTokens[len(rightTokens)-1])
		rightFirst := titleCase(strings.Join(rightTokens[:len(rightTokens)-1], " "))
		return []map[string]any{
			parent(titleCase(leftTokens[0]), sharedLast, false),
			parent(rightFirst, sharedLast, false),
		}
	}

	// Both sides have at least one token — parse each side independently.
	var out []map[string]any
	if p := parseSingleParent(left); p != nil {
		out = append(out, p)
	}
	if p := parseSingleParent(right); p != nil {
		out = append(out, p)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func parent(first, last string, isPrimary bool) map[string]any {
	return map[string]any{
		"first":        first,
		"last":         last,
		"relationship": "Guardian",
		"is_primary":   isPrimary,
	}
}

// stripHonorificDetect returns the input with any leading honorific removed
// and a boolean indicating whether the strip actually happened. Callers use
// the flag to decide whether a single-token remainder is meaningful.
func stripHonorificDetect(s string) (string, bool) {
	replaced := honorificsRe.ReplaceAllString(s, "")
	return strings.TrimSpace(replaced), replaced != s
}

func stripSuffix(s string) string {
	return strings.TrimSpace(suffixesRe.ReplaceAllString(s, ""))
}

// titleCase normalizes ALL CAPS tokens to Title Case without touching
// legitimately mixed-case names (McDonald, O'Brien, etc.).
func titleCase(s string) string {
	if s == "" || !isAllUpper(s) {
		return s
	}
	words := strings.Fields(strings.ToLower(s))
	for i, w := range words {
		if w != "" {
			words[i] = strings.ToUpper(w[:1]) + w[1:]
		}
	}
	return strings.Join(words, " ")
}

func isAllUpper(s string) bool {
	hasLetter := false
	for _, r := range s {
		if r >= 'a' && r <= 'z' {
			return false
		}
		if r >= 'A' && r <= 'Z' {
			hasLetter = true
		}
	}
	return hasLetter
}

// fixAllCapsName converts ALL CAPS names to Title Case, preserving mixed-case names
func (s *PersonsSync) fixAllCapsName(name string) string {
	if name == "" {
		return ""
	}

	// Only convert if the name is ALL UPPERCASE
	// This preserves legitimate spellings like McDonald, DeVos, O'Brien
	if !s.isAllUppercase(name) {
		return name
	}

	// Convert to title case
	words := strings.Fields(strings.ToLower(name))
	for i, word := range words {
		if word != "" {
			words[i] = strings.ToUpper(word[:1]) + word[1:]
		}
	}
	return strings.Join(words, " ")
}

// extractPrimarySecondaryEmails extracts primary and secondary emails from CampMinder emails array.
// Primary email is the one with IsLogin: true, or the first entry if none have IsLogin.
// Secondary email is the first email that isn't the primary, if one exists.
func (s *PersonsSync) extractPrimarySecondaryEmails(emailList []any) (primary, secondary string) {
	if len(emailList) == 0 {
		return "", ""
	}

	// First pass: find the email with IsLogin: true
	var loginEmail string
	var otherEmails []string

	for _, email := range emailList {
		emailMap, ok := email.(map[string]any)
		if !ok {
			continue
		}

		address := s.getString(emailMap, "Address", "")
		if address == "" {
			continue
		}

		isLogin, _ := emailMap["IsLogin"].(bool)
		if isLogin {
			loginEmail = address
		} else {
			otherEmails = append(otherEmails, address)
		}
	}

	// Determine primary email
	if loginEmail != "" {
		primary = loginEmail
		// Secondary is the first non-login email
		if len(otherEmails) > 0 {
			secondary = otherEmails[0]
		}
	} else if len(otherEmails) > 0 {
		// No IsLogin flag, use first email as primary
		primary = otherEmails[0]
		if len(otherEmails) > 1 {
			secondary = otherEmails[1]
		}
	}

	return primary, secondary
}

func (s *PersonsSync) printDataQualitySummary() {
	slog.Info("Data Quality Summary",
		"totalCampers", s.missingDataStats["total_campers"],
		"staffSkipped", s.skippedStaff,
		"noCamperDetails", s.missingDataStats["skipped_no_camper_details"],
		"attendeesNoCamperDetails", s.Stats.NoCamperDetails,
		"staffNoCamperDetails", s.Stats.NoCamperDetailsStaff,
		"camperIDsNotReturned", s.Stats.NotReturned,
		"staffIDsNotReturned", s.Stats.NotReturnedStaff,
		"missingNames", s.missingDataStats["missing_name"],
		"missingAges", s.missingDataStats["missing_age"],
		"missingGrades", s.missingDataStats["missing_grade"],
		"missingParentNames", s.missingDataStats["missing_parent_names"],
	)
}

// skipSweepForStaffFetchFailure reports whether a sweep must be abandoned because
// this run could not read the CampMinder staff feed, and logs why when it must.
//
// The consequence differs per sweep -- persons loses the staff-only people
// themselves, households loses whatever is reachable only through them -- so the
// caller supplies that half of the message; everything else is shared.
//
// It warns rather than returning an error on purpose. updateRelationsAndCleanup
// turns a deleteOrphans error into Stats.Errors++, and a deliberate skip is not an
// operational failure. That is the same verdict OrphanSweepGuard.SkipReason gives a
// rejection, and it carries the same accepted cost, stated there: a run that keeps
// skipping lets genuine orphans accumulate, and the signal to go fix the upstream is
// the warning repeating night after night rather than a separate alerting path.
func (s *PersonsSync) skipSweepForStaffFetchFailure(entity, consequence string, year int) bool {
	if !s.staffFetchFailed {
		return false
	}

	slog.Warn("Orphan sweep skipped: the CampMinder staff feed could not be read, so "+consequence,
		"entity", entity, "year", year)
	return true
}

// deleteOrphans sweeps the persons this season holds that CampMinder no longer returned.
//
// Every such person is RETIRED -- retired_at stamped with the night Kindred first noticed them
// missing, the row and every link kept -- never deleted (owner ruling OD-08 = (a), 2026-12-08,
// generalizing ruling C, which retired only staff-linked persons, #3303). A dismissed staff member
// stays in Staff Analysis, a merged-away camper stays readable from history, and no delete blanks
// staff.person into staff's UNIQUE(year, person) (bug B1). processPerson un-retires a person
// CampMinder sends again. Nothing in this sync hides or marks a retired person for staff; the reads
// that do (pickers and search hide them, pages staff read mark them) are PR 2 of the OD-08 stack.
//
// A CLOSED season (isClosedSeason) retires only a person nothing references -- staff, an
// enrollment, a bunk assignment, the ledger, a Camperships table (findPersonReference) -- and keeps a
// referenced one live, logging what keeps it (owner rulings 12-08 walk #64 = A, 12-10 "173 A").
// It never deletes, as the live seasons never delete a person either.
//
// The guards are unchanged: a kept run, a failed sync, a rejection, a collapse and a failed staff
// fetch all leave every row as it is.
func (s *PersonsSync) deleteOrphans(year int) error {
	// A swallowed staff-feed failure makes the computed set known-incomplete, so
	// abandon the sweep rather than narrow it (kindred#2394). gatherPersonIDs
	// deliberately continues with attendees only when getPersonIDsFromStaff errors
	// -- the campers still need syncing -- but on such a run every staff-only
	// person is missing from ProcessedKeys and reads as an orphan, which is the
	// very defect the tracking in processPerson exists to prevent.
	//
	// Neither existing guard covers this. OrphanSweepGuard.Check compares a
	// computed set still holding ~90% of the rows on disk against a 50% floor, and
	// skipSweepForRejections reads Stats.Rejected, which a swallowed fetch error
	// never bumps. This is the same verdict SkipReason gives a rejection -- the
	// computed set is short for a reason that is not "CampMinder lost these
	// people" -- so it skips without failing the run: updateRelationsAndCleanup
	// turns a returned error into Stats.Errors++, and a deliberate skip is not an
	// operational error.
	if s.skipSweepForStaffFetchFailure("persons",
		"every staff-only person is missing from the computed set and their stored rows "+
			"would be read as orphans", year) {
		return nil
	}

	filter := fmt.Sprintf("year = %d", year)
	keyOf := func(record *core.Record) (string, bool) {
		cmID, ok := record.Get("cm_id").(float64)
		if !ok || cmID == 0 {
			return "", false
		}

		// Use CompositeKey to match how we track processed persons
		return CompositeKey(int(cmID), year), true
	}
	guard := OrphanSweepGuard{
		Entity:   "persons",
		Year:     year,
		Computed: len(s.ProcessedKeys),
		Hint:     "check that the CampMinder person feed returned this season",
	}

	// A closed season, which the all-seasons re-sync reads every Saturday, retires only a person
	// nothing references, and keeps a referenced one live (retireUnreferencedOrphans).
	if isClosedSeason(year, nowFn()) {
		return s.retireUnreferencedOrphans("persons", keyOf, "person", filter, &guard, findPersonReference)
	}
	return s.RetireOrphansGuarded("persons", keyOf, "person", filter, guard,
		func(*core.Record) bool { return true })
}

// updateAttendeeRelations updates attendee records to populate the person relation field
func (s *PersonsSync) updateAttendeeRelations(year int) error {
	slog.Info("Updating attendee person relations")
	s.attendeeRelationStats = Stats{}

	// Query attendees with person_id but no person relation
	filter := fmt.Sprintf("year = %d && person_id > 0 && person = ''", year)
	records, err := s.App.FindRecordsByFilter("attendees", filter, "", 0, 0)
	if err != nil {
		s.attendeeRelationStats.Errors++ // the caller only logs this, and no link was written
		return fmt.Errorf("querying attendees for relation update: %w", err)
	}

	if len(records) == 0 {
		slog.Info("No attendee relations to update")
		return nil
	}

	updated := 0
	// Named errCount, not errors -- kindred#2292 added the errors package import to
	// this file, and gocritic's importShadow flags a local var shadowing it.
	errCount := 0
	for _, attendee := range records {
		personCMID, _ := attendee.Get("person_id").(float64)
		if personCMID > 0 {
			// Lookup the person by CM ID and year
			personFilter := fmt.Sprintf("cm_id = %d && year = %d", int(personCMID), year)
			personRecords, err := s.App.FindRecordsByFilter("persons", personFilter, "", 1, 0)
			if err != nil {
				slog.Error("Error finding the person of an attendee", "personCMID", int(personCMID), "error", err)
				errCount++
				continue
			}
			if len(personRecords) > 0 {
				attendee.Set("person", personRecords[0].Id)
				if s.DryRun {
					updated++
					continue
				}
				if err := s.App.Save(attendee); err != nil {
					slog.Error("Error updating attendee relation", "personCMID", int(personCMID), "error", err)
					errCount++
				} else {
					updated++
				}
			}
		}
	}

	slog.Info("Updated attendee person relations", "updated", updated, "errors", errCount)
	// Attendee rows, so a sub-entity rather than the persons counts (kindred#3197). The geo
	// person-id cache reads exactly this relation, and only a notify clears it.
	s.attendeeRelationStats = Stats{Updated: updated, Errors: errCount}
	return nil
}

// extractUniqueHouseholds extracts unique households from persons data (combined sync)
func (s *PersonsSync) extractUniqueHouseholds(personsData []map[string]any) []map[string]any {
	householdMap := make(map[int]map[string]any)

	for _, person := range personsData {
		// Get Households object from person
		householdsObj, ok := person["Households"].(map[string]any)
		if !ok {
			continue
		}

		// Extract households from all three possible locations
		householdTypes := []string{"PrincipalHousehold", "PrimaryChildhoodHousehold", "AlternateChildhoodHousehold"}
		for _, hType := range householdTypes {
			if household, ok := householdsObj[hType].(map[string]any); ok {
				if id, idOK := household["ID"].(float64); idOK && id > 0 {
					// Store household, deduplicating by ID
					householdMap[int(id)] = household
				}
			}
		}
	}

	// Convert map to slice
	result := make([]map[string]any, 0, len(householdMap))
	for _, household := range householdMap {
		result = append(result, household)
	}

	return result
}

// extractHouseholdIDsFromPerson extracts the CampMinder IDs for all three household types
// Returns a struct with the IDs (0 if not present)
func (s *PersonsSync) extractHouseholdIDsFromPerson(personData map[string]any) personHouseholdIDs {
	result := personHouseholdIDs{}

	householdsObj, ok := personData["Households"].(map[string]any)
	if !ok {
		return result
	}

	if principal, ok := householdsObj["PrincipalHousehold"].(map[string]any); ok {
		if id, ok := principal["ID"].(float64); ok && id > 0 {
			result.PrincipalID = int(id)
		}
	}

	if primary, ok := householdsObj["PrimaryChildhoodHousehold"].(map[string]any); ok {
		if id, ok := primary["ID"].(float64); ok && id > 0 {
			result.PrimaryChildhoodID = int(id)
		}
	}

	if alternate, ok := householdsObj["AlternateChildhoodHousehold"].(map[string]any); ok {
		if id, ok := alternate["ID"].(float64); ok && id > 0 {
			result.AlternateChildhoodID = int(id)
		}
	}

	return result
}

// shouldExcludeTag checks if a tag should be excluded based on future year references
// Tags with years greater than syncYear are excluded to prevent data leakage across years
// Example: "2026 Early Registration" should not appear on 2025 records
func (s *PersonsSync) shouldExcludeTag(tagName string, syncYear int) bool {
	// Regex to find 4-digit years (2000-2099)
	re := regexp.MustCompile(`\b(20\d{2})\b`)
	matches := re.FindAllString(tagName, -1)

	for _, match := range matches {
		year, err := strconv.Atoi(match)
		if err != nil {
			continue
		}
		if year > syncYear {
			return true // Exclude tags with future years
		}
	}
	return false
}

// extractTagIDsWithYearFilter extracts PocketBase tag definition IDs from person data,
// filtering out tags that reference future years relative to syncYear
// Returns nil if no tags, empty slice if Tags array is empty
// tagDefsByName maps tag name -> PocketBase ID
func (s *PersonsSync) extractTagIDsWithYearFilter(
	personData map[string]any,
	tagDefsByName map[string]string,
	syncYear int,
) []string {
	tagsRaw, ok := personData["Tags"]
	if !ok || tagsRaw == nil {
		return nil
	}

	tagsArray, ok := tagsRaw.([]any)
	if !ok {
		return nil
	}

	if len(tagsArray) == 0 {
		return []string{}
	}

	// Use map to deduplicate - CampMinder sometimes returns duplicate tags
	seen := make(map[string]bool)
	var tagIDs []string
	for _, tagRaw := range tagsArray {
		if tag, ok := tagRaw.(map[string]any); ok {
			name, nameOK := tag["Name"].(string)
			if !nameOK || name == "" {
				continue
			}

			// Filter out future-year tags
			if s.shouldExcludeTag(name, syncYear) {
				slog.Debug("Filtering out future-year tag", "tagName", name, "syncYear", syncYear)
				continue
			}

			if tagID, exists := tagDefsByName[name]; exists {
				if !seen[tagID] {
					seen[tagID] = true
					tagIDs = append(tagIDs, tagID)
				}
			}
		}
	}

	return tagIDs
}

// transformHouseholdToPB transforms CampMinder household data to PocketBase format (combined sync)
func (s *PersonsSync) transformHouseholdToPB(data map[string]any, year int) (map[string]any, error) {
	pbData := make(map[string]any)

	// Extract ID (required)
	idFloat, ok := data["ID"].(float64)
	if !ok || idFloat == 0 {
		return nil, fmt.Errorf("invalid or missing household ID")
	}
	pbData["cm_id"] = int(idFloat)

	// Extract optional text fields
	if greeting, ok := data["Greeting"].(string); ok {
		pbData["greeting"] = greeting
	} else {
		pbData["greeting"] = nil
	}

	if mailingTitle, ok := data["MailingTitle"].(string); ok {
		pbData["mailing_title"] = mailingTitle
	} else {
		pbData["mailing_title"] = nil
	}

	if altMailingTitle, ok := data["AlternateMailingTitle"].(string); ok {
		pbData["alternate_mailing_title"] = altMailingTitle
	} else {
		pbData["alternate_mailing_title"] = nil
	}

	if billingMailingTitle, ok := data["BillingMailingTitle"].(string); ok {
		pbData["billing_mailing_title"] = billingMailingTitle
	} else {
		pbData["billing_mailing_title"] = nil
	}

	if phone, ok := data["HouseholdPhone"].(string); ok {
		pbData["household_phone"] = phone
	} else {
		pbData["household_phone"] = nil
	}

	// Extract discrete billing address fields for querying
	// billing_address JSON field removed - only discrete fields are populated
	pbData["billing_address1"] = ""
	pbData["billing_address2"] = ""
	pbData["billing_city"] = ""
	pbData["billing_state"] = ""
	pbData["billing_postal_code"] = ""
	pbData["billing_country"] = ""

	if billing, ok := data["BillingAddress"].(map[string]any); ok {
		hasAddressData := false

		if addr1 := s.getString(billing, "Address1", ""); addr1 != "" {
			pbData["billing_address1"] = addr1
			hasAddressData = true
		}
		if addr2 := s.getString(billing, "Address2", ""); addr2 != "" {
			pbData["billing_address2"] = addr2
			hasAddressData = true
		}
		if city := s.getString(billing, "City", ""); city != "" {
			pbData["billing_city"] = city
			hasAddressData = true
		}

		// Try StateProvince first, fall back to State
		state := s.getString(billing, "StateProvince", "")
		if state == "" {
			state = s.getString(billing, "State", "")
		}
		if state != "" {
			pbData["billing_state"] = state
			hasAddressData = true
		}

		// Try PostalCode first, fall back to Zip
		postalCode := s.getString(billing, "PostalCode", "")
		if postalCode == "" {
			postalCode = s.getString(billing, "Zip", "")
		}
		if postalCode != "" {
			pbData["billing_postal_code"] = postalCode
			hasAddressData = true
		}

		// Country field - default to "US" if address has data but no country specified
		country := s.getString(billing, "Country", "")
		if country != "" {
			pbData["billing_country"] = country
		} else if hasAddressData {
			pbData["billing_country"] = "US"
		}
	}

	// Set year
	pbData["year"] = year

	return pbData, nil
}

// processHouseholdRecord processes a single household record (combined sync)
func (s *PersonsSync) processHouseholdRecord(
	householdID int,
	pbData map[string]any,
	existingHouseholds map[int]*core.Record,
	compareFields []string,
	stats *Stats,
) error {
	existing := existingHouseholds[householdID]

	if existing != nil {
		// Check if update is needed
		needsUpdate := false
		for _, field := range compareFields {
			if value, exists := pbData[field]; exists {
				if !s.FieldEquals(existing.Get(field), value) {
					slog.Debug("Household field differs", "householdID", householdID, "field", field)
					needsUpdate = true
					break
				}
			}
		}

		if needsUpdate {
			for field, value := range pbData {
				existing.Set(field, value)
			}
			if s.DryRun {
				stats.Updated++
				return nil
			}
			if err := s.App.Save(existing); err != nil {
				return fmt.Errorf("updating household: %w", err)
			}
			stats.Updated++
		} else {
			stats.Skipped++
		}
	} else {
		// Create new record
		collection, err := s.App.FindCollectionByNameOrId("households")
		if err != nil {
			return fmt.Errorf("finding households collection: %w", err)
		}

		record := core.NewRecord(collection)
		for field, value := range pbData {
			record.Set(field, value)
		}

		if s.DryRun {
			stats.Created++
			return nil
		}

		if err := s.App.Save(record); err != nil {
			return fmt.Errorf("creating household: %w", err)
		}
		stats.Created++
	}

	return nil
}

// updatePersonHouseholdRelations points each fetched person's three household relation fields
// (household, primary_childhood_household, alternate_childhood_household) at the household
// CampMinder names in this run's payload (personHouseholdIDMap).
//
// A relation is re-pointed whenever CampMinder gives a positive id that resolves to a household
// record and that record differs from what is stored, so a person CampMinder moved to another
// household follows it. It is never cleared: a payload with no id (no Households object) or an
// id that resolves to no record leaves the stored relation alone. Persons this run did not
// fetch are untouched. An empty `household` still falls back to the FamilyPersons household_id.
func (s *PersonsSync) updatePersonHouseholdRelations(
	year int,
	householdsByID map[int]*core.Record,
	personHouseholdIDMap map[int]personHouseholdIDs,
) error {
	slog.Info("Updating person household relations", "personsWithHouseholds", len(personHouseholdIDMap))
	s.householdRelationStats = Stats{}

	records, err := s.App.FindRecordsByFilter("persons", "year = {:year}", "", 0, 0, dbx.Params{"year": year})
	if err != nil {
		s.householdRelationStats.Errors++ // the caller only logs this, and no link was written
		return fmt.Errorf("querying persons for household relation update: %w", err)
	}

	updated := 0
	repointed := 0
	errCount := 0

	for _, person := range records {
		personCMID, ok := person.Get("cm_id").(float64)
		if !ok || personCMID <= 0 {
			continue
		}
		hhIDs, fetched := personHouseholdIDMap[int(personCMID)]
		if !fetched {
			continue
		}
		s.freeze.notePointerDisagreement(person, householdsByID)

		householdCMID := hhIDs.PrincipalID
		// Fallback: no PrincipalID from the Households object, use household_id from
		// FamilyPersons, but only to fill an empty relation.
		if householdCMID == 0 && person.GetString("household") == "" {
			if legacyHouseholdID, ok := person.Get("household_id").(float64); ok && legacyHouseholdID > 0 {
				householdCMID = int(legacyHouseholdID)
			}
		}

		changed := 0
		for _, rel := range []struct {
			field string
			cmID  int
		}{
			{"household", householdCMID},
			{"primary_childhood_household", hhIDs.PrimaryChildhoodID},
			{"alternate_childhood_household", hhIDs.AlternateChildhoodID},
		} {
			if rel.cmID <= 0 {
				continue
			}
			record, exists := householdsByID[rel.cmID]
			// A closed season never changes an existing row's relations (closed_season_freeze.go).
			if s.freeze.holds(int(personCMID), person.GetString(rel.field), record) {
				continue
			}
			if !exists || person.GetString(rel.field) == record.Id {
				continue
			}
			if person.GetString(rel.field) != "" {
				repointed++
			}
			person.Set(rel.field, record.Id)
			changed++
		}

		if changed == 0 {
			continue
		}
		if s.DryRun {
			updated++
			continue
		}
		if err := s.App.Save(person); err != nil {
			slog.Error("Error updating person household relations", "personID", person.Id, "error", err)
			errCount++
		} else {
			updated++
		}
	}

	slog.Info("Updated person household relations", "updated", updated, "repointed", repointed, "errors", errCount)
	// Counted as a sub-entity, not in s.Stats.Updated: the same person may already be there from
	// its own field update, and updated_count would count it twice (kindred#3197). A failed save
	// is an infrastructure error and fails the run, as everywhere else.
	s.householdRelationStats = Stats{Updated: updated, Errors: errCount}
	return nil
}

// deleteHouseholdOrphans retires the households this season holds that CampMinder no longer
// returned: retired_at is stamped with the night Kindred first noticed them missing and the row is
// kept, never deleted (owner ruling OD-08 = (a), 2026-12-08). Only live rows are read, so a
// household already retired keeps its first date. processHouseholds un-retires a household
// CampMinder sends again. A CLOSED season retires only a household nothing references and keeps a
// referenced one live (owner rulings 12-08 walk #64 = A, 12-10 "173 A").
//
// This sweep takes NO rejection guard, and that is the deliberate exception to
// kindred#2295 rather than an omission.
//
// Everywhere else a rejected record is missing from the computed set, because the
// counter bump and its `continue` both run before TrackProcessedKey. Here the
// computed set is processedIDs, and processBatchPersons builds it from the same
// `id > 0` gate as extractedHouseholds — UPSTREAM of transformHouseholdToPB. So a
// household that fails to transform is still tracked, its row is never read as an
// orphan, and there is nothing for a guard to protect. Adding one would suppress a
// legitimate sweep on every run carrying a rejection and let genuine orphans
// accumulate for no benefit.
//
// The property is not free — it holds only while the tracking stays above the
// transform, which is what TestPersonsTracksEveryHouseholdItWillLaterTransform
// pins. Move it below and persons silently joins the other twelve.
//
// All of that is about REJECTIONS, and a MISSING UPSTREAM FEED is a different
// fact that the tracking's position cannot help with (kindred#2394).
// extractUniqueHouseholds reads `Households` straight off the CampMinder payload
// with no reference to CamperDetails, and processBatchPersons calls it for every
// person in the batch -- staff-only people included. So a household reachable only
// through staff is tracked on a healthy run and simply absent on a run whose staff
// feed failed, and this sweep would delete it. Hence the one guard this function
// does take.
func (s *PersonsSync) deleteHouseholdOrphans(year int, processedIDs map[int]bool) error {
	// The staff-feed check first: a run whose staff feed failed has a known-incomplete
	// computed set, so a kept-orphans count from it would overstate what was kept.
	if s.skipSweepForStaffFetchFailure("households",
		"households reachable only through staff are missing from the computed set", year) {
		return nil
	}
	// This sweep is persons' own, outside BaseSyncService, so it honors the keep-orphans switch
	// itself: the all-seasons re-sync's and the hourly run's (all_seasons_resync.go), and a
	// historical replay's, which counts what it keeps (replay_orphans.go).
	filter := liveRowsFilter(fmt.Sprintf("year = %d", year))
	if s.keptOrphans("household", func() (int, error) {
		records, err := s.App.FindRecordsByFilter("households", filter, "", 0, 0)
		if err != nil {
			return 0, fmt.Errorf("querying households for orphan count: %w", err)
		}
		n := 0
		for _, record := range records {
			if cmID, ok := record.Get("cm_id").(float64); ok && cmID != 0 && !processedIDs[int(cmID)] {
				n++
			}
		}
		return n, nil
	}) {
		return nil
	}

	slog.Info("Checking for orphaned households")

	records, err := s.App.FindRecordsByFilter("households", filter, "", 0, 0)
	if err != nil {
		return fmt.Errorf("querying households for orphan check: %w", err)
	}

	// A closed season retires only a household nothing references (a persons row's pointer, the
	// ledger, a Camperships link, a Family Camp row...) and keeps a referenced one live, logging
	// what keeps it, as the persons sweep does (retireUnreferencedOrphans). Its dry run counts the
	// would-retire rows too.
	closed := isClosedSeason(year, nowFn())
	var decide func(*core.Record) orphanFate
	if closed {
		decide = closedSeasonFate(s.App, "household", findHouseholdReference)
	}

	retired, kept := 0, 0
	for _, record := range records {
		cmID, ok := record.Get("cm_id").(float64)
		if !ok || cmID == 0 {
			continue
		}

		if !processedIDs[int(cmID)] {
			if decide != nil && decide(record) == orphanKeep {
				kept++
				continue
			}
			slog.Info("Retiring orphaned record", "entity", "household", "id", int(cmID),
				"cm_id", int(cmID), "year", year)
			if s.DryRun {
				retired++
				if closed {
					s.householdsRetiredStats.Updated++
				}
				continue
			}
			// A save, not a delete, so every link to the household survives. Counted as its own
			// sub-entity, not in the persons Updated count: a household is not a person, and the
			// persons toast and Sync card read Updated as persons (owner ruling 2026-12-09,
			// kindred#3197). A failed save stays a persons-run error, as before.
			record.Set(retiredAtField, types.NowDateTime())
			if err := s.App.Save(record); err != nil {
				slog.Error("Error retiring orphaned household", "cm_id", int(cmID), "error", err)
				s.Stats.Errors++
			} else {
				retired++
				s.householdsRetiredStats.Updated++
			}
		}
	}

	if retired > 0 || kept > 0 {
		slog.Info("Retired orphaned households", "count", retired, "kept_referenced", kept)
	}
	return nil
}

// =============================================================================
// Staff person ID extraction - enables staff members to have person records
// =============================================================================

// getPersonIDsFromStaff fetches staff records from CampMinder and extracts their person IDs
// This ensures staff members are included in the persons sync so their person relation
// can be populated in the staff table.
// Note: Uses the client's configured seasonID internally via GetStaffPage
func (s *PersonsSync) getPersonIDsFromStaff() ([]int, error) {
	slog.Debug("Fetching staff person IDs from CampMinder")

	pageSize := 500
	var allStaffRecords []map[string]any

	// Fetch staff across all statuses (active, resigned, dismissed, cancelled)
	for _, status := range allStaffStatuses {
		page := 1
		for {
			staffRecords, hasMore, err := s.Client.GetStaffPage(status, page, pageSize)
			if err != nil {
				return nil, fmt.Errorf("fetching staff page %d (status %d): %w", page, status, err)
			}

			allStaffRecords = append(allStaffRecords, staffRecords...)

			if !hasMore {
				break
			}
			page++
		}
	}

	personIDs := s.extractPersonIDsFromStaffRecords(allStaffRecords)
	slog.Debug("Extracted staff person IDs", "staffRecords", len(allStaffRecords), "uniquePersonIDs", len(personIDs))

	return personIDs, nil
}

// extractPersonIDsFromStaffRecords extracts unique person IDs from staff API records
// Handles deduplication and skips invalid/missing person IDs
func (s *PersonsSync) extractPersonIDsFromStaffRecords(staffRecords []map[string]any) []int {
	if len(staffRecords) == 0 {
		return []int{}
	}

	personIDMap := make(map[int]bool)

	for _, staff := range staffRecords {
		personIDValue, ok := staff["PersonID"].(float64)
		if !ok {
			continue // Skip if not a float64 (wrong type or missing)
		}

		personID := int(personIDValue)
		if personID > 0 {
			personIDMap[personID] = true
		}
	}

	// Convert map to slice
	personIDs := make([]int, 0, len(personIDMap))
	for id := range personIDMap {
		personIDs = append(personIDs, id)
	}

	return personIDs
}

// mergePersonIDs merges and deduplicates person IDs from attendees and staff
// Returns a single slice of unique person IDs
func (s *PersonsSync) mergePersonIDs(attendeeIDs, staffIDs []int) []int {
	personIDMap := make(map[int]bool)

	for _, id := range attendeeIDs {
		personIDMap[id] = true
	}
	for _, id := range staffIDs {
		personIDMap[id] = true
	}

	// Lowest first, so every run asks CampMinder for the same people together.
	return slices.Sorted(maps.Keys(personIDMap))
}

// personRelative is one entry of persons.relatives.
type personRelative struct {
	CMID       int  `json:"cm_id"`
	IsGuardian bool `json:"is_guardian"`
	IsPrimary  bool `json:"is_primary"`
}

// relativesJSON renders a person's relatives for persons.relatives, "" when there are none.
func relativesJSON(refs []relativeRef) string {
	if len(refs) == 0 {
		return ""
	}
	out := make([]personRelative, 0, len(refs))
	for _, r := range refs {
		out = append(out, personRelative{CMID: r.ID, IsGuardian: r.IsGuardian, IsPrimary: r.IsPrimary})
	}
	raw, err := json.Marshal(out)
	if err != nil {
		return ""
	}
	return string(raw)
}
