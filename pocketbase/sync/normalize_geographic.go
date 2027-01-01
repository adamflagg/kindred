package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"slices"
	"strings"

	"github.com/camp/kindred/pocketbase/fastapi"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Normalization categories
const (
	categoryCity         = "city"
	categorySchool       = "school"
	categoryCongregation = "congregation"
)

// Common filter fragment
const filterYearParam = "year = {:year}"

// NormalizeGeographicSync normalizes geographic data from enrolled attendees
// and stores mappings in normalized_mappings table with person+session keys.
//
// Orchestrates normalization by:
//  1. Loading attendees with person+session data (school/city from persons,
//     congregation from person_custom_values, state/country from household),
//     then geo_overrides (alias, merge, rejected) that count in the year, and the
//     names groups already go by (normalize_geographic_known_names.go)
//  2. Building normalization lookup via Python geo_normalizer (RapidFuzz, static lookups),
//     then joining schools typed without their level to the one near the camper, and
//     synagogue names that several towns have to the one near the family
//  3. Creating person+session mappings (applying alias/merge overrides)
//  4. Preloading existing normalized_mappings for upsert comparison
//  5. Upserting to normalized_mappings with (person, session, category) keys,
//     skipping rejected overrides
//  6. Updating persons.normalized_* columns, which Analytics and the camper lists
//     read, with the same overrides applied
//  7. Deleting orphaned mappings no longer in source data
//  8. Running WAL checkpoint if any records were modified
//  9. Having the spots of new towns abroad looked up (normalize_geographic_towns_abroad.go)
type NormalizeGeographicSync struct {
	App            core.App
	Year           int
	DryRun         bool
	Debug          bool
	Stats          Stats
	SyncSuccessful bool
	ProcessedKeys  map[string]bool // Track processed keys for orphan detection
	APIURL         string          // FastAPI base URL; empty means the configured default (tests point it at a stub)
}

// attendeeGeoData holds geographic data for one attendee
type attendeeGeoData struct {
	PersonPBID     string
	PersonCMID     int
	SessionPBID    string
	SessionCMID    int
	School         string // from persons.school
	City           string // from persons.address.city
	Congregation   string // from person_custom_values (HH-Name of Congregation)
	AddressState   string // from persons.address_state (kindred#2777)
	AddressCountry string // from household billing_country
}

// personSessionMapping holds a computed mapping for person+session
type personSessionMapping struct {
	personPBID      string
	sessionPBID     string
	category        string
	originalValue   string
	normalizedValue string
	confidence      float64
	year            int
	addressState    string // from persons.address_state (kindred#2777)
	addressCountry  string // from household billing_country
	addressCity     string // from persons.address_city
}

// NewNormalizeGeographicSync creates a new normalize geographic sync service
func NewNormalizeGeographicSync(app core.App) *NormalizeGeographicSync {
	return &NormalizeGeographicSync{
		App:           app,
		Year:          0,     // Default: current year from env
		DryRun:        false, // Default: write to database
		ProcessedKeys: make(map[string]bool),
	}
}

// apiBaseURL returns the FastAPI base URL this sync posts to.
func (n *NormalizeGeographicSync) apiBaseURL() string {
	if n.APIURL != "" {
		return n.APIURL
	}
	return getAPIURL()
}

// GetStats returns the current stats
func (n *NormalizeGeographicSync) GetStats() Stats {
	return n.Stats
}

// SetDebug enables or disables debug logging
func (n *NormalizeGeographicSync) SetDebug(debug bool) {
	n.Debug = debug
}

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2334) so a
// unified sync run with dry_run=true reaches the DryRun field that this service's
// Sync() already checks before it writes.
func (n *NormalizeGeographicSync) SetDryRun(dryRun bool) {
	n.DryRun = dryRun
}

// SetYear sets the year for this sync service
func (n *NormalizeGeographicSync) SetYear(year int) {
	n.Year = year
}

// DebugLog logs a message at INFO level only when Debug is enabled
func (n *NormalizeGeographicSync) DebugLog(msg string, args ...any) {
	if n.Debug {
		slog.Info(msg, args...)
	}
}

// Sync executes the geographic normalization
func (n *NormalizeGeographicSync) Sync(ctx context.Context) error {
	n.Stats = Stats{}
	n.SyncSuccessful = false
	n.ProcessedKeys = make(map[string]bool)

	// Determine year
	year := n.Year
	if year == 0 {
		var err error
		year, err = ParseSeasonYear()
		if err != nil {
			return fmt.Errorf("year resolution failed: %w", err)
		}
	}

	slog.Info("Starting geographic normalization",
		"year", year,
		"dry_run", n.DryRun,
	)

	// Steps 1 to 3: work out every camper's names
	season, err := n.nameSeason(ctx, year)
	if err != nil {
		return err
	}
	if season == nil {
		slog.Info("No enrolled attendees found for year", "year", year)
		n.SyncSuccessful = true
		return nil
	}
	mappings := season.mappings

	// Count mappings by category for debugging
	categoryCount := make(map[string]int)
	for _, m := range mappings {
		categoryCount[m.category]++
	}
	slog.Info("Created person+session mappings",
		"total_mappings", len(mappings),
		"city_mappings", categoryCount[categoryCity],
		"school_mappings", categoryCount[categorySchool],
		"congregation_mappings", categoryCount[categoryCongregation],
	)

	if n.DryRun {
		slog.Info("Dry run mode - computed but not writing")
		n.SyncSuccessful = true
		return nil
	}

	// Step 4: Preload existing mappings for upsert
	existingMappings, err := n.preloadExistingMappings(year)
	if err != nil {
		return fmt.Errorf("preloading existing mappings: %w", err)
	}

	// Step 5: Upsert normalized_mappings
	if err := n.upsertPersonSessionMappings(ctx, mappings, existingMappings, year, season.rejected); err != nil {
		return fmt.Errorf("upserting normalized mappings: %w", err)
	}

	// Step 6: Update the persons.normalized_* columns Analytics and the camper lists read
	if err := n.updatePersonsNormalized(
		ctx, season.lookup, season.aliases, season.merges, season.attendees, year,
	); err != nil {
		return fmt.Errorf("updating persons normalized: %w", err)
	}

	// Mark sync as successful before orphan deletion
	n.SyncSuccessful = true

	// Step 7: Delete orphaned mappings
	deleted, orphanErr := n.deleteOrphans(existingMappings, year)
	n.Stats.Deleted = deleted

	// Step 8: WAL checkpoint BEFORE the error return below -- the upserts above have
	// already written by this point, and the refusal path can fire on a
	// non-empty computed set (a PARTIAL collapse), which is exactly the case
	// where writes already happened.
	if n.Stats.Created > 0 || n.Stats.Updated > 0 || n.Stats.Deleted > 0 {
		if err := n.forceWALCheckpoint(); err != nil {
			slog.Warn("WAL checkpoint failed", "error", err)
		}
	}

	if orphanErr != nil {
		return wrapOrphanSweepError(orphanErr)
	}

	// Step 9: Have the spots of new towns abroad looked up
	n.findTownsAbroad(ctx, year)

	slog.Info("Geographic normalization completed",
		"year", year,
		"created", n.Stats.Created,
		"updated", n.Stats.Updated,
		"skipped", n.Stats.Skipped,
		"deleted", n.Stats.Deleted,
		"errors", n.Stats.Errors,
	)

	return nil
}

