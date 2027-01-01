package sync

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/campminder"
)

// Session type constants
const (
	sessionTypeMain     = "main"
	sessionTypeAdult    = "adult"
	sessionTypeFamily   = "family"
	sessionTypeEmbedded = "embedded"
	sessionTypeTLI      = "tli"
	sessionTypeSCIT     = "scit"
	sessionTypeOther    = "other"
	sessionTypeQuest    = "quest"
	// sessionTypeFamilyAdult is an "Adult Reg" session (kindred#3213): adult-only
	// attendees of a Family Camp weekend. parent_id holds that weekend's cm_id.
	sessionTypeFamilyAdult = "family_adult"
)

// Session group cm_ids - these are stable across all years in CampMinder
// Using group ID for primary classification is more reliable than name pattern matching
const (
	groupSummerCamp     = 937   // Summer Camp → main/embedded/ag (refined further)
	groupFamilyCamp     = 940   // Family Camp Weekends → family
	groupQuests         = 938   // Teen Adventure Quests → quest
	groupLeadership     = 939   // Teen Leadership Programs → tli or scit
	groupTeenRetreat    = 4447  // Teen Winter Retreat → teen
	groupBMitzvahHebrew = 4445  // B*Mitzvah + Hebrew Lessons → bmitzvah or hebrew
	groupAdult          = 11600 // Adult Programs → adult
	groupFamilySchool   = 12165 // Family School → school
)

// Service name constant
const serviceNameSessions = "sessions"

// SessionsSync handles syncing session data from CampMinder
type SessionsSync struct {
	BaseSyncService
	groupIDMap map[int]string // Maps CampMinder group ID to PocketBase record ID
	// CarryNames asks FastAPI to name a season's new sessions (CarrySessionNames in production). Nil skips it.
	CarryNames func(ctx context.Context, year int) error
}

// NewSessionsSync creates a new sessions sync service
func NewSessionsSync(app core.App, client *campminder.Client) *SessionsSync {
	return &SessionsSync{
		BaseSyncService: NewBaseSyncService(app, client),
	}
}

// SetDryRun implements the orchestrator's DryRunnable interface (kindred#2351). Declared
// explicitly rather than inherited by embedding BaseSyncService -- see that field's doc
// comment for why a promoted setter is not safe here.
func (s *SessionsSync) SetDryRun(dryRun bool) {
	s.DryRun = dryRun
}

