package sync

import (
	"bytes"
	"context"
	"crypto/md5" //nolint:gosec // G501: MD5 used for change detection, not security
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	bunkrequests "github.com/camp/kindred/pocketbase/bunk_requests"
	"github.com/camp/kindred/pocketbase/campminder"
	"github.com/camp/kindred/pocketbase/jotform"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// calculateContentHash computes MD5 hash of content for change detection
func calculateContentHash(content string) string {
	hash := md5.Sum([]byte(content)) //nolint:gosec // G401: MD5 for change detection
	return hex.EncodeToString(hash[:])
}

// bunkRequestRequiredColumns are the headers the uploaded CampMinder CSV must
// carry. Two places check them and they must not disagree: handleBunkRequestsUpload
// rejects the upload outright, and RunSync below re-checks the file it is handed.
// Written out twice, a column added to one list and not the other means a file is
// accepted at upload and then fails inside the sync run, which is a much worse
// place to find out.
//
// These are the INPUT file's headers, not display labels. "PersonID" has no space,
// unlike the "Person ID" that table_exporter.go writes into the exported sheets --
// the two vocabularies are unrelated and must not be fused (kindred#2665).
var bunkRequestRequiredColumns = []string{"PersonID", "Last Name", "First Name"}

// socializeWithField is the dropdown in which a family picks older or younger kids.
const socializeWithField = "socialize_with"

// CSV column to field mapping
var csvFieldMap = map[string]string{
	"Share Bunk With":             "bunk_request_form",
	"Do Not Share Bunk With":      "staff_not_bunk_with",
	"Internal Bunk Notes":         "internal_notes",
	"BunkingNotes Notes":          "bunking_notes",
	"RetParent-Socializewithbest": socializeWithField,
}

// BunkRequestsSync handles syncing bunk requests from CSV to original_bunk_requests table
type BunkRequestsSync struct {
	BaseSyncService
	validPersonIDs map[int]string // Maps CampMinder person ID to PocketBase person ID
	csvPersonIDs   map[int]bool   // Tracks all enrolled person IDs seen in the CSV

	// socializeWithByPerson maps person PB id -> the CampMinder custom field's raw
	// value (cm_id 85803, "Ret Parent-Socialize with best") for the current sync year.
	// kindred#2484: processRow prefers this over the CSV column when the CSV has no
	// value at all; when both are present and disagree, the CSV wins and the
	// disagreement is logged (see processRow for why). A person absent from this map
	// (custom field not yet synced for them) falls back to the CSV column unchanged.
	socializeWithByPerson map[string]string
	// socializeWithUnread: that field could not be read this run, so a blank CSV cell does not
	// mean the family cleared its answer.
	socializeWithUnread bool

	// answeredBefore is the enrolled campers who had an answer stored when this run started.
	answeredBefore map[int]bool
	// answersWithRequests is every (camper, field) that has a request of this season, read once,
	// the first time a blank cell or a new answer is met.
	answersWithRequests map[answerKey]bool
	// enrollmentHold is enrollmentDeleteHold as it stood before the enrolled list was read.
	enrollmentHold string
	// summerOver is the campers whose requests an upload leaves alone: their last summer session has
	// ended, so these are the record of it (owner, 2026-12-24 and 2026-12-26). Their stored words still
	// follow the file (followFile).
	summerOver map[int]bool
	now        func() time.Time
}

// answerKey is one camper's answer to one question.
type answerKey struct {
	personCMID int
	field      string
}

// NewBunkRequestsSync creates a new sync service
func NewBunkRequestsSync(app core.App, client *campminder.Client) *BunkRequestsSync {
	return &BunkRequestsSync{
		BaseSyncService: NewBaseSyncService(app, client),
		validPersonIDs:  make(map[int]string),
		csvPersonIDs:    make(map[int]bool),
		now:             time.Now,
	}
}

// RunSync executes the sync process
func (s *BunkRequestsSync) RunSync(csvPath string, _ int) error {
	// Reset stats for this run
	s.Stats = Stats{}
	s.SyncSuccessful = false
	s.csvPersonIDs = make(map[int]bool)
	s.answersWithRequests = nil

	slog.Info("Starting bunk requests sync from CSV", "path", csvPath)
	s.LogSyncStart("bunk_requests")

	// Get current year from config
	currentYear := s.getCurrentYear()

	// Check if CSV file exists (fresh deployment may not have one yet)
	upload, csvData, err := storedUpload(csvPath, currentYear)
	if err != nil {
		return err
	}
	if upload == nil {
		slog.Warn("Bunk requests CSV not found, skipping sync", "path", csvPath)
		s.SyncSuccessful = true
		return nil
	}

	// Never import a file older than the one the database was filled from: everything newer would
	// be deleted (bunk_upload_guard.go). Nothing below runs, the two request sweeps included, and
	// process_requests stands down by the same check.
	held, err := heldUpload(s.App, currentYear)
	if err != nil {
		return err
	}
	if upload.olderThan(held) {
		slog.Warn("bunk_requests: the uploaded file on this server is older than the one the database "+
			"was filled from, so nothing was imported or deleted; upload the current file again, or copy "+
			"the bunk_requests folder from the server the database came from",
			append([]any{"year", currentYear, "path", csvPath}, uploadTimes(upload, held)...)...)
		s.Stats.SubStats = map[string]Stats{csvSubStats: {
			Refused: &RefusedUpload{FileUploadedAt: upload.UploadedAt, KeptUploadedAt: held.UploadedAt},
		}}
		s.SyncSuccessful = true
		return nil
	}
	if held != nil && upload.UploadedAt.Before(held.UploadedAt) {
		upload = held // the same file, copied without its upload time: the record keeps the real one
	}

	// Before the list below, and again at the cleanup: a clean attendee sync that finishes in between
	// would otherwise vouch for a list read while the table was still short.
	s.enrollmentHold = enrollmentDeleteHold(s.App, currentYear)

	// Load valid person IDs
	if err = s.loadValidPersonIDs(); err != nil {
		return fmt.Errorf("loading valid person IDs: %w", err)
	}

	if s.answeredBefore, err = enrolledCampersWithAnswers(s.App, currentYear); err != nil {
		return err
	}
	if s.summerOver, err = campersWhoseSummerIsOver(s.App, currentYear, s.now()); err != nil {
		return err
	}

	// Parse CSV
	reader := csv.NewReader(bytes.NewReader(csvData))
	// Configure reader for flexibility (same as upload endpoint)
	reader.LazyQuotes = true       // Allow improperly quoted fields
	reader.TrimLeadingSpace = true // Trim spaces
	reader.FieldsPerRecord = -1    // Allow variable number of fields

	// Read headers
	headers, err := reader.Read()
	if err != nil {
		return fmt.Errorf("reading CSV headers: %w", err)
	}

	// Trim whitespace from headers
	for i := range headers {
		headers[i] = strings.TrimSpace(headers[i])
	}

	// Create column index map
	columnIndex := make(map[string]int)
	for i, header := range headers {
		columnIndex[header] = i
	}

	// Validate required columns (case-insensitive)
	missingColumns := []string{}

	for _, required := range bunkRequestRequiredColumns {
		found := false
		for header := range columnIndex {
			if strings.EqualFold(header, required) {
				found = true
				break
			}
		}
		if !found {
			missingColumns = append(missingColumns, required)
		}
	}

	if len(missingColumns) > 0 {
		return fmt.Errorf("missing required columns: %v (found: %v)", missingColumns, headers)
	}

	// kindred#2484: preload the socialize_with custom field values once for this run,
	// rather than per-row -- the field definition and every person's answer for the
	// year are the same for every row processRow will see. A load failure (or the
	// field definition not being synced yet) is not fatal to the CSV sync: it just
	// means every row falls back to sourcing socialize_with from the CSV column, as
	// it did before this issue.
	socializeWithValues, err := loadPersonCustomFieldValuesByCMID(s.App, cmIDSocializeWithBest, currentYear)
	s.socializeWithUnread = err != nil
	if err != nil {
		slog.Warn("Loading socialize_with custom field values failed, sourcing socialize_with from CSV only",
			"error", err)
		socializeWithValues = map[string]string{}
	}
	s.socializeWithByPerson = socializeWithValues

	// From the first row on, the season's notes come from this upload. Recorded on the run's
	// sync_runs row even if the run then fails partway.
	s.Stats.SubStats = map[string]Stats{csvSubStats: {Upload: upload}}

	// Process rows
	rowNumber := 1 // Start at 1 since we already read headers
	for {
		row, readErr := reader.Read()
		if readErr != nil {
			if readErr.Error() == "EOF" {
				break
			}
			return fmt.Errorf("reading row %d: %w", rowNumber+1, readErr)
		}
		rowNumber++

		// Process row
		if rowErr := s.processRow(row, columnIndex, currentYear); rowErr != nil {
			if errors.Is(rowErr, errRejectedRecord) {
				slog.Warn("Rejected bunk request row", "row", rowNumber, "error", rowErr)
				s.Stats.Rejected++
			} else {
				slog.Error("Error processing row", "row", rowNumber, "error", rowErr)
				s.Stats.Errors++
			}
		}
	}

	// Log summary
	slog.Info("Bunk requests sync complete",
		"created", s.Stats.Created,
		"updated", s.Stats.Updated,
		"deleted", s.Stats.Deleted,
		"skipped", s.Stats.Skipped,
	)

	// Purge OBRs and BRs for persons no longer in the CSV (cancelled/unenrolled)
	obrPersonIDs, err := s.purgeOrphanedRequests(currentYear)
	if err != nil {
		slog.Error("Failed to purge orphaned requests", "error", err)
		// Non-fatal — don't fail the entire sync for cleanup
	}

	// Sweep zombie BRs — requesters whose OBRs were already purged in a prior run
	if obrPersonIDs != nil {
		if err := s.purgeZombieBRs(currentYear, obrPersonIDs); err != nil {
			slog.Error("Failed to purge zombie BRs", "error", err)
		}
	}

	s.SyncSuccessful = true
	s.LogSyncComplete("bunk_requests")
	return nil
}

// loadValidPersonIDs loads all enrolled person IDs for validation
func (s *BunkRequestsSync) loadValidPersonIDs() error {
	currentYear := s.getCurrentYear()

	// Query enrolled attendees with person relations
	records, err := s.App.FindRecordsByFilter(
		"attendees",
		// NG-02: synced seasons only, which never retire, but a retired enrollment is not one.
		liveRowsFilter(fmt.Sprintf("year = %d && status = 'enrolled' && person != ''", currentYear)),
		"",
		0,
		0,
	)
	if err != nil {
		return fmt.Errorf("querying attendees: %w", err)
	}

	// Build map: CampMinder person ID -> PocketBase person ID
	s.validPersonIDs = make(map[int]string)
	for _, record := range records {
		personCMID, _ := record.Get("person_id").(float64)
		personPBID := record.GetString("person")
		if personCMID > 0 && personPBID != "" {
			s.validPersonIDs[int(personCMID)] = personPBID
		}
	}

	slog.Info("Loaded enrolled persons", "count", len(s.validPersonIDs), "year", currentYear)
	return nil
}

// processRow processes a single CSV row
func (s *BunkRequestsSync) processRow(row []string, columnIndex map[string]int, year int) error {
	// Extract PersonID. A missing or malformed value here is a bad CSV row, not
	// an infrastructure failure -- kindred#2292.
	personIDStr := s.getColumn(row, columnIndex, "PersonID")
	if personIDStr == "" {
		return fmt.Errorf("%w: missing PersonID", errRejectedRecord)
	}

	personID, err := strconv.Atoi(personIDStr)
	if err != nil {
		return fmt.Errorf("%w: invalid PersonID: %s", errRejectedRecord, personIDStr)
	}

	// Validate person is enrolled and get their PocketBase ID
	personPBID, enrolled := s.validPersonIDs[personID]
	if !enrolled {
		// Skip silently - person not enrolled in current year
		s.Stats.Skipped++
		return nil
	}

	// Track this person as present in the CSV
	s.csvPersonIDs[personID] = true

	// Process each CSV field that maps to our field options
	for csvColumn, fieldName := range csvFieldMap {
		content := s.getColumn(row, columnIndex, csvColumn)

		// kindred#2484: socialize_with's source of truth is the CampMinder custom
		// field (cm_id 85803) whenever there is no CSV column to compare it against --
		// the coverage-increase population the issue documents (the custom field covers
		// everyone the CSV does, and a few more). A person absent from the
		// map, or present with an empty value (field synced but genuinely blank),
		// falls back to the CSV content unchanged, same as before.
		//
		// PR #2523 review: when BOTH sources carry a non-empty value and they
		// disagree, the CSV value wins, not the custom field. socialize_with's sole
		// consumer, orchestrator.py's _parse_socialize_preference, exact-matches the
		// value against exactly two literal strings with no AI fallback -- trusting an
		// unverified custom-field value on disagreement risks silently dropping the
		// request out of the social graph. The disagreement is still logged so the two
		// can be diffed in production, per the issue's own build note ("verify the
		// value shape matches before switching... before cutting over").
		if fieldName == socializeWithField {
			if customValue, ok := s.socializeWithByPerson[personPBID]; ok && customValue != "" {
				switch content {
				case "":
					content = customValue
				case customValue:
					// Agreement -- nothing to do.
				default:
					slog.Warn("socialize_with: CSV and custom field values disagree, keeping CSV value",
						"person_cm_id", personID,
						"csv_value", content,
						"custom_field_value", customValue)
				}
			}
		}

		// Check if record exists for this person/year/field combination
		existingRecords, err := s.App.FindRecordsByFilter(
			"original_bunk_requests",
			fmt.Sprintf("requester = {:requester} && year = %d && field = {:field}", year),
			"",
			1,
			0,
			dbx.Params{"requester": personPBID, "field": fieldName},
		)

		if err != nil {
			return fmt.Errorf("querying existing record for person %d field %s: %w", personID, fieldName, err)
		}

		// A blank cell means the family (or staff, for a notes column) cleared the answer, but only when
		// the row has the cell. The socialize answer's other source, blank here too, has to be read; it
		// counts when the file has no such column.
		blank := strings.TrimSpace(content) == ""
		cleared := blank && hasCell(row, columnIndex, csvColumn)
		if blank && fieldName == socializeWithField {
			_, synced := s.socializeWithByPerson[personPBID]
			cleared = !s.socializeWithUnread && (cleared || synced)
		}
		if blank && !cleared {
			continue
		}

		if s.summerOver[personID] {
			if err := s.followFile(existingRecords, answerKey{personID, fieldName}, personPBID, content, year); err != nil {
				return err
			}
			continue
		}

		if cleared {
			if err := s.withdrawAnswer(existingRecords, answerKey{personID, fieldName}, year); err != nil {
				return err
			}
			continue
		}

		// Calculate hash for the new content
		newHash := calculateContentHash(content)

		if len(existingRecords) > 0 {
			// Update existing record if content hash changed
			existing := existingRecords[0]
			existingHash := existing.GetString("content_hash")

			// Use hash comparison for change detection (more reliable than content comparison)
			if existingHash != newHash {
				existing.Set("content", content)
				existing.Set("content_hash", newHash)
				// Clear processed timestamp so Python processor knows to reprocess
				existing.Set("processed", "")
				// ...and to replace the requests made from the old text. An answer can be read again
				// with its text unchanged (reconcile_request_lifecycle), and then they stay.
				existing.Set("content_changed", true)

				if err := s.saveChangedAnswer(existing, answerKey{personID, fieldName}, year); err != nil {
					return err
				}

				s.Stats.Updated++
			} else if existing.GetString("content") != content {
				// The file is back to the words last read, after followFile stored others.
				existing.Set("content", content)
				if err := s.App.Save(existing); err != nil {
					return fmt.Errorf("storing the words of person %d field %s: %w", personID, fieldName, err)
				}
				s.Stats.Updated++
			} else {
				s.Stats.Skipped++
			}
		} else {
			// Create new record
			collection, err := s.App.FindCollectionByNameOrId("original_bunk_requests")
			if err != nil {
				return fmt.Errorf("finding collection: %w", err)
			}

			record := core.NewRecord(collection)
			record.Set("requester", personPBID)
			record.Set("year", year)
			record.Set("field", fieldName)
			record.Set("content", content)
			record.Set("content_hash", newHash)
			// Created and updated fields will be automatically set by PocketBase

			// Requests can be left from an answer cleared while the processor was still reading it.
			// The new answer replaces them.
			key := answerKey{personID, fieldName}
			if err := s.loadAnswersWithRequests(year); err != nil {
				return err
			}
			if s.answersWithRequests[key] {
				record.Set("content_changed", true)
				if err := s.saveChangedAnswer(record, key, year); err != nil {
					return err
				}
			} else if err := s.App.Save(record); err != nil {
				return fmt.Errorf("creating record for person %d field %s: %w", personID, fieldName, err)
			}

			s.Stats.Created++
		}
	}

	return nil
}

// followFile stores what the file says now for a camper whose summer is over, and touches no request
// (owner, 2026-12-27): the weekend pages show these words, and the requests are the record of the summer.
// So the processor is given nothing to read. The hash stays that of the words it last read, none for a
// first answer: if the camper signs up for another summer session, the next import sees the difference
// and has the answer read then.
//
// An answer can still be waiting to be read: its run failed, or reconcile_request_lifecycle asked for it
// again. It keeps waiting only while its words are the summer's own.
func (s *BunkRequestsSync) followFile(
	stored []*core.Record, key answerKey, personPBID, content string, year int,
) error {
	var answer *core.Record
	var count *int
	now := s.now().UTC().Format(types.DefaultDateLayout)
	switch {
	case strings.TrimSpace(content) == "":
		for _, cleared := range stored {
			if err := s.App.Delete(cleared); err != nil {
				return fmt.Errorf("deleting a cleared answer of person %d field %s: %w", key.personCMID, key.field, err)
			}
			s.Stats.Deleted++
		}
		return nil
	case len(stored) == 0:
		collection, err := s.App.FindCollectionByNameOrId("original_bunk_requests")
		if err != nil {
			return fmt.Errorf("finding collection: %w", err)
		}
		answer, count = core.NewRecord(collection), &s.Stats.Created
		answer.Set("requester", personPBID)
		answer.Set("year", year)
		answer.Set("field", key.field)
		answer.Set("processed", now)
	default:
		answer, count = stored[0], &s.Stats.Updated
		lateWords := answer.GetString("processed") == "" && answer.GetString("content_hash") != calculateContentHash(content)
		if answer.GetString("content") == content && !lateWords {
			s.Stats.Skipped++
			return nil
		}
		if lateWords {
			answer.Set("processed", now)
			answer.Set("content_hash", "")
			answer.Set("content_changed", false)
		}
	}
	answer.Set("content", content)
	if err := s.App.Save(answer); err != nil {
		return fmt.Errorf("storing the words of person %d field %s: %w", key.personCMID, key.field, err)
	}
	*count++
	return nil
}

// saveChangedAnswer stores an answer's new text. The processor will delete the requests made from the
// old one, so the answers that shared them are read again with it.
func (s *BunkRequestsSync) saveChangedAnswer(answer *core.Record, key answerKey, year int) error {
	err := s.App.RunInTransaction(func(txApp core.App) error {
		if err := txApp.Save(answer); err != nil {
			return fmt.Errorf("saving the answer: %w", err)
		}
		requests, err := machineRequestsFrom(txApp, key, year)
		if err != nil {
			return err
		}
		return readSharersAgain(txApp, requests, key, year, true)
	})
	if err != nil {
		return fmt.Errorf("updating record for person %d field %s: %w", key.personCMID, key.field, err)
	}
	return nil
}

// machineRequestsFrom is every request made from one answer, but for those staff had a hand in making.
func machineRequestsFrom(app core.App, key answerKey, year int) ([]*core.Record, error) {
	requests, err := app.FindRecordsByFilter("bunk_requests",
		"requester_id = {:requester} && year = {:year} && source_field = {:field}", "", 0, 0,
		dbx.Params{"requester": key.personCMID, "year": year, "field": key.field})
	if err != nil {
		return nil, fmt.Errorf("finding its requests: %w", err)
	}
	return slices.DeleteFunc(requests, isHandMadeBunkRequest), nil
}

// readSharersAgain has the processor read the camper's other answers that these requests, about to be
// deleted, also stand for. Two answers that ask for the same thing are saved as one request under the
// stronger question, by the processor (metadata.merged_sources) or by a staff merge (source_fields).
// Unread, what the other answer asks for would be gone with nothing to bring it back. It is not marked
// changed: what else was made from it stays.
//
// A camper whom two answers only name has one request too (processing/only_named.py), which does not list
// the other answer, so that one is found by the name in it. When staff declined it, the processor leaves the
// decline while it finds the name in another answer (declinesStay). With a cleared answer the decline goes too,
// and the other one is left alone: read again, it would ask them a second time.
func readSharersAgain(app core.App, requests []*core.Record, key answerKey, year int, declinesStay bool) error {
	sharers := map[string]bool{}
	var onlyNamed []string
	for _, br := range requests {
		var fields []string
		_ = br.UnmarshalJSONField("source_fields", &fields) // isHandMadeBunkRequest read it already
		for _, field := range fields {
			sharers[field] = true
		}
		var metadata struct {
			MergedSources []struct {
				Field string `json:"source_field"`
			} `json:"merged_sources"`
			OnlyNamed   bool            `json:"only_named"`
			TargetName  string          `json:"target_name"`
			SessionMove json.RawMessage `json:"before_session_move"`
		}
		if err := br.UnmarshalJSONField("metadata", &metadata); err != nil {
			slog.Warn("bunk_requests: could not read which answers a request came from", "id", br.Id, "error", err)
		}
		for _, source := range metadata.MergedSources {
			sharers[source.Field] = true
		}
		// One declined for a session move staff did not decline
		staffDeclined := br.GetBool("staff_touched") && br.GetString("status") == "declined" && metadata.SessionMove == nil
		if metadata.OnlyNamed && (declinesStay || !staffDeclined) {
			onlyNamed = append(onlyNamed, metadata.TargetName)
		}
	}
	if err := addAnswersNaming(app, sharers, onlyNamed, key.personCMID, year); err != nil {
		return err
	}
	delete(sharers, key.field)
	if len(sharers) == 0 {
		return nil
	}
	_, err := markAnswersUnprocessed(app, key.personCMID, year, sharers, time.Time{})
	return err
}

// addAnswersNaming adds the camper's answers that have one of the names. The last name is enough, as an answer may
// have a nickname before it: one read in vain costs less than a name nobody sees.
func addAnswersNaming(app core.App, fields map[string]bool, names []string, requesterCMID, year int) error {
	if len(names) == 0 {
		return nil
	}
	answers, err := app.FindRecordsByFilter("original_bunk_requests",
		"requester.cm_id = {:requester} && year = {:year}", "", 0, 0,
		dbx.Params{"requester": requesterCMID, "year": year})
	if err != nil {
		return fmt.Errorf("finding the answers with a name: %w", err)
	}
	for _, answer := range answers {
		field := answer.GetString("field")
		if !slices.Contains(answersWithNames, field) {
			continue
		}
		written := nameWords(answer.GetString("content"))
		for _, name := range names {
			words := nameWords(name)
			if len(words) == 0 {
				continue
			}
			last := words[len(words)-1]
			if slices.Contains(written, last) || slices.Contains(written, last+"s") { // "Voss's"
				fields[field] = true
			}
		}
	}
	return nil
}

// answersWithNames is ANSWERS_WITH_NAMES in processing/only_named.py.
var answersWithNames = []string{"bunk_request_form", "bunking_notes", "internal_notes"}

var apostrophes = strings.NewReplacer("'", "", "\u2018", "", "\u2019", "", "\u02bc", "", "`", "")

// nameWords is the words of a text, without case, accents and apostrophes.
func nameWords(text string) []string {
	return strings.FieldsFunc(apostrophes.Replace(jotform.Fold(text)), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
}

// withdrawAnswer deletes a cleared answer and the requests made from it, together: a request left
// behind would still be placed by, with no answer to check it against. Staff's edits of those requests
// go too (owner, 2026-12-23). One typed in by hand stays, as in the sweeps.
//
// It also runs with no answer row left, for the requests of an answer cleared before this rule, or
// cleared while the processor was still reading it.
//
// Never for a camper whose summer is over (followFile): the answer often goes blank then only because the
// family signed up for something else.
func (s *BunkRequestsSync) withdrawAnswer(answers []*core.Record, key answerKey, year int) error {
	if err := s.loadAnswersWithRequests(year); err != nil {
		return err
	}
	if len(answers) == 0 && !s.answersWithRequests[key] {
		return nil
	}
	deleted := 0
	err := s.App.RunInTransaction(func(txApp core.App) error {
		deleted = 0
		for _, answer := range answers {
			if err := txApp.Delete(answer); err != nil {
				return fmt.Errorf("deleting the answer: %w", err)
			}
			deleted++
		}
		requests, err := machineRequestsFrom(txApp, key, year)
		if err != nil {
			return err
		}
		if err := readSharersAgain(txApp, requests, key, year, false); err != nil {
			return err
		}
		for _, br := range requests {
			if err := txApp.Delete(br); err != nil {
				return fmt.Errorf("deleting request %s: %w", br.Id, err)
			}
			deleted++
		}
		return takeDropdownOffLists(txApp, key, year)
	})
	if err != nil {
		return fmt.Errorf("withdrawing a cleared answer for person %d field %s: %w", key.personCMID, key.field, err)
	}
	s.Stats.Deleted += deleted
	return nil
}

// takeDropdownOffLists takes an emptied dropdown answer off the camper's older or younger requests that list it
// as one of their answers. Before every answer kept a request of its own (2027-01-01), the list was all there
// was of the weaker answers. What staff worked on stays as it is. The processor does the same for a dropdown
// answer that changed (_take_dropdown_off_lists in request_repository.py).
func takeDropdownOffLists(app core.App, key answerKey, year int) error {
	if key.field != socializeWithField {
		return nil
	}
	rows, err := app.FindRecordsByFilter("bunk_requests",
		"requester_id = {:requester} && year = {:year} && request_type = 'age_preference'", "", 0, 0,
		dbx.Params{"requester": key.personCMID, "year": year})
	if err != nil {
		return fmt.Errorf("finding the older or younger requests: %w", err)
	}
	for _, br := range rows {
		metadata := requestMetadata(br)
		_, merged := metadata["merged_from"]
		if _, split := metadata[bunkrequests.SplitApartKey]; split || merged || isStaffWork(br) {
			continue
		}
		sources, _ := metadata["merged_sources"].([]any)
		left := slices.DeleteFunc(slices.Clone(sources), func(source any) bool {
			from, _ := source.(map[string]any)
			return from["source_field"] == socializeWithField
		})
		if len(left) == len(sources) {
			continue
		}
		metadata["merged_sources"] = left
		br.Set("metadata", metadata)
		if err := app.Save(br); err != nil {
			return fmt.Errorf("taking the dropdown off request %s: %w", br.Id, err)
		}
	}
	return nil
}

// campersWhoseSummerIsOver is every camper whose last session of the year ended before today, camp
// time. An answer names no session and the processor may file its requests under any the camper is
// enrolled in, so all of them have to be over. Only session types with bunk requests count
// (VALID_BUNKING_SESSION_TYPES in Python): a fall weekend does not reopen the summer. A session with
// no end date is not over. One that staff marked cancelled is not still to come either, and where it is all
// a camper had, its dates count as before: the mark alone must not open their requests to a sweep.
func campersWhoseSummerIsOver(app core.App, year int, now time.Time) (map[int]bool, error) {
	var ids []int
	err := app.DB().NewQuery(`
		SELECT a.person_id
		FROM attendees a
		JOIN camp_sessions s ON s.id = a.session
		WHERE a.year = {:year} AND a.status_id = 2 AND a.` + retiredAtField + ` = ''
		  AND s.session_type IN ('` + sessionTypeMain + `', '` + sessionTypeEmbedded + `', 'ag')
		GROUP BY a.person_id
		HAVING COUNT(CASE WHEN s.` + RunningFilter + ` AND (s.end_date = '' OR substr(s.end_date, 1, 10) >= {:today})
		             THEN 1 END) = 0
		   AND (COUNT(CASE WHEN s.` + RunningFilter + ` THEN 1 END) > 0
		        OR (MIN(s.end_date) != '' AND MAX(substr(s.end_date, 1, 10)) < {:today}))`).
		Bind(dbx.Params{"year": year, "today": now.In(campLocation()).Format("2006-01-02")}).Column(&ids)
	if err != nil {
		return nil, fmt.Errorf("reading whose summer is over: %w", err)
	}
	over := make(map[int]bool, len(ids))
	for _, id := range ids {
		over[id] = true
	}
	return over, nil
}

// withSummerAhead drops the campers in summerOver from those a sweep is about to delete. A camper who is
// no longer enrolled is never in summerOver, so theirs still go.
func (s *BunkRequestsSync) withSummerAhead(personCMIDs []int) []int {
	return slices.DeleteFunc(personCMIDs, func(id int) bool { return s.summerOver[id] })
}

// loadAnswersWithRequests fills answersWithRequests, once a run.
func (s *BunkRequestsSync) loadAnswersWithRequests(year int) error {
	if s.answersWithRequests != nil {
		return nil
	}
	var rows []struct {
		Requester int    `db:"requester_id"`
		Field     string `db:"source_field"`
	}
	err := s.App.DB().NewQuery("SELECT DISTINCT requester_id, source_field FROM bunk_requests WHERE year = {:year}").
		Bind(dbx.Params{"year": year}).All(&rows)
	if err != nil {
		return fmt.Errorf("reading which answers have requests: %w", err)
	}
	s.answersWithRequests = make(map[answerKey]bool, len(rows))
	for _, r := range rows {
		s.answersWithRequests[answerKey{r.Requester, r.Field}] = true
	}
	return nil
}

// findOrphanedPersonIDs returns person CampMinder IDs that have existing OBRs
// but are not present in the current CSV (i.e., no longer enrolled).
func findOrphanedPersonIDs(csvPersonIDs map[int]bool, existingOBRPersonIDs []int) []int {
	var orphaned []int
	for _, personID := range existingOBRPersonIDs {
		if !csvPersonIDs[personID] {
			orphaned = append(orphaned, personID)
		}
	}
	return orphaned
}

// purgeOrphanedRequests deletes OBRs and BRs for persons no longer in the CSV.
// Called after CSV sync to clean up data from campers who have cancelled/unenrolled. A camper still
// enrolled whose summer is over keeps theirs (withSummerAhead).
// Returns the set of OBR person cm_ids (post-purge) for use by the zombie BR sweep, or nil when
// this run must not sweep at all; RunSync then skips the zombie sweep as well.
func (s *BunkRequestsSync) purgeOrphanedRequests(year int) (map[int]bool, error) {
	// This sweep is hand-rolled rather than routed through
	// BaseSyncService.DeleteOrphansGuarded, so it does not pick up
	// OrphanSweepGuard's Rejected arm for free -- orphan_guard.go's own doc
	// warns this is exactly the gap a hand-rolled sweep falls into. A row
	// this run's processRow rejected (kindred#2292) never reaches
	// s.csvPersonIDs, which makes its still-current requester look identical
	// to one who genuinely cancelled. Skip explicitly rather than purge on an
	// incomplete set (kindred#2295's precondition, applied by hand here).
	if s.skipSweepForRejections("bunk_requests", nil) {
		return nil, nil
	}

	// A camper missing from attendees never reaches s.csvPersonIDs either, and a
	// hand-made request is kept only while its camper is enrolled there. So an
	// attendee sync that came back short makes an enrolled camper look gone, and
	// staff decisions and hand-made requests do not come back with the next one.
	// Wait for a complete sync, as the cabin cleanup does. The nil set stops the
	// zombie sweep too.
	hold := s.enrollmentHold
	if hold == "" {
		hold = enrollmentDeleteHold(s.App, year)
	}
	if hold != "" {
		slog.Warn("bunk_requests: request cleanup held until a complete attendee sync",
			"year", year, "reason", hold)
		return nil, nil
	}

	// The upload refuses a file this short, so this one was cut on disk or is from before that check.
	if covered := countCovered(s.csvPersonIDs, s.answeredBefore); leavesOutMost(covered, len(s.answeredBefore)) {
		slog.Warn("bunk_requests: request cleanup skipped, because the uploaded file leaves out most of the "+
			"campers whose requests are stored; upload the whole season's report again",
			"year", year, "in_file", covered, "stored", len(s.answeredBefore))
		return nil, nil
	}

	if len(s.csvPersonIDs) == 0 {
		slog.Info("No CSV persons tracked, skipping orphan purge")
		return nil, nil
	}

	// Query all OBRs for this year
	existingOBRs, err := s.App.FindRecordsByFilter(
		"original_bunk_requests",
		fmt.Sprintf("year = %d", year),
		"",
		0,
		0,
	)
	if err != nil {
		return nil, fmt.Errorf("querying existing OBRs for orphan purge: %w", err)
	}

	// Expand requester relation to get cm_id
	if errs := s.App.ExpandRecords(existingOBRs, []string{"requester"}, nil); len(errs) > 0 {
		slog.Warn("Some requester expansions failed during orphan purge", "errors", errs)
	}

	// Collect unique requester cm_ids from existing OBRs
	obrsByPerson := make(map[int][]*core.Record)
	for _, obr := range existingOBRs {
		requester := obr.ExpandedOne("requester")
		if requester == nil {
			continue
		}
		personCMID, _ := requester.Get("cm_id").(float64)
		if personCMID <= 0 {
			continue
		}
		cmID := int(personCMID)
		obrsByPerson[cmID] = append(obrsByPerson[cmID], obr)
	}

	// Build the OBR person set (returned for zombie sweep)
	obrPersonIDs := make(map[int]bool, len(obrsByPerson))
	for cmID := range obrsByPerson {
		obrPersonIDs[cmID] = true
	}

	// Find persons not in the CSV
	existingPersonIDs := make([]int, 0, len(obrsByPerson))
	for cmID := range obrsByPerson {
		existingPersonIDs = append(existingPersonIDs, cmID)
	}
	orphanedIDs := s.withSummerAhead(findOrphanedPersonIDs(s.csvPersonIDs, existingPersonIDs))

	if len(orphanedIDs) == 0 {
		slog.Info("No orphaned requests to purge")
		return obrPersonIDs, nil
	}

	// Delete OBRs and BRs for orphaned persons
	totalOBRs := 0
	totalBRs := 0
	keptManual := 0
	enrolled := s.newEnrolledThisYear(year)
	for _, cmID := range orphanedIDs {
		// Delete OBRs
		for _, obr := range obrsByPerson[cmID] {
			if err := s.App.Delete(obr); err != nil {
				slog.Error("Failed to delete orphaned OBR", "person_cm_id", cmID, "error", err)
				s.Stats.Errors++
				continue
			}
			totalOBRs++
		}

		// Delete BRs for this person
		brs, err := s.App.FindRecordsByFilter(
			"bunk_requests",
			fmt.Sprintf("requester_id = %d && year = %d", cmID, year),
			"", 0, 0,
		)
		if err != nil {
			slog.Error("Failed to query BRs for orphaned person", "person_cm_id", cmID, "error", err)
			continue
		}
		for _, br := range brs {
			if enrolled.keepsHandMade(br, cmID) {
				keptManual++
				continue
			}
			if err := s.App.Delete(br); err != nil {
				slog.Error("Failed to delete orphaned BR", "person_cm_id", cmID, "error", err)
				s.Stats.Errors++
				continue
			}
			totalBRs++
		}

		// Remove purged persons from the OBR set
		delete(obrPersonIDs, cmID)
	}

	s.Stats.Deleted += totalOBRs + totalBRs

	slog.Info("Purged orphaned requests",
		"persons", len(orphanedIDs),
		"obrs_deleted", totalOBRs,
		"brs_deleted", totalBRs,
		"hand_made_kept", keptManual,
	)
	return obrPersonIDs, nil
}

// enrolledThisYear is the one retention rule both request sweeps share: a
// request typed in by hand is kept only while its camper has an active
// enrollment (status_id = 2, the solver's "active enrolled") in any session of
// the year, and is swept with the rest once they do not. A camper's absence
// from the CSV says nothing about a hand-made request, enrollment does.
//
// Enrollment is read lazily, in one batch query, the first time a hand-made
// row is met. CampMinder reuses ids across years, so year is in the filter. If
// the read fails, every hand-made row is kept for the run (an unreadable
// roster cannot prove anyone un-enrolled) and the error is counted.
type enrolledThisYear struct {
	s      *BunkRequestsSync
	year   int
	loaded bool
	ids    map[int]bool // nil after a failed read
}

func (s *BunkRequestsSync) newEnrolledThisYear(year int) *enrolledThisYear {
	return &enrolledThisYear{s: s, year: year}
}

// keepsHandMade reports whether br is a hand-made request that must survive
// the sweep because its requester is enrolled this year.
func (e *enrolledThisYear) keepsHandMade(br *core.Record, cmID int) bool {
	if !isHandMadeBunkRequest(br) {
		return false
	}
	if !e.loaded {
		e.loaded = true
		ids, err := e.s.loadEnrolledPersonIDs(e.year)
		if err != nil {
			slog.Error("Failed to read enrollment for request sweep; keeping hand-made requests", "error", err)
			e.s.Stats.Errors++
		} else {
			e.ids = ids
		}
	}
	return e.ids == nil || e.ids[cmID]
}

// loadEnrolledPersonIDs returns the person cm_ids with status_id = 2 in the
// year, in one query.
func (s *BunkRequestsSync) loadEnrolledPersonIDs(year int) (map[int]bool, error) {
	rows, err := s.App.FindRecordsByFilter(
		"attendees",
		liveRowsFilter(fmt.Sprintf("year = %d && status_id = 2", year)),
		"", 0, 0,
	)
	if err != nil {
		return nil, fmt.Errorf("querying enrolled attendees for request sweep: %w", err)
	}
	out := make(map[int]bool, len(rows))
	for _, a := range rows {
		if id, ok := a.Get("person_id").(float64); ok && id > 0 {
			out[int(id)] = true
		}
	}
	return out, nil
}

// findZombieBRPersonIDs returns requester cm_ids that have BRs but no OBRs and are not in the CSV.
// These are "zombie" BRs — their OBRs were already purged in a prior run, so the OBR-based purge
// can't see them. They persist forever unless explicitly swept.
func findZombieBRPersonIDs(csvPersonIDs, obrPersonIDs map[int]bool, brRequesterIDs []int) []int {
	seen := make(map[int]bool)
	var zombies []int
	for _, cmID := range brRequesterIDs {
		if seen[cmID] {
			continue
		}
		seen[cmID] = true
		if !csvPersonIDs[cmID] && !obrPersonIDs[cmID] {
			zombies = append(zombies, cmID)
		}
	}
	return zombies
}

// purgeZombieBRs deletes BRs whose requesters have no OBRs and are not in the CSV.
// This runs AFTER the OBR-based purge to catch BRs that survived because their OBRs
// were already deleted in a prior purge cycle. Requests typed in by hand are kept
// while the camper is enrolled this year (see enrolledThisYear), and every request of a camper whose
// summer is over (withSummerAhead).
func (s *BunkRequestsSync) purgeZombieBRs(year int, obrPersonIDs map[int]bool) error {
	// Query all BR requester_ids for this year
	brs, err := s.App.FindRecordsByFilter(
		"bunk_requests",
		fmt.Sprintf("year = %d", year),
		"",
		0,
		0,
	)
	if err != nil {
		return fmt.Errorf("querying BRs for zombie sweep: %w", err)
	}

	// Collect unique requester cm_ids
	var brRequesterIDs []int
	brsByRequester := make(map[int][]*core.Record)
	for _, br := range brs {
		cmID, _ := br.Get("requester_id").(float64)
		if cmID <= 0 {
			continue
		}
		id := int(cmID)
		brRequesterIDs = append(brRequesterIDs, id)
		brsByRequester[id] = append(brsByRequester[id], br)
	}

	zombieIDs := s.withSummerAhead(findZombieBRPersonIDs(s.csvPersonIDs, obrPersonIDs, brRequesterIDs))
	if len(zombieIDs) == 0 {
		return nil
	}

	totalBRs := 0
	keptManual := 0
	purgedPersons := 0
	enrolled := s.newEnrolledThisYear(year)
	for _, cmID := range zombieIDs {
		deletedForPerson := 0
		for _, br := range brsByRequester[cmID] {
			if enrolled.keepsHandMade(br, cmID) {
				keptManual++
				continue
			}
			if err := s.App.Delete(br); err != nil {
				slog.Error("Failed to delete zombie BR", "requester_cm_id", cmID, "error", err)
				s.Stats.Errors++
				continue
			}
			totalBRs++
			deletedForPerson++
		}
		if deletedForPerson > 0 {
			purgedPersons++
		}
	}

	s.Stats.Deleted += totalBRs

	slog.Info("Purged zombie BRs (requesters with no OBRs, not in CSV)",
		"persons", purgedPersons,
		"brs_deleted", totalBRs,
		"hand_made_kept", keptManual,
	)
	return nil
}

// manualSourceField is the source_field the request-review UI's create modal
// (CreateRequestModal) writes for what a family told us, typed in by hand. It mirrors
// SourceField.MANUAL in the Python pipeline.
const manualSourceField = "manual"

// isHandMadeBunkRequest reports whether a bunk_requests row is, or absorbed, a
// request typed in by hand. source_field is "manual" for a hand-made row, and
// a merged row lists every contributing channel in source_fields, so a merge
// that swallowed a hand-made request still counts. One that the processor put in
// front of a hand-made request does not: that one keeps a row of its own, which
// is shown again when this one goes (freeMerged). staff_touched is NOT used:
// it also flips when staff merely edit an AI-derived row, which is not a
// hand-made request.
func isHandMadeBunkRequest(br *core.Record) bool {
	if br.GetString("source_field") == manualSourceField {
		return true
	}
	var fields []string
	if err := br.UnmarshalJSONField("source_fields", &fields); err != nil {
		// An unreadable value cannot prove the row machine-made; keep it rather
		// than delete possible staff work.
		return true
	}
	return slices.Contains(fields, manualSourceField) && !keepsTypedInApart(br)
}

// keepsTypedInApart reports whether the processor, and not staff, joined a hand-made request to this one:
// its answer is listed in merged_sources, and no staff merge (merged_from) is noted.
func keepsTypedInApart(br *core.Record) bool {
	metadata := requestMetadata(br)
	if _, merged := metadata["merged_from"]; merged {
		return false
	}
	sources, _ := metadata["merged_sources"].([]any)
	return slices.ContainsFunc(sources, func(source any) bool {
		from, _ := source.(map[string]any)
		return from["source_field"] == manualSourceField
	})
}

// hasCell reports whether the row has a cell for the column, by getColumn's matching. The file may
// not have the column, and a row that was cut short ends before it.
func hasCell(row []string, columnIndex map[string]int, columnName string) bool {
	for col, idx := range columnIndex {
		if strings.EqualFold(col, columnName) && idx < len(row) {
			return true
		}
	}
	return false
}

// getColumn safely retrieves a column value by name
func (s *BunkRequestsSync) getColumn(row []string, columnIndex map[string]int, columnName string) string {
	// Try exact match first
	if idx, ok := columnIndex[columnName]; ok && idx < len(row) {
		return strings.TrimSpace(row[idx])
	}

	// Try case-insensitive match
	for col, idx := range columnIndex {
		if strings.EqualFold(col, columnName) && idx < len(row) {
			return strings.TrimSpace(row[idx])
		}
	}

	return ""
}

// getCurrentYear returns the current camp year from config
func (s *BunkRequestsSync) getCurrentYear() int {
	return s.Client.GetSeasonID()
}

// GetStats returns sync statistics
func (s *BunkRequestsSync) GetStats() Stats {
	return s.Stats
}

// WasSuccessful returns whether the sync completed successfully
func (s *BunkRequestsSync) WasSuccessful() bool {
	return s.SyncSuccessful
}

// Sync implements the Service interface - calls RunSync with year-prefixed CSV path
func (s *BunkRequestsSync) Sync(_ context.Context) error {
	// Get current year from config
	currentYear := s.getCurrentYear()

	// Use year-prefixed CSV file from pb_data directory
	return s.RunSync(bunkRequestsCSVPath(s.App, currentYear), 0)
}