// namedSeason is one season's campers and the names they come to. Nothing of it is stored yet.
type namedSeason struct {
	attendees []attendeeGeoData
	lookup    *normalizationLookup
	aliases   map[string]map[string]string
	merges    map[string]map[string]string
	rejected  map[string]map[string]bool
	mappings  []*personSessionMapping
}

// nameSeason works out a season's names from what families typed and what staff saved, and writes nothing.
// It returns nil for a season with nobody enrolled.
func (n *NormalizeGeographicSync) nameSeason(ctx context.Context, year int) (*namedSeason, error) {
	// Step 1: Load enrolled attendees with geographic data
	var season namedSeason
	var err error
	season.attendees, err = n.loadAttendeeGeoData(ctx, year)
	if err != nil {
		return nil, fmt.Errorf("loading attendee geo data: %w", err)
	}
	if len(season.attendees) == 0 {
		return nil, nil //nolint:nilnil // nobody enrolled is an answer, not an error
	}

	// Step 1b: Load the geo_overrides (alias + merge + rejected) that count in the year
	// Going on without them would write every merge and rename back to the old name,
	// and bring rejected names back, so a failed load ends the run before any write.
	season.aliases, season.merges, season.rejected, err = n.loadGeoOverrides(year)
	if err != nil {
		return nil, err
	}
	names, err := n.knownNames(ctx, year)
	if err != nil {
		return nil, err
	}

	// Step 2: Build normalization lookup maps from all unique values
	season.lookup, err = n.buildNormalizationLookup(ctx, season.attendees, names)
	if err != nil {
		return nil, fmt.Errorf("building normalization lookup: %w", err)
	}
	err = n.joinSchoolLevels(
		ctx, season.lookup, season.attendees, season.aliases, season.merges, season.rejected, year)
	if err != nil {
		return nil, fmt.Errorf("joining schools typed without their level: %w", err)
	}
	err = n.placeSharedCongregations(ctx, season.lookup, season.attendees, season.aliases, season.merges, year)
	if err != nil {
		return nil, fmt.Errorf("finding the synagogue near each family: %w", err)
	}

	// Step 3: Create person+session mappings
	season.mappings = n.createPersonSessionMappings(
		season.attendees, season.lookup, season.aliases, season.merges, year)
	return &season, nil
}

// loadAttendeeGeoData loads enrolled attendees with their geographic data
func (n *NormalizeGeographicSync) loadAttendeeGeoData(ctx context.Context, year int) ([]attendeeGeoData, error) {
	var result []attendeeGeoData

	// Load congregation field definition IDs
	congregationFieldIDs, err := n.congregationFieldIDs()
	if err != nil {
		slog.Warn("Could not find congregation field definition", "error", err)
		// Continue without congregation data
	}

	// Load person congregations from person_custom_values
	congregationByPersonPBID := make(map[string]string)
	if len(congregationFieldIDs) > 0 {
		congregationByPersonPBID, err = n.loadPersonCongregations(year, congregationFieldIDs)
		if err != nil {
			slog.Warn("Could not load person congregations", "error", err)
			// Continue without congregation data
		}
	}

	// Load all attendees for the year regardless of enrollment status.
	// Normalization is cheap (local fuzzy matching) and benefits all attendees:
	// waitlisted campers get clean data, and more data points improve clustering.
	// So are the sign-ups of a cancelled session, for the same reason: Geo Data decides whom it counts.
	// NG-02: a retired enrollment is not loaded, as a deleted one was not.
	filter := liveRowsFilter(filterYearParam)
	filterParams := dbx.Params{"year": year}
	page := 1
	perPage := 500

	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		default:
		}

		records, err := n.App.FindRecordsByFilter(
			"attendees",
			filter,
			"-created",
			perPage,
			(page-1)*perPage,
			filterParams,
		)
		if err != nil {
			return nil, fmt.Errorf("querying attendees page %d: %w", page, err)
		}

		// Expand person and session relations
		if errs := n.App.ExpandRecords(records, []string{"person", "session"}, nil); len(errs) > 0 {
			slog.Warn("Some relation expansions failed", "page", page, "errors", errs)
		}

		// Expand both possible household sources on person records. persons.go
		// (kindred#2777) writes address_city/address_state from whichever of
		// "household" (the person's own) or "primary_childhood_household" has a
		// billing city, in an age-based priority order -- falling back to
		// PrimaryMailingAddress when neither household has one -- so
		// address_state can be read straight off the person record, but
		// address_country isn't stored there and has to be picked from the
		// matching household below (blank when the mailing-address fallback
		// fired, since neither household supplied the city in that case).
		var personRecords []*core.Record
		for _, record := range records {
			if pr := record.ExpandedOne("person"); pr != nil {
				personRecords = append(personRecords, pr)
			}
		}
		if len(personRecords) > 0 {
			householdExpands := []string{"household", "primary_childhood_household"}
			if errs := n.App.ExpandRecords(personRecords, householdExpands, nil); len(errs) > 0 {
				slog.Warn("Some household expansions failed", "page", page, "errors", errs)
			}
		}

		for _, record := range records {
			// Get person expand
			personRecord := record.ExpandedOne("person")
			if personRecord == nil {
				continue
			}

			// Get session expand
			sessionRecord := record.ExpandedOne("session")
			if sessionRecord == nil {
				continue
			}

			data := attendeeGeoData{
				PersonPBID:   personRecord.Id,
				PersonCMID:   int(personRecord.GetFloat("cm_id")),
				SessionPBID:  sessionRecord.Id,
				SessionCMID:  int(sessionRecord.GetFloat("cm_id")),
				School:       personRecord.GetString("school"),
				City:         personRecord.GetString("address_city"),
				AddressState: personRecord.GetString("address_state"),
			}

			// address_country isn't a persons column, so find it from whichever
			// household actually supplied address_city (kindred#2777) -- checking
			// households in the SAME age-based priority order persons.go used to
			// pick the city (adultAgeCutoff, same package), then confirming by
			// billing_city. Checking a fixed "own household first" order here
			// (independent of age) let a coincidental city match on the WRONG
			// household win whenever both households share the same billing_city
			// text but disagree on country -- flagged by CodeRabbit on this PR.
			if data.City != "" {
				sourceOrder := []string{"primary_childhood_household", "household"}
				if personRecord.GetFloat("age") >= adultAgeCutoff {
					sourceOrder = []string{"household", "primary_childhood_household"}
				}
				for _, source := range sourceOrder {
					household := personRecord.ExpandedOne(source)
					if household != nil && household.GetString("billing_city") == data.City {
						data.AddressCountry = household.GetString("billing_country")
						break
					}
				}
			}

			// Get congregation from person_custom_values
			if congregation, ok := congregationByPersonPBID[personRecord.Id]; ok {
				data.Congregation = congregation
			}

			result = append(result, data)
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	// Debug: count how many records have each field populated
	withCity := 0
	withSchool := 0
	withCongregation := 0
	for i := range result {
		if result[i].City != "" {
			withCity++
		}
		if result[i].School != "" {
			withSchool++
		}
		if result[i].Congregation != "" {
			withCongregation++
		}
	}
	slog.Info("Loaded attendee geographic data (field counts)",
		"total", len(result),
		"with_city", withCity,
		"with_school", withSchool,
		"with_congregation", withCongregation,
	)

	return result, nil
}