// Sync performs the session sync
func (s *SessionsSync) Sync(ctx context.Context) error {
	// Start the sync process. First, so a read that fails below is not reported with the last run's counts.
	s.LogSyncStart(serviceNameSessions)
	s.Stats = Stats{}
	s.SyncSuccessful = false

	// Use custom implementation like bunks for idempotency
	year := s.Client.GetSeasonID()
	filter := fmt.Sprintf("year = %d", year)

	// Pre-load existing records for this year
	existingRecords, err := s.PreloadRecords("camp_sessions", filter, func(record *core.Record) (any, bool) {
		if cmID, ok := record.Get("cm_id").(float64); ok {
			return int(cmID), true
		}
		return nil, false
	})
	if err != nil {
		return err
	}

	// Pre-load session_groups to resolve group_id -> PocketBase record ID
	s.groupIDMap = make(map[int]string)
	groupRecords, err := s.PreloadRecords("session_groups", filter, func(record *core.Record) (any, bool) {
		if cmID, ok := record.Get("cm_id").(float64); ok {
			// Store the PocketBase ID for this group's CampMinder ID
			s.groupIDMap[int(cmID)] = record.Id
			return int(cmID), true
		}
		return nil, false
	})
	if err != nil {
		return err // a new session would be stored without its group
	}
	slog.Info("Preloaded session_groups for relation resolution", "count", len(groupRecords))

	// Clear processed tracker
	s.ClearProcessedKeys()

	// Fetch sessions from CampMinder
	sessions, err := s.Client.GetSessions()
	if err != nil {
		return fmt.Errorf("fetching sessions: %w", err)
	}

	if len(sessions) == 0 {
		slog.Info("No sessions to sync")
		return nil
	}

	slog.Info("Fetched sessions from CampMinder", "count", len(sessions))
	s.SyncSuccessful = true

	// First pass: collect session info for group-based classification
	// Using session group cm_ids is more reliable than name pattern matching
	// because group IDs are stable across all years in CampMinder
	initialTypes := make(map[int]string)
	mainSessions := make(map[string]int) // date key -> cm_id (for AG parent matching)

	// Build sessionInfo list for AG detection (needs to see all sessions)
	allSessionInfos := make([]sessionInfo, 0, len(sessions))
	sessionGroupIDs := make(map[int]int) // cm_id -> group cm_id

	for _, sessionData := range sessions {
		idFloat, ok := sessionData["ID"].(float64)
		if !ok {
			continue
		}
		cmID := int(idFloat)

		sessionName, _ := sessionData["Name"].(string)

		// Parse dates for grouping
		startDate := ""
		endDate := ""
		if startStr, ok := sessionData["StartDate"].(string); ok && startStr != "" {
			startDate = ParseDate(startStr)
		}
		if endStr, ok := sessionData["EndDate"].(string); ok && endStr != "" {
			endDate = ParseDate(endStr)
		}

		// Store session info for later refinement
		info := sessionInfo{
			cmID:      cmID,
			name:      sessionName,
			startDate: startDate,
			endDate:   endDate,
		}
		if stored := existingRecords[CompositeKey(cmID, year)]; stored != nil {
			info.storedParent = stored.GetInt("parent_id")
		}
		allSessionInfos = append(allSessionInfos, info)

		// Store group ID for later use
		if groupIDFloat, ok := sessionData["GroupID"].(float64); ok && groupIDFloat > 0 {
			sessionGroupIDs[cmID] = int(groupIDFloat)
		}
	}

	// Second pass: classify sessions using group-based classification, falling back to
	// name-based rules when the GroupID doesn't resolve to a known group (see
	// classifySessionType).
	for _, info := range allSessionInfos {
		groupID := sessionGroupIDs[info.cmID]
		sessionType := s.classifySessionType(info, groupID, allSessionInfos)

		initialTypes[info.cmID] = sessionType

		// Store main sessions for AG parent lookup (requires exact date match)
		if sessionType == sessionTypeMain && info.startDate != "" && info.endDate != "" {
			dateKey := fmt.Sprintf("%s|%s", info.startDate, info.endDate)
			mainSessions[dateKey] = info.cmID
		}
	}

	// Second pass: reclassify overlapping sessions
	// Sessions sharing start_date or end_date are reclassified so the longest stays "main"
	correctedTypes, overrideParentIDs := s.reclassifyOverlappingSessions(sessions, initialTypes)

	// Adult Reg sessions point at their Family Camp weekend (kindred#3213). The pairing
	// rides overrideParentIDs, the channel the embedded pass uses, so parent_id is
	// written and compared like any other field.
	for cmID, parentID := range pairFamilyAdultParents(allSessionInfos, correctedTypes) {
		overrideParentIDs[cmID] = parentID
	}

	// Update mainSessions map with corrected types for AG parent matching
	// (AG sessions need to find their parent among sessions that stayed "main")
	mainSessions = make(map[string]int)
	for _, sessionData := range sessions {
		idFloat, ok := sessionData["ID"].(float64)
		if !ok {
			continue
		}
		cmID := int(idFloat)

		if correctedTypes[cmID] == sessionTypeMain {
			startDate := ""
			endDate := ""
			if startStr, ok := sessionData["StartDate"].(string); ok && startStr != "" {
				startDate = ParseDate(startStr)
			}
			if endStr, ok := sessionData["EndDate"].(string); ok && endStr != "" {
				endDate = ParseDate(endStr)
			}
			if startDate != "" && endDate != "" {
				dateKey := fmt.Sprintf("%s|%s", startDate, endDate)
				mainSessions[dateKey] = cmID
			}
		}
	}

	// A closed season keeps the names it stored (keepClosedSeasonSessionName).
	closed := s.seasonClosed(year)
	namesKept := 0

	// Process each session with corrected types and parent relationships
	for _, sessionData := range sessions {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		// Transform to PocketBase format with corrected types and parent relationships
		pbData, err := s.transformSessionToPBWithParent(sessionData, mainSessions, correctedTypes, overrideParentIDs)
		if err != nil {
			slog.Error("Error transforming session", "error", err)
			s.Stats.Rejected++
			continue
		}

		// Extract key
		sessionID, ok := sessionData["ID"].(float64)
		if !ok {
			slog.Error("Invalid session ID type")
			s.Stats.Rejected++
			continue
		}
		key := int(sessionID)

		// Track as processed using base class tracking
		yearValue := pbData["year"]
		rowYear, ok := yearValue.(int)
		if !ok {
			slog.Error("Invalid year type in pbData")
			s.Stats.Rejected++
			continue
		}
		s.TrackProcessedKey(key, rowYear)

		if keepClosedSeasonSessionName(closed, existingRecords[CompositeKey(key, rowYear)], pbData) {
			namesKept++
		}
		// Nor does it lose a parent it stored: CampMinder answers an old season with today's
		// sessions, and those may no longer pair the way that season's did.
		if closed && pbData["parent_id"] == 0 {
			delete(pbData, "parent_id")
		}

		if err := s.ProcessSimpleRecord("camp_sessions", key, pbData, existingRecords, sessionCompareFields); err != nil {
			if errors.Is(err, errRejectedRecord) {
				slog.Warn("Rejected session", "error", err)
				s.Stats.Rejected++
			} else {
				slog.Error("Error processing session", "error", err)
				s.Stats.Errors++
			}
		}
	}

	if closed {
		slog.Info("Closed season: stored session names kept", "year", year, "names_kept", namesKept)
	}

	// Sweep orphans: in a live season a referenced session is retired and an unreferenced draft
	// deleted; in a closed one an unreferenced session is retired and a referenced one kept.
	if err := s.sweepSeasonOrphans(year, filter); err != nil {
		slog.Error("Error sweeping orphaned sessions", "error", err)
		s.Stats.Errors++
	}

	s.carryNames(ctx, year)

	// Force WAL checkpoint
	if err := s.ForceWALCheckpoint(); err != nil {
		slog.Warn("WAL checkpoint failed", "error", err)
	}

	s.LogSyncComplete("Sessions")
	return nil
}

