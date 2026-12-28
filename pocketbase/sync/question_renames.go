package sync

import (
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// CampMinder's admins can reword a question at any time, and many jobs find a question by its wording,
// so a rename empties a column and nothing complains (kindred#3710). The definitions sync keeps the old
// name and the day, and Manage > Sync shows them for renameNoticeDays. It changes no matching.

// renameNoticeDays is how long a rename stays on the page. The definitions sync runs weekly, so a
// count of the last run alone would be gone at the next one.
const renameNoticeDays = 30

// congregationQuestion is the one question normalize_geographic reads. household_demographics reads
// it too, by its name.
const (
	congregationQuestion     = "HH-Name of Congregation"
	congregationQuestionCMID = 34485
)

// analyticsQuestions are the questions Analytics reads: APPLICATION_FORM_FIELDS,
// TOTAL_ADULTS_FIELD and ADDITIONAL_ADULTS_FIELD in api/services/metrics_repository.py.
var analyticsQuestions = []string{
	"CA-Donation amount", "CA-FinancialAssistanceInterest", "Total Adults-FC", fieldAdditionalAdults,
}

// routes reports a name one of a job's own field maps has a column for. The jobs trim a name first.
func routes(columnFor ...func(string) string) func(string) bool {
	return func(name string) bool {
		return slices.ContainsFunc(columnFor, func(column func(string) string) bool {
			return column(normalizeFieldName(name)) != ""
		})
	}
}

// questionReaders are the jobs (and "analytics", which is not one) that find a question by its name,
// each with its own routing (numberReaders only one that is not in questionNames). The wider
// is...Field checks would not do here: they also admit retired questions whose answers are stored
// nowhere.
var questionReaders = []struct {
	id    string
	reads func(name string) bool
}{
	{"analytics", func(name string) bool { return slices.Contains(analyticsQuestions, name) }},
	{"camper_dietary", routes(MapDietaryFieldToColumn)},
	{"camper_transportation", routes(MapTransportationFieldToColumn)},
	{serviceNameFamilyCampDerived, func(name string) bool { return routedFamilyCampFields[normalizeFieldName(name)] }},
	{serviceNameFinancialAidApplications, func(name string) bool { return isFAFieldName(normalizeFieldName(name)) }},
	{serviceNameHouseholdDemographics, routes(MapHHFieldToColumn, MapHouseholdFieldToColumn)},
	{"normalize_geographic", func(name string) bool { return name == congregationQuestion }},
	{"quest_registrations", routes(MapQuestFieldToColumn)},
	{serviceNameStaffApplications, routes(MapStaffAppFieldToColumn)},
	{"staff_skills", func(name string) bool { return strings.HasPrefix(normalizeFieldName(name), staffSkillPrefix) }},
	{serviceNameStaffVehicleInfo, routes(MapSVIFieldToColumnImpl)},
}

// numberReaders are the readers that find a question by its number in questionNames first.
var numberReaders = []string{
	"analytics", serviceNameFamilyCampDerived, serviceNameFinancialAidApplications, "normalize_geographic",
}

// readersByName lists who finds the question by any of these names, in questionReaders' order. Never nil.
func readersByName(cmID int, names ...string) []string {
	readers := []string{}
	if uncollectedFieldCMIDs[cmID] {
		return readers
	}
	name, numbered := questionNames[cmID]
	for _, reader := range questionReaders {
		// It finds this one by number, so a rename is nothing to it. Analytics knows only its own
		// questions' numbers (QUESTION_NUMBERS), and takes any other question that gets one of their names.
		if numbered && slices.Contains(numberReaders, reader.id) &&
			(reader.id != "analytics" || slices.Contains(analyticsQuestions, name)) {
			continue
		}
		if slices.ContainsFunc(names, reader.reads) {
			readers = append(readers, reader.id)
		}
	}
	return readers
}

// noteRename adds the old name and the time to pbData when CampMinder now calls a stored question
// something else. After an earlier rename the old name is whichever of the two something looks for,
// however long ago that was; when that can't tell them apart, the first one within the notice's window.
// A rename back to it clears the notice.
func noteRename(stored *core.Record, pbData map[string]any, now time.Time) {
	if stored == nil {
		return
	}
	oldName, newName := stored.GetString("name"), pbData["name"]
	if oldName == newName {
		return
	}
	if first := stored.GetString("previous_name"); first != "" {
		cmID := stored.GetInt("cm_id")
		firstRead, oldRead := len(readersByName(cmID, first)) > 0, len(readersByName(cmID, oldName)) > 0
		recent := stored.GetDateTime("renamed_at").Time().After(now.AddDate(0, 0, -renameNoticeDays))
		if (firstRead && !oldRead) || (firstRead == oldRead && recent) {
			oldName = first
		}
	}
	if oldName == newName {
		pbData["previous_name"], pbData["renamed_at"] = "", ""
		return
	}
	pbData["previous_name"], pbData["renamed_at"] = oldName, now
}

// QuestionRename is one renamed CampMinder question as Manage > Sync shows it.
type QuestionRename struct {
	CMID    int      `json:"cm_id"`
	OldName string   `json:"old_name"`
	NewName string   `json:"new_name"`
	Day     string   `json:"day"`     // the Pacific day the sync saw it
	ReadBy  []string `json:"read_by"` // readersByName: job ids, and "analytics"
}

// renamedQuestions lists the renames of the last renameNoticeDays: those something reads by name
// first, then the newest first.
func renamedQuestions(app core.App, now time.Time) []QuestionRename {
	since := now.AddDate(0, 0, -renameNoticeDays).UTC().Format(types.DefaultDateLayout)
	defs, err := app.FindRecordsByFilter("custom_field_defs",
		"previous_name != '' && renamed_at > {:since}", "-renamed_at,name", 0, 0, dbx.Params{"since": since})
	if err != nil {
		slog.Warn("Could not read the renamed questions", "error", err)
		return nil
	}
	renames := make([]QuestionRename, 0, len(defs))
	for _, def := range defs {
		cmID, oldName, newName := def.GetInt("cm_id"), def.GetString("previous_name"), def.GetString("name")
		renames = append(renames, QuestionRename{
			CMID: cmID, OldName: oldName, NewName: newName, Day: campDay(def.GetString("renamed_at")),
			ReadBy: readersByName(cmID, oldName, newName),
		})
	}
	slices.SortStableFunc(renames, func(a, b QuestionRename) int {
		return min(len(b.ReadBy), 1) - min(len(a.ReadBy), 1)
	})
	return renames
}