// congregationFieldIDs returns the PocketBase ID of every question questionName calls the congregation
// one: there are two when staff retire it by rewording it and ask it again under the old name. The one
// with the known CampMinder number comes last, so its answer wins where a person has both.
func (n *NormalizeGeographicSync) congregationFieldIDs() ([]string, error) {
	records, err := n.App.FindAllRecords("custom_field_defs")
	if err != nil {
		return nil, fmt.Errorf("finding the congregation question: %w", err)
	}
	var ids []string
	for _, record := range records {
		switch {
		case questionName(record) != congregationQuestion:
		case record.GetInt("cm_id") == congregationQuestionCMID:
			ids = append(ids, record.Id)
		default:
			ids = slices.Insert(ids, 0, record.Id)
		}
	}
	if len(ids) == 0 {
		return nil, fmt.Errorf("congregation field not found")
	}
	return ids, nil
}

// loadPersonCongregations loads congregation values from person_custom_values, a later question's over an
// earlier one's. If one can't be read it returns none: half the answers would clear the rest.
func (n *NormalizeGeographicSync) loadPersonCongregations(year int, fieldIDs []string) (map[string]string, error) {
	result := make(map[string]string)

	for _, fieldID := range fieldIDs {
		filter := `field_definition = {:fieldID} && year = {:year} && value != ""`
		filterParams := dbx.Params{"fieldID": fieldID, "year": year}
		page := 1
		perPage := 500

		for {
			records, err := n.App.FindRecordsByFilter(
				"person_custom_values",
				filter,
				"-created",
				perPage,
				(page-1)*perPage,
				filterParams,
			)
			if err != nil {
				return nil, fmt.Errorf("querying person_custom_values page %d: %w", page, err)
			}

			for _, record := range records {
				personPBID := record.GetString("person")
				value := record.GetString("value")
				if personPBID != "" && value != "" {
					result[personPBID] = value
				}
			}

			if len(records) < perPage {
				break
			}
			page++
		}
	}

	slog.Info("Loaded person congregations", "count", len(result))
	return result, nil
}