// sessionCompareFields are the camp_sessions fields whose change makes the sessions sync rewrite a row.
var sessionCompareFields = []string{
	"cm_id", "name", "start_date", "end_date", "session_type", "parent_id",
	"description", "is_active", "sort_order", "session_group",
	"is_day", "is_residential", "is_for_children", "is_for_adults",
	"start_grade_id", "end_grade_id", "gender_id", retiredAtField,
}

// transformSessionToPBWithParent transforms CampMinder session data to PocketBase format
// It uses overrideTypes for the session_type (from date overlap detection) and
// overrideParents for the parent_id (for embedded sessions from date overlap detection).
// AG sessions still use mainSessions for parent lookup (exact date matching).
func (s *SessionsSync) transformSessionToPBWithParent(
	data map[string]any,
	mainSessions map[string]int,
	overrideTypes map[int]string,
	overrideParents map[int]int,
) (map[string]any, error) {
	pbData := make(map[string]any)

	// Extract session ID
	sessionIDFloat, ok := data["ID"].(float64)
	if !ok {
		return nil, fmt.Errorf("invalid session ID type")
	}
	sessionID := int(sessionIDFloat)
	pbData["cm_id"] = sessionID

	// Extract name
	sessionName, _ := data["Name"].(string)
	pbData["name"] = sessionName

	// Parse dates - CampMinder returns dates in various formats
	startDate := ""
	endDate := ""
	if startStr, ok := data["StartDate"].(string); ok && startStr != "" {
		startDate = ParseDate(startStr)
		pbData["start_date"] = startDate
	}
	if endStr, ok := data["EndDate"].(string); ok && endStr != "" {
		endDate = ParseDate(endStr)
		pbData["end_date"] = endDate
	}

	// Extract year from SeasonID
	if yearFloat, ok := data["SeasonID"].(float64); ok {
		pbData["year"] = int(yearFloat)
	} else {
		// Fallback to client's season ID
		pbData["year"] = s.Client.GetSeasonID()
	}

	// Use overrideTypes if available (from date overlap detection), otherwise use name-based
	sessionType := overrideTypes[sessionID]
	if sessionType == "" {
		sessionType = s.getSessionTypeFromName(sessionName)
	}
	pbData["session_type"] = sessionType

	// Calculate parent_id
	// Priority: 1) overrideParents (from date overlap detection for embedded sessions)
	//           2) mainSessions (for AG sessions - exact date match)
	parentID := 0

	// Check override parents first (set by reclassifyOverlappingSessions for embedded sessions)
	if overrideParent, exists := overrideParents[sessionID]; exists && overrideParent > 0 {
		parentID = overrideParent
	} else if sessionType == "ag" {
		// AG sessions match parents with exact same start AND end dates
		if startDate != "" && endDate != "" {
			if mainID, exists := mainSessions[fmt.Sprintf("%s|%s", startDate, endDate)]; exists {
				parentID = mainID
			}
		}
	}

	// 0 is no parent. Always sent, so a session that lost its parent loses the stored link too.
	pbData["parent_id"] = parentID

	// Extract new fields from CampMinder (all optional, pass through as-is)
	pbData["description"] = data["Description"]
	pbData["is_active"] = data["IsActive"]
	pbData["sort_order"] = data["SortOrder"]

	// Resolve GroupID to PocketBase session_group relation
	if groupID, ok := data["GroupID"].(float64); ok && groupID > 0 {
		if pbID, exists := s.groupIDMap[int(groupID)]; exists {
			pbData["session_group"] = pbID
		} else {
			slog.Debug("No session_group found for GroupID", "groupID", int(groupID))
		}
	}

	pbData["is_day"] = data["IsDay"]
	pbData["is_residential"] = data["IsResidential"]
	pbData["is_for_children"] = data["IsForChilden"] // Note: CampMinder API has typo (missing 'r')
	pbData["is_for_adults"] = data["IsForAdults"]
	pbData["start_grade_id"] = data["StartGradeID"]
	pbData["end_grade_id"] = data["EndGradeID"]
	pbData["gender_id"] = data["GenderID"]

	// CampMinder returned this session, so the row is live: a retired one is un-retired by the
	// compare like any other changed field.
	pbData[retiredAtField] = ""

	return pbData, nil
}

// sessionOverlapInfo holds information needed for date overlap analysis
type sessionOverlapInfo struct {
	cmID        int
	name        string
	startDate   string
	endDate     string
	duration    int // days
	sessionType string
}

// reclassifyOverlappingSessions detects sessions sharing start or end dates and
// reclassifies shorter ones as "embedded" with parent_id pointing to the primary.
// Only sessions initially classified as "main" or "embedded" are considered for reclassification.
// AG, family, and other non-main types are exempt.
//
// Business rule: When multiple non-AG sessions share a start_date OR end_date:
// 1. The session with the longest duration is the "primary" (stays main)
// 2. If durations are equal, alphabetically first name wins
// 3. All others become "embedded" with parent_id set to the primary's cm_id
func (s *SessionsSync) reclassifyOverlappingSessions(
	sessions []map[string]any,
	initialTypes map[int]string,
) (correctedTypes map[int]string, parentIDs map[int]int) {
	// Initialize output maps with input values
	correctedTypes = make(map[int]string)
	parentIDs = make(map[int]int)

	for cmID, sessionType := range initialTypes {
		correctedTypes[cmID] = sessionType
		parentIDs[cmID] = 0
	}

	// Build session info list and date indexes
	sessionInfos := make(map[int]*sessionOverlapInfo)
	byStartDate := make(map[string][]*sessionOverlapInfo)
	byEndDate := make(map[string][]*sessionOverlapInfo)

	for _, sessionData := range sessions {
		idFloat, ok := sessionData["ID"].(float64)
		if !ok {
			continue
		}
		cmID := int(idFloat)

		name, _ := sessionData["Name"].(string)
		startDateStr, _ := sessionData["StartDate"].(string)
		endDateStr, _ := sessionData["EndDate"].(string)

		// Parse dates
		startDate := ParseDate(startDateStr)
		endDate := ParseDate(endDateStr)

		// Skip sessions without valid dates
		if startDate == "" || endDate == "" {
			continue
		}

		// Calculate duration in days
		duration := s.calculateDurationDays(startDate, endDate)

		info := &sessionOverlapInfo{
			cmID:        cmID,
			name:        name,
			startDate:   startDate,
			endDate:     endDate,
			duration:    duration,
			sessionType: initialTypes[cmID],
		}

		sessionInfos[cmID] = info

		// Index by dates
		byStartDate[startDate] = append(byStartDate[startDate], info)
		byEndDate[endDate] = append(byEndDate[endDate], info)
	}

	// Process date groups with overlaps
	processedGroups := make(map[string]bool)

	// Helper to process a group of sessions sharing a date
	processDateGroup := func(sessions []*sessionOverlapInfo, groupKey string) {
		if processedGroups[groupKey] {
			return
		}
		processedGroups[groupKey] = true

		// Filter to only sessions that could be reclassified (main or embedded)
		// AG, family, and other types are exempt
		var candidates []*sessionOverlapInfo
		for _, info := range sessions {
			if info.sessionType == sessionTypeMain || info.sessionType == sessionTypeEmbedded {
				candidates = append(candidates, info)
			}
		}

		// Need at least 2 candidates to have an overlap
		if len(candidates) < 2 {
			return
		}

		// Sort by duration (desc), then by name (asc) for tie-breaking
		sortSessionsByPriority(candidates)

		// First candidate is the primary (stays or becomes main)
		primary := candidates[0]
		correctedTypes[primary.cmID] = sessionTypeMain

		// All others become embedded with parent_id pointing to primary
		for _, info := range candidates[1:] {
			correctedTypes[info.cmID] = sessionTypeEmbedded
			parentIDs[info.cmID] = primary.cmID
		}
	}

	// Process all start date groups
	for startDate, sessions := range byStartDate {
		processDateGroup(sessions, "start:"+startDate)
	}

	// Process all end date groups
	for endDate, sessions := range byEndDate {
		processDateGroup(sessions, "end:"+endDate)
	}

	return correctedTypes, parentIDs
}