// loadGeoOverrides loads alias, merge, and rejected overrides from the geo_overrides table.
// "Create new" in the Resolve box saves a canonical row that also names the old
// spelling (raw_value); that row renames, so it joins the aliases.
// The aliases and merges returned never form a loop (see redirect below).
// Returns:
//   - aliasOverrides: category -> (lowercase raw_value -> canonical_name)
//   - mergeOverrides: category -> (canonical_name -> merged_into)
//   - rejectedOverrides: category -> (lowercase canonical_name -> true)
func (n *NormalizeGeographicSync) loadGeoOverrides(year int) (
	aliasOverrides map[string]map[string]string,
	mergeOverrides map[string]map[string]string,
	rejectedOverrides map[string]map[string]bool,
	err error,
) {
	aliasOverrides = map[string]map[string]string{
		categoryCity: {}, categorySchool: {}, categoryCongregation: {},
	}
	mergeOverrides = map[string]map[string]string{
		categoryCity: {}, categorySchool: {}, categoryCongregation: {},
	}
	rejectedOverrides = map[string]map[string]bool{
		categoryCity: {}, categorySchool: {}, categoryCongregation: {},
	}

	// The loop below overwrites on each hit, so the row that decides has to come last.
	records, findErr := n.savesFor(year)
	if findErr != nil {
		return aliasOverrides, mergeOverrides, rejectedOverrides, findErr
	}

	forget := func(cat, name string) {
		// An alias that only fixed the name's capitals leads to it, not away from it, so it stays.
		if key := strings.ToLower(name); aliasOverrides[cat][key] != name {
			delete(aliasOverrides[cat], key)
		}
		delete(mergeOverrides[cat], name)
	}
	// redirect saves "from is now called to". Rows come oldest first, so this one is
	// the newest word on both names: it replaces whatever from did before, and if to
	// used to lead back to from, to stops there. Otherwise a merge made both ways
	// would swap the two names' campers instead of joining them.
	redirect := func(overrides map[string]map[string]string, cat, key, from, to string) {
		if from == "" || to == "" || from == to || overrides[cat] == nil {
			return
		}
		forget(cat, from)
		if strings.EqualFold(followOverrides(to, cat, aliasOverrides, mergeOverrides), from) {
			forget(cat, to)
		}
		overrides[cat][key] = to
	}

	for _, record := range records {
		cat := record.GetString("category")
		overrideType := record.GetString("override_type")

		switch overrideType {
		case "alias", "canonical":
			rawValue := record.GetString("raw_value")
			redirect(aliasOverrides, cat, strings.ToLower(rawValue), rawValue, record.GetString("canonical_name"))
		case "merge":
			canonical := record.GetString("canonical_name")
			redirect(mergeOverrides, cat, canonical, canonical, record.GetString("merged_into"))
		case "rejected":
			// Rejections carry forward permanently across years. To un-reject a canonical,
			// delete the rejection record from geo_overrides — there is no override mechanism.
			name := record.GetString("canonical_name")
			if name != "" {
				if rejectedOverrides[cat] == nil {
					rejectedOverrides[cat] = make(map[string]bool)
				}
				rejectedOverrides[cat][strings.ToLower(name)] = true
			}
		}
	}

	aliasCount := len(aliasOverrides[categoryCity]) +
		len(aliasOverrides[categorySchool]) + len(aliasOverrides[categoryCongregation])
	mergeCount := len(mergeOverrides[categoryCity]) +
		len(mergeOverrides[categorySchool]) + len(mergeOverrides[categoryCongregation])
	rejectedCount := len(rejectedOverrides[categoryCity]) +
		len(rejectedOverrides[categorySchool]) + len(rejectedOverrides[categoryCongregation])
	if aliasCount > 0 || mergeCount > 0 || rejectedCount > 0 {
		slog.Info("Loaded geo_overrides", "aliases", aliasCount, "merges", mergeCount, "rejected", rejectedCount)
	}

	return aliasOverrides, mergeOverrides, rejectedOverrides, nil
}

// geoContext holds the first-seen address state and country for a geographic value.
// Used to pass location context to the Python normalizer for country-aware matching.
type geoContext struct {
	State   string `json:"state"`
	Country string `json:"country"`
}

// geoLookupKey is a composite key for deduplicating geographic values.
// Using (Value, State, Country) ensures that "Springfield, IL" and
// "Springfield, MO" are treated as separate entries rather than collapsing
// to first-seen context.
type geoLookupKey struct {
	Value   string
	State   string
	Country string
}

// valueWithContext is the JSON structure sent to the Python normalizer.
// Each value includes its address context so the normalizer can apply
// country-specific matching rules (e.g., skip normalization for non-US cities).
type valueWithContext struct {
	Value   string `json:"value"`
	State   string `json:"state"`
	Country string `json:"country"`
}

// normalizedEntry holds a canonical value and its confidence from Python normalizer
type normalizedEntry struct {
	Canonical  string
	Confidence float64
}

// normalizationLookup maps original values to normalized entries per category
type normalizationLookup struct {
	city         map[string]normalizedEntry // cityLookupKey(city, state, country) → {canonical, confidence}
	cityByState  map[string]normalizedEntry // cityLookupKey(city, state, "") → entry, only where every country agrees
	school       map[string]normalizedEntry
	schoolByTown map[answerTownKey]string // the listed school near that town, where the answer is one (joinSchoolLevels)
	congregation map[string]normalizedEntry
	// the name for a family in that town, where it isn't the one in congregation (placeSharedCongregations)
	congregationByTown map[answerTownKey]string
}

// pythonNormalizedResult represents the JSON response from the geo-normalize API
type pythonNormalizedResult struct {
	Canonical  string  `json:"canonical"`
	Confidence float64 `json:"confidence"`
}

// geoNormalizeRequest is the JSON body for the geo-normalize API
type geoNormalizeRequest struct {
	Category string             `json:"category"`
	Values   []valueWithContext `json:"values"`
	Names    []knownName        `json:"names,omitempty"`
}

// callGeoNormalizeAPI calls the FastAPI geo-normalize endpoint
func callGeoNormalizeAPI(
	ctx context.Context, apiURL, category string, names []knownName, values []valueWithContext,
) (map[string]pythonNormalizedResult, error) {
	reqBody := geoNormalizeRequest{
		Category: category,
		Values:   values,
		Names:    names,
	}

	bodyBytes, err := json.Marshal(reqBody)
	if err != nil {
		return nil, fmt.Errorf("marshaling request: %w", err)
	}

	endpoint := apiURL + "/api/internal/geo-normalize"
	req, err := fastapi.NewInternalRequest(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, fmt.Errorf("building geo-normalize request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := geoNormalizeClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("calling geo-normalize API: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("reading response: %w", err)
	}

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("geo-normalize API returned %d: %s", resp.StatusCode, string(respBody))
	}

	var results map[string]pythonNormalizedResult
	if err := json.Unmarshal(respBody, &results); err != nil {
		return nil, fmt.Errorf("parsing geo-normalize response: %w", err)
	}

	return results, nil
}

// normalizeWithPython calls the FastAPI geo-normalize endpoint for fuzzy matching.
func (n *NormalizeGeographicSync) normalizeWithPython(
	ctx context.Context, valuesWithContext map[geoLookupKey]geoContext, category string, names []knownName,
) (map[string]normalizedEntry, error) {
	if len(valuesWithContext) == 0 {
		return make(map[string]normalizedEntry), nil
	}

	// Build context array for API request
	contextValues := sortedContextValues(valuesWithContext)

	apiURL := n.apiBaseURL()
	results, err := callGeoNormalizeAPI(ctx, apiURL, category, names, contextValues)
	if err != nil {
		return nil, err
	}

	// Convert to normalizedEntry map (preserving confidence from API). An answer the reply leaves out
	// names no place ("n/a"): it stays in the map with no name, unlike one that was never asked about.
	result := make(map[string]normalizedEntry)
	for key := range valuesWithContext {
		result[key.Value] = normalizedEntry{}
	}
	for original, normalized := range results {
		result[original] = normalizedEntry(normalized)
	}

	return result, nil
}