// calculateDurationDays calculates the number of days between two parsed dates
func (s *SessionsSync) calculateDurationDays(startDate, endDate string) int {
	// Parse the dates (format: "2006-01-02 15:04:05Z")
	start, err := time.Parse("2006-01-02 15:04:05Z", startDate)
	if err != nil {
		return 0
	}
	end, err := time.Parse("2006-01-02 15:04:05Z", endDate)
	if err != nil {
		return 0
	}

	return int(end.Sub(start).Hours() / 24)
}

// sortSessionsByPriority sorts sessions by duration (desc), then by name (asc)
func sortSessionsByPriority(sessions []*sessionOverlapInfo) {
	for i := range len(sessions) - 1 {
		for j := i + 1; j < len(sessions); j++ {
			// Sort by duration descending
			if sessions[j].duration > sessions[i].duration {
				sessions[i], sessions[j] = sessions[j], sessions[i]
			} else if sessions[j].duration == sessions[i].duration {
				// Tie-break by name ascending
				if sessions[j].name < sessions[i].name {
					sessions[i], sessions[j] = sessions[j], sessions[i]
				}
			}
		}
	}
}

// adultRegPrefix opens the name of every "Adult Reg" session (kindred#3213).
const adultRegPrefix = "adult reg:"

// familyCampNumberPattern reads the weekend number out of "Family Camp N".
var familyCampNumberPattern = regexp.MustCompile(`\bfamily camp (\d+)\b`)

// isAdultRegName reports whether a session name is an "Adult Reg: …" session.
// Only the prefix counts: "Adult Reg" anywhere else in a name is not the rule.
func isAdultRegName(sessionName string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(sessionName)), adultRegPrefix)
}

// pairFamilyAdultParents gives each family_adult session the cm_id of its Family
// Camp weekend, to be written as parent_id (kindred#3213). Three rules, in order,
// each needing exactly one candidate among the same sync's `family` sessions:
//
//  1. the "Family Camp N" number in the name after "Adult Reg:";
//  2. that remainder equal to a weekend's whole name ("Prospective Families Weekend");
//  3. the same start and end dates.
//
// The name comes first on purpose. CampMinder's 2027 setup gives one Adult Reg
// session the following weekend's dates, so dates alone would attach it to the
// wrong weekend. A session no rule pairs gets no parent and is logged, because a
// wrong parent is worse than none. One exception: where a rule found several weekends
// and the stored parent is one of them, the stored parent stays. Copying a weekend in
// CampMinder does not unpair its Adult Reg session.
func pairFamilyAdultParents(infos []sessionInfo, types map[int]string) map[int]int {
	var weekends []sessionInfo
	for _, info := range infos {
		if types[info.cmID] == sessionTypeFamily {
			weekends = append(weekends, info)
		}
	}

	// matches returns the weekends satisfying match.
	matches := func(match func(sessionInfo) bool) []int {
		var found []int
		for _, weekend := range weekends {
			if match(weekend) {
				found = append(found, weekend.cmID)
			}
		}
		return found
	}

	parents := make(map[int]int)
	for _, info := range infos {
		if types[info.cmID] != sessionTypeFamilyAdult {
			continue
		}
		// The weekend's name as the Adult Reg session spells it, prefix removed.
		rest := strings.TrimSpace(strings.TrimPrefix(strings.ToLower(strings.TrimSpace(info.name)), adultRegPrefix))

		parent, stillFits := 0, false
		// onlyMatch returns the single weekend satisfying match, or 0, and notes a stored parent
		// among several.
		onlyMatch := func(match func(sessionInfo) bool) int {
			found := matches(match)
			if len(found) == 1 {
				return found[0]
			}
			stillFits = stillFits || slices.Contains(found, info.storedParent)
			return 0
		}
		if m := familyCampNumberPattern.FindStringSubmatch(rest); m != nil {
			parent = onlyMatch(func(w sessionInfo) bool {
				wm := familyCampNumberPattern.FindStringSubmatch(strings.ToLower(w.name))
				return len(wm) > 1 && wm[1] == m[1]
			})
		}
		if parent == 0 {
			parent = onlyMatch(func(w sessionInfo) bool {
				return strings.ToLower(strings.TrimSpace(w.name)) == rest
			})
		}
		if parent == 0 && info.startDate != "" && info.endDate != "" {
			parent = onlyMatch(func(w sessionInfo) bool {
				return w.startDate == info.startDate && w.endDate == info.endDate
			})
		}

		if parent == 0 && stillFits {
			slog.Warn("Adult Reg session fits several Family Camp weekends; keeping the stored one",
				"cm_id", info.cmID, "parent_id", info.storedParent)
			parent = info.storedParent
		}
		if parent == 0 {
			slog.Warn("Adult Reg session has no unique Family Camp weekend to pair with; leaving parent_id empty",
				"cm_id", info.cmID)
			continue
		}
		parents[info.cmID] = parent
	}
	return parents
}