// sortedContextValues flattens the unique-value map into a request body in a
// fixed order. Go map iteration is random, so without the sort two identical
// runs would send differently ordered requests.
func sortedContextValues(values map[geoLookupKey]geoContext) []valueWithContext {
	out := make([]valueWithContext, 0, len(values))
	for key, geoCtx := range values {
		out = append(out, valueWithContext{Value: key.Value, State: geoCtx.State, Country: geoCtx.Country})
	}
	slices.SortFunc(out, func(a, b valueWithContext) int {
		return strings.Compare(
			a.Value+"\x00"+a.State+"\x00"+a.Country,
			b.Value+"\x00"+b.State+"\x00"+b.Country,
		)
	})
	return out
}

// cityLookupKey is the identity of a city in the normalization lookup. The
// normalizer's response is keyed on the bare city value, so two same-named
// cities in different states cannot share one response; the lookup is keyed
// on (city, state, country) instead.
func cityLookupKey(city, state, country string) string {
	return city + "\x00" + state + "\x00" + country
}

// normalizeCitiesByContext normalizes cities one (state, country) group per
// request, so every response is keyed on a bare value that is unique within
// its request, and returns the entries keyed by cityLookupKey. Groups and the
// values inside them are sent in sorted order, so the result does not depend
// on map iteration order. The service clusters unknown spellings within one
// request, so that clustering now runs per (state, country) group.
//
// Abroad a country is one group. The normalizer reads no state there, and what
// families put in that box ("", "Israel") would keep "tel aviv" from "Tel Aviv".
func (n *NormalizeGeographicSync) normalizeCitiesByContext(
	ctx context.Context, cities map[geoLookupKey]geoContext, names []knownName,
) (map[string]normalizedEntry, error) {
	result := make(map[string]normalizedEntry)
	if len(cities) == 0 {
		return result, nil
	}

	groups := make(map[geoContext]map[geoLookupKey]geoContext)
	for key, geoCtx := range cities {
		group := geoCtx
		if !isUSOrUnknown(group.Country) {
			group.State = ""
		}
		if groups[group] == nil {
			groups[group] = make(map[geoLookupKey]geoContext)
		}
		groups[group][key] = geoCtx
	}
	contexts := make([]geoContext, 0, len(groups))
	for geoCtx := range groups {
		contexts = append(contexts, geoCtx)
	}
	slices.SortFunc(contexts, func(a, b geoContext) int {
		return strings.Compare(a.State+"\x00"+a.Country, b.State+"\x00"+b.Country)
	})

	apiURL := n.apiBaseURL()
	for _, geoCtx := range contexts {
		results, err := callGeoNormalizeAPI(ctx, apiURL, categoryCity, names, sortedContextValues(groups[geoCtx]))
		if err != nil {
			return nil, err
		}
		for key := range groups[geoCtx] {
			// One left out of the reply names no place, as in normalizeWithPython
			result[cityLookupKey(key.Value, key.State, key.Country)] = normalizedEntry(results[key.Value])
		}
	}
	return result, nil
}

// cityStateIndex maps each (city, state) to its entry when every country seen
// for it normalized to the same canonical, and omits it otherwise. It serves
// persons with no attendee row this year, whose country is unknown.
func cityStateIndex(
	cities map[geoLookupKey]geoContext, lookup map[string]normalizedEntry,
) map[string]normalizedEntry {
	index := make(map[string]normalizedEntry)
	ambiguous := make(map[string]bool)
	for key := range cities {
		entry, ok := lookup[cityLookupKey(key.Value, key.State, key.Country)]
		if !ok {
			continue
		}
		k := cityLookupKey(key.Value, key.State, "")
		if prev, seen := index[k]; seen && prev.Canonical != entry.Canonical {
			ambiguous[k] = true
		}
		index[k] = entry
	}
	for k := range ambiguous {
		delete(index, k)
	}
	return index
}

// buildNormalizationLookup builds lookup maps from unique values
// Uses Python RapidFuzz for advanced fuzzy matching
func (n *NormalizeGeographicSync) buildNormalizationLookup(
	ctx context.Context, data []attendeeGeoData, names map[string][]knownName,
) (*normalizationLookup, error) {
	// Collect unique values per category keyed by (value, state, country)
	// so that "Springfield, IL" and "Springfield, MO" are separate entries.
	uniqueCities := make(map[geoLookupKey]geoContext)
	uniqueSchools := make(map[geoLookupKey]geoContext)
	uniqueCongregations := make(map[geoLookupKey]geoContext)

	for i := range data {
		d := &data[i]
		if d.City != "" {
			cityKey := geoLookupKey{Value: d.City, State: d.AddressState, Country: d.AddressCountry}
			if _, exists := uniqueCities[cityKey]; !exists {
				uniqueCities[cityKey] = geoContext{State: d.AddressState, Country: d.AddressCountry}
			}
		}
		if d.School != "" {
			schoolKey := geoLookupKey{Value: d.School, State: d.AddressState, Country: d.AddressCountry}
			if _, exists := uniqueSchools[schoolKey]; !exists {
				uniqueSchools[schoolKey] = geoContext{State: d.AddressState, Country: d.AddressCountry}
			}
		}
		if d.Congregation != "" {
			congKey := geoLookupKey{Value: d.Congregation, State: d.AddressState, Country: d.AddressCountry}
			if _, exists := uniqueCongregations[congKey]; !exists {
				uniqueCongregations[congKey] = geoContext{State: d.AddressState, Country: d.AddressCountry}
			}
		}
	}

	// Debug: log unique counts before normalization
	slog.Info("Unique values collected",
		"cities", len(uniqueCities),
		"schools", len(uniqueSchools),
		"congregations", len(uniqueCongregations),
	)

	lookup := &normalizationLookup{
		city:         make(map[string]normalizedEntry),
		school:       make(map[string]normalizedEntry),
		congregation: make(map[string]normalizedEntry),
	}

	if len(uniqueCities) > 0 {
		result, err := n.normalizeCitiesByContext(ctx, uniqueCities, names[categoryCity])
		if err != nil {
			return nil, fmt.Errorf("normalizing cities: %w", err)
		}
		lookup.city = result
		lookup.cityByState = cityStateIndex(uniqueCities, result)
	}

	if len(uniqueSchools) > 0 {
		result, err := n.normalizeWithPython(ctx, uniqueSchools, categorySchool, names[categorySchool])
		if err != nil {
			return nil, fmt.Errorf("normalizing schools: %w", err)
		}
		lookup.school = result
	}

	if len(uniqueCongregations) > 0 {
		result, err := n.normalizeWithPython(ctx, uniqueCongregations, categoryCongregation, names[categoryCongregation])
		if err != nil {
			return nil, fmt.Errorf("normalizing congregations: %w", err)
		}
		lookup.congregation = result
	}

	return lookup, nil
}

// createPersonSessionMappings creates mappings for each person+session.
// Alias overrides take priority over fuzzy match; merge redirects are applied after.
func (n *NormalizeGeographicSync) createPersonSessionMappings(
	data []attendeeGeoData,
	lookup *normalizationLookup,
	aliasOverrides map[string]map[string]string,
	mergeOverrides map[string]map[string]string,
	year int,
) []*personSessionMapping {
	var mappings []*personSessionMapping

	for i := range data {
		d := &data[i]
		// School mapping
		if d.School != "" {
			town := lookup.cityName(d.City, d.AddressState, d.AddressCountry, aliasOverrides, mergeOverrides)
			normalized, confidence := lookup.schoolName(d.School, town, aliasOverrides, mergeOverrides)
			if normalized != "" {
				mappings = append(mappings, &personSessionMapping{
					personPBID:      d.PersonPBID,
					sessionPBID:     d.SessionPBID,
					category:        categorySchool,
					originalValue:   d.School,
					normalizedValue: normalized,
					confidence:      confidence,
					year:            year,
					addressState:    d.AddressState,
					addressCountry:  d.AddressCountry,
					addressCity:     d.City,
				})
			}
		}

		// City mapping
		if d.City != "" {
			normalized, confidence := resolveValueKeyed(
				d.City, cityLookupKey(d.City, d.AddressState, d.AddressCountry),
				categoryCity, lookup.city, aliasOverrides, mergeOverrides)
			if normalized != "" {
				mappings = append(mappings, &personSessionMapping{
					personPBID:      d.PersonPBID,
					sessionPBID:     d.SessionPBID,
					category:        categoryCity,
					originalValue:   d.City,
					normalizedValue: normalized,
					confidence:      confidence,
					year:            year,
					addressState:    d.AddressState,
					addressCountry:  d.AddressCountry,
					addressCity:     d.City,
				})
			}
		}

		// Congregation mapping
		if d.Congregation != "" {
			normalized, confidence := lookup.congregationName(
				d.Congregation, lookup.congregationTown(d), aliasOverrides, mergeOverrides)
			if normalized != "" {
				mappings = append(mappings, &personSessionMapping{
					personPBID:      d.PersonPBID,
					sessionPBID:     d.SessionPBID,
					category:        categoryCongregation,
					originalValue:   d.Congregation,
					normalizedValue: normalized,
					confidence:      confidence,
					year:            year,
					addressState:    d.AddressState,
					addressCountry:  d.AddressCountry,
					addressCity:     d.City,
				})
			}
		}
	}

	return mappings
}