// mensWeekendPattern matches "men's weekend" / "mens weekend" but not "women's weekend".
var mensWeekendPattern = regexp.MustCompile(`\bmen'?s weekend\b`)

// getSessionTypeFromName returns the session type based directly on the session name
func (s *SessionsSync) getSessionTypeFromName(sessionName string) string {
	nameLower := strings.ToLower(sessionName)

	// Check patterns in order of specificity
	// Most specific patterns first to avoid false matches

	// Embedded sessions (e.g., "Session 2a", "Session 3b")
	if matched, _ := regexp.MatchString(`session \d[ab]`, nameLower); matched {
		return sessionTypeEmbedded
	}

	// All-gender sessions
	if strings.Contains(nameLower, "all-gender cabin-session") {
		return "ag"
	}

	// Main sessions - check for specific patterns to avoid false matches
	if strings.Contains(nameLower, "taste of camp") {
		return sessionTypeMain
	}
	matched, _ := regexp.MatchString(`session [234](\s|$)`, nameLower)
	if matched && !strings.Contains(nameLower, "all-gender") {
		return sessionTypeMain
	}

	// TLI programs - check sub-programs first
	if strings.Contains(nameLower, "tli:") {
		return sessionTypeTLI
	}
	if strings.Contains(nameLower, "teen leadership institute") {
		return sessionTypeTLI
	}

	// Adult Reg sessions (kindred#3213) name their Family Camp weekend, so this must
	// run before the "family camp \d" rule or they would read as a second weekend.
	// Same rule as the Adult Programs group arm in getSessionTypeFromGroupID.
	if isAdultRegName(sessionName) {
		return sessionTypeFamilyAdult
	}

	// Family camps
	if matched, _ := regexp.MatchString(`family camp \d`, nameLower); matched {
		return sessionTypeFamily
	}
	if strings.Contains(nameLower, "winter family camp") {
		return sessionTypeFamily
	}
	// Ready Set Camp is a family program (reclassified from "other")
	if strings.Contains(nameLower, "ready, set, camp") || strings.Contains(nameLower, "ready set camp") {
		return sessionTypeFamily
	}

	// Adult programs - specific matches
	if strings.Contains(nameLower, "adults unplugged") {
		return sessionTypeAdult
	}
	if strings.Contains(nameLower, "divorce") && strings.Contains(nameLower, "discovery") {
		return sessionTypeAdult
	}
	// Apostrophes normalised so a curly one (U+2019) matches as well as a straight one.
	adultName := strings.ReplaceAll(nameLower, "\u2019", "'")
	if strings.Contains(adultName, "women's weekend") || strings.Contains(adultName, "womens weekend") {
		return sessionTypeAdult
	}
	// Word-bounded: "women's weekend" contains "men's weekend" as a substring, so a
	// plain Contains would lean on the check above running first.
	if mensWeekendPattern.MatchString(adultName) {
		return sessionTypeAdult
	}
	if strings.Contains(adultName, "spring service weekend") {
		return sessionTypeAdult
	}

	// SCIT (Specialist + Counselor In-Training)
	if strings.Contains(nameLower, "counselor in-training") || strings.Contains(nameLower, "cit") {
		return sessionTypeSCIT
	}
	if strings.Contains(nameLower, "specialist in-training") || strings.Contains(nameLower, "sit") {
		return sessionTypeSCIT
	}

	// Quest programs
	if strings.Contains(nameLower, "quest") {
		return "quest"
	}

	// School programs
	if strings.Contains(nameLower, "school") {
		return "school"
	}

	// Hebrew programs
	if strings.Contains(nameLower, "hebrew") {
		return "hebrew"
	}

	// B'Mitzvah programs
	if strings.Contains(nameLower, "mitzvah") {
		return "bmitzvah"
	}

	// Teen programs
	if strings.Contains(nameLower, "teen winter retreat") {
		return "teen"
	}

	// Default fallback
	return sessionTypeOther
}