// preloadExistingMappings loads all existing normalized_mappings for the year
func (n *NormalizeGeographicSync) preloadExistingMappings(year int) (map[string]*core.Record, error) {
	existingRecords := make(map[string]*core.Record)

	filter := filterYearParam
	filterParams := dbx.Params{"year": year}
	page := 1
	perPage := 500

	for {
		records, err := n.App.FindRecordsByFilter(
			"normalized_mappings",
			filter,
			"-created",
			perPage,
			(page-1)*perPage,
			filterParams,
		)
		if err != nil {
			return nil, fmt.Errorf("querying existing mappings page %d: %w", page, err)
		}

		for _, record := range records {
			// Use person+session+category as key for new schema
			personPBID := record.GetString("person")
			sessionPBID := record.GetString("session")
			category := record.GetString("category")

			if personPBID != "" && sessionPBID != "" {
				// New schema: key by person+session+category
				key := fmt.Sprintf("%s:%s:%s", personPBID, sessionPBID, category)
				existingRecords[key] = record
			} else {
				// Old schema: key by category+original+year (for migration)
				originalValue := record.GetString("original_value")
				key := fmt.Sprintf("%s:%s:%d", category, originalValue, year)
				existingRecords[key] = record
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	slog.Info("Loaded existing normalized_mappings", "count", len(existingRecords), "year", year)
	return existingRecords, nil
}

// upsertPersonSessionMappings upserts mappings with person+session keys.
// Rejected canonicals (from rejectedOverrides) are silently skipped.
func (n *NormalizeGeographicSync) upsertPersonSessionMappings(
	ctx context.Context,
	mappings []*personSessionMapping,
	existingMappings map[string]*core.Record,
	year int,
	rejectedOverrides map[string]map[string]bool,
) error {
	col, err := n.App.FindCollectionByNameOrId("normalized_mappings")
	if err != nil {
		return fmt.Errorf("finding normalized_mappings collection: %w", err)
	}

	for _, m := range mappings {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		// Skip rejected canonicals
		if rejected, ok := rejectedOverrides[m.category]; ok {
			if rejected[strings.ToLower(m.normalizedValue)] {
				slog.Debug("skipping rejected canonical",
					"category", m.category,
					"normalized_value", m.normalizedValue)
				continue
			}
		}

		key := fmt.Sprintf("%s:%s:%s", m.personPBID, m.sessionPBID, m.category)
		n.ProcessedKeys[key] = true

		// Build record data
		recordData := map[string]any{
			"person":           m.personPBID,
			"session":          m.sessionPBID,
			"category":         m.category,
			"original_value":   m.originalValue,
			"normalized_value": m.normalizedValue,
			"confidence":       m.confidence,
			"year":             year,
			"address_state":    m.addressState,
			"address_country":  m.addressCountry,
			"address_city":     m.addressCity,
		}

		existing := existingMappings[key]
		if existing != nil {
			// Check if update needed
			if n.personSessionMappingNeedsUpdate(existing, recordData) {
				for field, value := range recordData {
					existing.Set(field, value)
				}
				if err := n.App.Save(existing); err != nil {
					slog.Error("Error updating normalized mapping",
						"person", m.personPBID,
						"session", m.sessionPBID,
						"category", m.category,
						"error", err)
					n.Stats.Errors++
					continue
				}
				n.Stats.Updated++
			} else {
				n.Stats.Skipped++
			}
		} else {
			// Create new record
			record := core.NewRecord(col)
			for field, value := range recordData {
				record.Set(field, value)
			}
			if err := n.App.Save(record); err != nil {
				slog.Error("Error creating normalized mapping",
					"person", m.personPBID,
					"session", m.sessionPBID,
					"category", m.category,
					"error", err)
				n.Stats.Errors++
				continue
			}
			n.Stats.Created++
		}
	}

	return nil
}

// personSessionMappingNeedsUpdate checks if a mapping record needs updating
func (n *NormalizeGeographicSync) personSessionMappingNeedsUpdate(
	existing *core.Record,
	newData map[string]any,
) bool {
	// Compare normalized_value
	newNormalized, _ := newData["normalized_value"].(string)
	if existing.GetString("normalized_value") != newNormalized {
		return true
	}
	// Compare original_value
	newOriginal, _ := newData["original_value"].(string)
	if existing.GetString("original_value") != newOriginal {
		return true
	}
	// Compare address_state
	if existing.GetString("address_state") != fmt.Sprint(newData["address_state"]) {
		return true
	}
	// Compare address_country
	if existing.GetString("address_country") != fmt.Sprint(newData["address_country"]) {
		return true
	}
	// Compare address_city
	if existing.GetString("address_city") != fmt.Sprint(newData["address_city"]) {
		return true
	}
	// Compare confidence with epsilon for float precision
	const epsilon = 0.0001
	existingConf := 0.0
	if c, ok := existing.Get("confidence").(float64); ok {
		existingConf = c
	}
	newConf, _ := newData["confidence"].(float64)
	return math.Abs(existingConf-newConf) > epsilon
}

// updatePersonsNormalized updates the normalized_* columns on persons records.
// Analytics, its drilldowns and the camper lists read these columns and nothing
// else, so every name goes through the same aliases and merges as the mappings.
//
// A rejected name is still written: which name its campers should read instead is
// undecided.
//
// A person whose answer is now blank gets the column emptied, unless the whole season
// reads blank: that is a short read, not a camp of removed answers.
func (n *NormalizeGeographicSync) updatePersonsNormalized(
	ctx context.Context,
	lookup *normalizationLookup,
	aliasOverrides, mergeOverrides map[string]map[string]string,
	attendeeData []attendeeGeoData,
	year int,
) error {
	// Build person PBID → raw congregation map from attendee data
	// (congregation comes from person_custom_values, not persons table)
	congregationByPerson := make(map[string]string)
	geoByPerson := make(map[string]*attendeeGeoData)
	for i := range attendeeData {
		if _, seen := geoByPerson[attendeeData[i].PersonPBID]; !seen {
			geoByPerson[attendeeData[i].PersonPBID] = &attendeeData[i]
		}
		if attendeeData[i].Congregation != "" {
			congregationByPerson[attendeeData[i].PersonPBID] = attendeeData[i].Congregation
		}
	}

	clearCity, err := n.anyoneHas("address_city", year)
	if err != nil {
		return err
	}
	clearSchool, err := n.anyoneHas("school", year)
	if err != nil {
		return err
	}
	// The congregation read only warns when it fails, and then holds no answers at all.
	clearCongregation := len(congregationByPerson) > 0

	filter := filterYearParam
	filterParams := dbx.Params{"year": year}
	page := 1
	perPage := 500
	updatedCount := 0

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		records, err := n.App.FindRecordsByFilter(
			"persons",
			filter,
			"-created",
			perPage,
			(page-1)*perPage,
			filterParams,
		)
		if err != nil {
			return fmt.Errorf("querying persons page %d: %w", page, err)
		}

		for _, record := range records {
			needsUpdate := false
			set := func(column, name string) {
				if record.GetString(column) != name {
					record.Set(column, name)
					needsUpdate = true
				}
			}
			// An answer the normalizer never saw leaves the column as it is. One it read as no answer empties it.
			setResolved := func(column, name string, seen bool) {
				if name != "" || seen {
					set(column, name)
				}
			}

			// City
			town := ""
			if city := record.GetString("address_city"); city != "" {
				// Country is not a persons column; take it from the attendee row
				// the mapping step used, so both resolve the same key. A person
				// with no attendee row this year (a parent, a sibling) has no
				// country, so it falls back to the (city, state) match, used
				// only when every country agrees on one canonical.
				state := record.GetString("address_state")
				if g := geoByPerson[record.Id]; g != nil && g.City == city {
					town = lookup.cityName(city, state, g.AddressCountry, aliasOverrides, mergeOverrides)
				}
				if town == "" {
					town = lookup.cityNameAnyCountry(city, state, aliasOverrides, mergeOverrides)
				}
				_, seen := lookup.cityByState[cityLookupKey(city, state, "")]
				setResolved("normalized_city", town, seen)
			} else if clearCity {
				set("normalized_city", "")
			}

			// School
			if school := record.GetString("school"); school != "" {
				name, _ := lookup.schoolName(school, town, aliasOverrides, mergeOverrides)
				_, seen := lookup.school[school]
				setResolved("normalized_school", name, seen)
			} else if clearSchool {
				set("normalized_school", "")
			}

			// Congregation (from person_custom_values via attendee data)
			if congregation, ok := congregationByPerson[record.Id]; ok {
				familyTown := lookup.congregationTown(geoByPerson[record.Id])
				name, _ := lookup.congregationName(congregation, familyTown, aliasOverrides, mergeOverrides)
				_, seen := lookup.congregation[congregation]
				setResolved("normalized_congregation", name, seen)
			} else if clearCongregation && geoByPerson[record.Id] != nil {
				// Nobody else's answer is read, so a parent's blank means nothing.
				set("normalized_congregation", "")
			}

			if needsUpdate {
				if err := n.App.Save(record); err != nil {
					slog.Error("Error updating persons normalized fields",
						"id", record.Id,
						"error", err)
					n.Stats.Errors++
					continue
				}
				updatedCount++
			}
		}

		if len(records) < perPage {
			break
		}
		page++
	}

	n.DebugLog("Updated persons normalized fields", "count", updatedCount)
	return nil
}

// anyoneHas reports whether any person of the season has a value in the persons column.
func (n *NormalizeGeographicSync) anyoneHas(column string, year int) (bool, error) {
	records, err := n.App.FindRecordsByFilter(
		"persons", filterYearParam+" && "+column+" != ''", "", 1, 0, dbx.Params{"year": year})
	if err != nil {
		return false, fmt.Errorf("looking for any %s: %w", column, err)
	}
	return len(records) > 0, nil
}

// deleteOrphans removes mappings that weren't processed (no longer in source data).
//
// Refuses when the computed set is too small to be believed against the rows
// on disk: that combination is always a broken input, and sweeping on it
// deletes the season's mappings and reports success (kindred#2257,
// kindred#2283). The rule lives in OrphanSweepGuard so there is one
// implementation, not an eighth copy.
func (n *NormalizeGeographicSync) deleteOrphans(existingMappings map[string]*core.Record, year int) (int, error) {
	if !n.SyncSuccessful {
		slog.Info("Skipping orphan deletion due to sync failure")
		return 0, nil
	}

	guard := OrphanSweepGuard{
		Entity:   "normalized_mappings",
		Year:     year,
		Computed: len(n.ProcessedKeys),
		Hint:     "check that the attendees sync returned this season",
	}
	if err := guard.Check(len(existingMappings)); err != nil {
		return 0, err
	}

	orphanCount := 0
	for key, record := range existingMappings {
		if n.ProcessedKeys[key] {
			continue
		}

		category := record.GetString("category")
		personPBID := record.GetString("person")
		sessionPBID := record.GetString("session")

		n.DebugLog("Deleting orphaned normalized mapping",
			"category", category,
			"person", personPBID,
			"session", sessionPBID)

		if err := n.App.Delete(record); err != nil {
			slog.Error("Error deleting orphan", "id", record.Id, "error", err)
			n.Stats.Errors++
			continue
		}
		orphanCount++
	}

	if orphanCount > 0 {
		slog.Info("Deleted orphaned normalized_mappings", "count", orphanCount)
	}

	return orphanCount, nil
}

// resolveValue checks alias overrides first, then fuzzy match, then merge redirects.
// Returns the normalized value and confidence score.
func resolveValue(
	rawValue string, category string, lookupMap map[string]normalizedEntry,
	aliasOverrides, mergeOverrides map[string]map[string]string,
) (normalized string, confidence float64) {
	return resolveValueKeyed(rawValue, rawValue, category, lookupMap, aliasOverrides, mergeOverrides)
}

// resolveValueKeyed is resolveValue with the fuzzy-lookup key given separately
// from the raw value (aliases match the raw value; cities look up by
// cityLookupKey so each address resolves against its own state).
//
// An alias is saved under the name staff saw. On one typed spelling ("Fix") that is
// the raw value; on a listed name ("Resolve") it is the normalizer's own answer, which
// for a US city ends in its state and for a group covers every spelling in it. The
// typed spelling is the closer match, so it is asked first.
func resolveValueKeyed(
	rawValue, lookupKey string, category string, lookupMap map[string]normalizedEntry,
	aliasOverrides, mergeOverrides map[string]map[string]string,
) (normalized string, confidence float64) {
	aliases := aliasOverrides[category]

	if canonical, found := aliases[strings.ToLower(rawValue)]; found {
		normalized, confidence = canonical, 1.0 // manual override = full confidence
	} else if entry, ok := lookupMap[lookupKey]; ok && entry.Canonical != "" {
		normalized, confidence = entry.Canonical, entry.Confidence
		if _, found := aliases[strings.ToLower(normalized)]; found {
			confidence = 1.0
		}
	} else {
		return "", 0 // no match
	}

	return followOverrides(normalized, category, aliasOverrides, mergeOverrides), confidence
}

// followOverrides walks the aliases and merges that start at name and returns the
// name they end at: a name merged into one that was itself renamed later must not
// stop at the name staff gave up. It never passes a name twice.
func followOverrides(name, category string, aliasOverrides, mergeOverrides map[string]map[string]string) string {
	passed := map[string]bool{name: true}
	for {
		next, ok := aliasOverrides[category][strings.ToLower(name)]
		if !ok || next == name { // the alias only fixed its capitals; a merge may still move it
			next, ok = mergeOverrides[category][name]
		}
		if !ok || passed[next] {
			return name
		}
		passed[next] = true
		name = next
	}
}

// GeoNameEndsAt is the name that what staff saved gives to name in a season: name itself when nothing renames it.
func GeoNameEndsAt(app core.App, category, name string, year int) (string, error) {
	aliases, merges, _, err := (&NormalizeGeographicSync{App: app}).loadGeoOverrides(year)
	if err != nil {
		return "", err
	}
	return followOverrides(name, category, aliases, merges), nil
}

// forceWALCheckpoint forces a SQLite WAL checkpoint
func (n *NormalizeGeographicSync) forceWALCheckpoint() error {
	db := n.App.DB()
	if db == nil {
		return fmt.Errorf("unable to get database connection")
	}

	_, err := db.NewQuery("PRAGMA wal_checkpoint(FULL)").Execute()
	if err != nil {
		return fmt.Errorf("WAL checkpoint failed: %w", err)
	}

	return nil
}