// sessionInfo holds session data for classification and AG detection
type sessionInfo struct {
	cmID      int
	name      string
	startDate string
	endDate   string
	// storedParent is the parent_id Kindred holds for the session, 0 for none.
	storedParent int
}

// classifySessionType determines a session's type, preferring group-based classification
// (stable across years) but falling back to name-based rules when the GroupID either is
// absent or doesn't resolve to a known group.
//
// An unrecognized GroupID (getSessionTypeFromGroupID's default arm, returning
// sessionTypeOther) is not treated as a confident classification: some CampMinder groups
// (e.g. a catch-all "Camp Sessions" bucket) hold real, differently-typed programs that
// were never added to the switch. Falling through to getSessionTypeFromName recovers those
// cases without touching a *recognized* group's result - which never equals
// sessionTypeOther, so it is returned as-is. See issue #2114.
func (s *SessionsSync) classifySessionType(info sessionInfo, groupID int, allSessionInfos []sessionInfo) string {
	if groupID <= 0 {
		// No GroupID on this session at all - fall back to name-based classification.
		return s.getSessionTypeFromName(info.name)
	}

	sessionType := s.getSessionTypeFromGroupID(groupID, info.name)

	// Refine summer camp sessions to main/ag/embedded.
	if sessionType == "summer_candidate" {
		return s.refineSummerSessionType(info, allSessionInfos)
	}

	if sessionType == sessionTypeOther {
		// Unrecognized group - defer to the name rules rather than accepting "other".
		return s.getSessionTypeFromName(info.name)
	}

	return sessionType
}

// getSessionTypeFromGroupID returns the session type based on the session group cm_id.
// This is more reliable than name-based classification because group IDs are stable
// across all years in CampMinder, while session names may vary.
func (s *SessionsSync) getSessionTypeFromGroupID(groupCMID int, sessionName string) string {
	nameLower := strings.ToLower(sessionName)

	switch groupCMID {
	case groupSummerCamp:
		// Summer camp sessions need further refinement to main/ag/embedded
		// Return a marker that triggers refinement in the caller
		return "summer_candidate"

	case groupFamilyCamp:
		return sessionTypeFamily

	case groupQuests:
		return "quest"

	case groupLeadership:
		// Distinguish between TLI and SCIT programs
		if strings.Contains(nameLower, "counselor") || strings.Contains(nameLower, "cit") ||
			strings.Contains(nameLower, "specialist") || strings.Contains(nameLower, "sit") {
			return sessionTypeSCIT
		}
		return sessionTypeTLI

	case groupTeenRetreat:
		return "teen"

	case groupBMitzvahHebrew:
		// Distinguish between Hebrew and B'Mitzvah
		if strings.Contains(nameLower, "hebrew") {
			return "hebrew"
		}
		return "bmitzvah"

	case groupAdult:
		// From 2027 CampMinder files an "Adult Reg: …" session beside each Family Camp
		// weekend in this group (kindred#3213). Adults beyond a family's first two, and
		// adults with no children, register there: they are adult-only Family Camp
		// attendees, not an adult weekend. They do take Jotform intake (re-ruling 2026-10-14).
		if isAdultRegName(sessionName) {
			return sessionTypeFamilyAdult
		}
		return sessionTypeAdult

	case groupFamilySchool:
		return "school"

	default:
		return sessionTypeOther
	}
}

// refineSummerSessionType refines a summer camp session to main, ag, or embedded
// based on name patterns and date matching with other sessions.
func (s *SessionsSync) refineSummerSessionType(session sessionInfo, allSessions []sessionInfo) string {
	nameLower := strings.ToLower(session.name)

	// Check for embedded sessions first (e.g., "Session 2a", "Session 3b")
	if matched, _ := regexp.MatchString(`session \d+[a-z]`, nameLower); matched {
		return sessionTypeEmbedded
	}

	// Check if this is an AG session (contains "gender" and has matching dates with another session)
	if s.isAGSession(session, allSessions) {
		return "ag"
	}

	// Default to main for all other summer camp sessions
	// This includes Session A, Session B, Session 1, Session 2, Taste of Camp, etc.
	return sessionTypeMain
}

// isAGSession determines if a session is an All-Gender session.
// AG sessions are identified by:
// 1. Name contains "gender" (case-insensitive)
// 2. Start and end dates match another session (AG sessions run parallel to main sessions)
func (s *SessionsSync) isAGSession(session sessionInfo, allSessions []sessionInfo) bool {
	nameLower := strings.ToLower(session.name)

	// Must contain "gender" in the name
	if !strings.Contains(nameLower, "gender") {
		return false
	}

	// Must have valid dates
	if session.startDate == "" || session.endDate == "" {
		return false
	}

	// Must have matching dates with another session (excluding self)
	for _, other := range allSessions {
		if other.cmID == session.cmID {
			continue // Skip self
		}
		if other.startDate == session.startDate && other.endDate == session.endDate {
			return true
		}
	}

	return false
}

// sweepOrphans sweeps the sessions this season holds that CampMinder no longer returned (owner
// ruling OD-08 = (a), 2026-12-08). A session something still references -- an enrollment, an aid
// request or posting, a bunk assignment or plan, a bunk request, a lodging row, a scenario -- is
// RETIRED: retired_at is stamped and the row and every link kept. A session nothing references is
// a season-setup draft and is deleted, as before. Only live rows are read, so a retired session
// keeps its first date. The write path un-retires a session CampMinder sends again. A session staff
// marked cancelled is neither: it stays live (sessionFate).
func (s *SessionsSync) sweepOrphans(filter string) error {
	return s.RetireOrphans(
		"camp_sessions",
		func(record *core.Record) (string, bool) {
			cmID, cmOK := record.Get("cm_id").(float64)
			year, yearOK := record.Get("year").(float64)
			if cmOK && yearOK {
				return CompositeKey(int(cmID), int(year)), true
			}
			return "", false
		},
		"session",
		filter,
		func(record *core.Record) orphanFate { return sessionFate(s.App, record) },
	)
}

// sweepSeasonOrphans sweeps year's orphans. A CLOSED season, which the all-seasons re-sync reads
// every Saturday, never deletes: a session nothing references is retired, and one something still
// references (findSessionReference) is kept live and logged with what keeps it (owner rulings
// 12-08 walk #64 = A, 12-10 "173 A"). A live season sweeps as sweepOrphans says.
func (s *SessionsSync) sweepSeasonOrphans(year int, filter string) error {
	if !s.seasonClosed(year) {
		return s.sweepOrphans(filter)
	}
	return s.retireUnreferencedOrphans(
		"camp_sessions",
		func(record *core.Record) (string, bool) {
			cmID, cmOK := record.Get("cm_id").(float64)
			yr, yearOK := record.Get("year").(float64)
			if cmOK && yearOK {
				return CompositeKey(int(cmID), int(yr)), true
			}
			return "", false
		},
		"session",
		filter,
		nil,
		findSessionReference,
	)
}

// seasonClosed reports whether year is a closed season (closed_season_freeze.go), whose stored
// session names a re-read keeps.
func (s *SessionsSync) seasonClosed(year int) bool {
	return isClosedSeason(year, nowFn())
}

// keepClosedSeasonSessionName extends the closed-season freeze (closed_season_freeze.go) to
// camp_sessions.name (owner ruling D10c). CampMinder answers an old season with the session's
// CURRENT name, and Family Camp weekends reuse their id across years with a new subtitle each
// year, so a re-read would write this year's title onto every old row. For a closed season, an
// existing row that already holds a name keeps it: name is dropped from pbData, so it is neither
// compared nor written. A blank stored name is filled, and a session new to the season takes
// CampMinder's name. Reports whether a differing name was kept.
func keepClosedSeasonSessionName(closed bool, existing *core.Record, pbData map[string]any) bool {
	if !closed || existing == nil {
		return false
	}
	stored := existing.GetString("name")
	if strings.TrimSpace(stored) == "" {
		return false
	}
	incoming, _ := pbData["name"].(string)
	delete(pbData, "name")
	return incoming != stored
}
