package sync

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"os"
	"regexp"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// CampMinder lets its admins reword a question at any time, and many jobs find a question by its
// wording (kindred#3710). These drive the real definitions sync, because the danger is in the save
// that overwrites the old name.

const renamedFieldCMID = 7101

func newRenameTestApp(t *testing.T) core.App {
	t.Helper()
	app := testapp.FromTemplate(t, "newRenameTestApp", func(t *testing.T, app core.App) {
		defs := core.NewBaseCollection("custom_field_defs")
		defs.Fields.Add(&core.NumberField{Name: "cm_id"})
		defs.Fields.Add(&core.TextField{Name: "name"})
		defs.Fields.Add(&core.BoolField{Name: "is_active"})
		defs.Fields.Add(&core.TextField{Name: "previous_name"})
		defs.Fields.Add(&core.DateField{Name: "renamed_at"})
		saveCollection(t, app, defs)
	})
	t.Cleanup(app.Cleanup)
	return app
}

// syncDefinitions runs the job once, on day, with CampMinder calling the question name.
func syncDefinitions(t *testing.T, app core.App, day time.Time, name string, active bool) {
	t.Helper()
	withNow(t, day)
	serveCampMinder(t, fakeCampMinder{"persons/custom-fields": {
		{"id": renamedFieldCMID, "name": name, "isActive": active},
		{"id": otherFieldCMID, "name": "Shirt Size", "isActive": true},
	}})
	s := NewCustomFieldDefinitionsSync(app, newTestCampMinderClient(t, uncollectedTestYear))
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}
}

// Not parallel: t.Setenv for the client, serveCampMinder and withNow swap globals.
func TestTheDefinitionsSyncRemembersARename(t *testing.T) {
	day := func(n int) time.Time { return time.Date(2026, time.December, n, 20, 0, 0, 0, time.UTC) }
	type run struct {
		day    int
		name   string
		active bool
	}
	first := run{1, "Family Camp-Goals Attending", true}
	weekend := []string{"family_camp_derived"}
	for _, tc := range []struct {
		name string
		runs []run
		want []QuestionRename
	}{
		{"the first load says nothing", []run{first}, nil},
		{"a change that is not the name says nothing", []run{first, {8, first.name, false}}, nil},
		{"a rename is reported", []run{first, {8, "Family Camp-Your Goals", true}},
			[]QuestionRename{{renamedFieldCMID, first.name, "Family Camp-Your Goals", "2026-12-08", weekend}}},
		{"once, and it survives the next runs",
			[]run{first, {8, "Family Camp-Your Goals", true}, {15, "Family Camp-Your Goals", true},
				{16, "Family Camp-Your Goals", false}},
			[]QuestionRename{{renamedFieldCMID, first.name, "Family Camp-Your Goals", "2026-12-08", weekend}}},
		// The jobs still look for the first name, so the second rename must not hide it.
		{"renamed twice in the window keeps the name the jobs know",
			[]run{first, {8, "Goals", true}, {15, "Your Goals", true}},
			[]QuestionRename{{renamedFieldCMID, first.name, "Your Goals", "2026-12-15", weekend}}},
		{"renamed back says nothing", []run{first, {8, "Goals", true}, {15, first.name, true}}, nil},
		// Nobody repaired the job after the first rename, so it is still cut off.
		{"renamed again long after keeps the name the jobs know",
			[]run{first, {8, "Goals", true}, {50, "Your Goals", true}},
			[]QuestionRename{{renamedFieldCMID, first.name, "Your Goals", "2027-01-19", weekend}}},
		{"renamed back long after says nothing", []run{first, {8, "Goals", true}, {50, first.name, true}}, nil},
		{"renamed away from a name a job had just come to know",
			[]run{{1, "Goals", true}, {8, first.name, true}, {15, "Your Goals", true}},
			[]QuestionRename{{renamedFieldCMID, first.name, "Your Goals", "2026-12-15", weekend}}},
		{"renamed again long after starts over when no job knows either name",
			[]run{{1, "Song", true}, {8, "Favorite song", true}, {50, "Best song", true}},
			[]QuestionRename{{renamedFieldCMID, "Favorite song", "Best song", "2027-01-19", []string{}}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := newRenameTestApp(t)
			var last time.Time
			for _, r := range tc.runs {
				last = day(r.day)
				syncDefinitions(t, app, last, r.name, r.active)
			}
			got := renamedQuestions(app, last)
			if len(got) != len(tc.want) {
				t.Fatalf("renamedQuestions = %+v, want %+v", got, tc.want)
			}
			for i := range got {
				if got[i].CMID != tc.want[i].CMID || got[i].OldName != tc.want[i].OldName || got[i].NewName != tc.want[i].NewName ||
					got[i].Day != tc.want[i].Day || !slices.Equal(got[i].ReadBy, tc.want[i].ReadBy) {
					t.Errorf("rename %d = %+v, want %+v", i, got[i], tc.want[i])
				}
			}
		})
	}
}

func addRename(t *testing.T, app core.App, cmID int, oldName, newName, at string) {
	t.Helper()
	saveRecord(t, app, "custom_field_defs", map[string]any{
		"cm_id": cmID, "name": newName, "previous_name": oldName, "renamed_at": at,
	})
}

func TestRenamedQuestionsListsThirtyDaysUsedOnesFirst(t *testing.T) {
	t.Parallel()
	app := newRenameTestApp(t)
	addFieldDef(t, app, 1, "Never renamed")
	addRename(t, app, 2, "Old and gone", "Old", "2026-11-19 12:00:00.000Z")
	addRename(t, app, 3, "Shirt Size", "T-shirt size", "2026-12-19 12:00:00.000Z")
	addRename(t, app, 4, "BUS-to camp", "Bus there", "2026-11-21 12:00:00.000Z")
	// 6:30 pm on the 14th on the West Coast.
	addRename(t, app, 5, "Song", "Favorite song", "2026-12-15 02:30:00.000Z")

	got := renamedQuestions(app, time.Date(2026, time.December, 20, 12, 0, 0, 0, time.UTC))
	lines := make([]string, 0, len(got))
	for _, r := range got {
		lines = append(lines, r.Day+" "+r.OldName+" > "+r.NewName)
	}
	want := []string{
		"2026-11-21 BUS-to camp > Bus there",
		"2026-12-19 Shirt Size > T-shirt size",
		"2026-12-14 Song > Favorite song",
	}
	if !slices.Equal(lines, want) {
		t.Errorf("renamedQuestions =\n%q\nwant\n%q", lines, want)
	}
}

// Which jobs a rename can cut off: the ones that route the question by its wording, under the old
// name or the new one.
func TestReadersByName(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		what  string
		cmID  int
		names []string
		want  []string
	}{
		{"weekend and dietary", 1, []string{"Family Medical-Allergies", "Allergies"},
			[]string{"camper_dietary", "family_camp_derived"}},
		{"aid form", 1, []string{"FA-Total Rent", "Rent"}, []string{"financial_aid_applications"}},
		{"aid and Analytics", 1, []string{"CA-Donation amount", "Donation"},
			[]string{"analytics", "financial_aid_applications"}},
		{"Analytics only", 1, []string{"Total Adults-FC", "Adults"}, []string{"analytics"}},
		{"buses", 1, []string{"BUS-to camp", "Bus"}, []string{"camper_transportation"}},
		{"congregation, read twice", 1, []string{"HH-Name of Congregation", "Congregation"},
			[]string{"household_demographics", "normalize_geographic"}},
		{"household side", 1, []string{"Custody Issues", "Custody"}, []string{"household_demographics"}},
		{"Quest", 1, []string{"Q-Why come?", "Why"}, []string{"quest_registrations"}},
		{"staff application", 1, []string{"App-Qualifications", "Skills"}, []string{"staff_applications"}},
		{"staff vehicle", 1, []string{"SVI-which friend", "Friend"}, []string{"staff_vehicle_info"}},
		{"staff skills", 1, []string{"Skills-Archery", "Archery"}, []string{"staff_skills"}},
		{"the new name is the one a job knows", 1, []string{"Bus", "BUS-to camp"}, []string{"camper_transportation"}},
		{"a trailing space is no matter to a job that trims", 1, []string{"BUS-to camp ", "Bus"},
			[]string{"camper_transportation"}},
		{"nobody", 1, []string{"Shirt Size", "T-shirt size"}, []string{}},
		{"admitted by its prefix, stored nowhere", 1, []string{"BUS-Flight # to camp", "Flight"}, []string{}},
		{"admitted by its wording, stored nowhere", 1, []string{"Family Camp-Day Group Request", "Groups"}, []string{}},
		// Found by number, so a rename changes nothing.
		{"housing request", cmIDSharedRequest, []string{fieldSharedRequest, "Family Camp-Share with"}, []string{}},
		{"weekend goals, by number", 36526, []string{"Family Camp-Goals Attending", "Goals"}, []string{}},
		{"aid form, by number", 213010, []string{"FA-Total Rent", "Rent"}, []string{}},
		{"aid and Analytics, by number", 78044, []string{"CA-Donation amount", "Donation"}, []string{}},
		{"weekend and Analytics, by number", cmIDAdditionalAdults, []string{fieldAdditionalAdults, "Adults"}, []string{}},
		{"Analytics only, by number", 209430, []string{"Total Adults-FC", "Adults"}, []string{}},
		// Analytics knows only its own numbers, so another question with one of its names is counted.
		{"another numbered question took an Analytics name", 36528,
			[]string{"Family Camp-Anything else", "Total Adults-FC"}, []string{"analytics"}},
		// A job that fills a Google Sheets tab still finds it by name.
		{"found by number in Geo Data, by name in household_demographics", congregationQuestionCMID,
			[]string{congregationQuestion, "Congregation"}, []string{"household_demographics"}},
		{"found by number on the weekend, by name in camper_dietary", 36870,
			[]string{"Family Medical-Allergies", "Allergies"}, []string{"camper_dietary"}},
		{"no longer collected", raceFieldCMID, []string{"BUS-to camp", "Bus"}, []string{}},
	} {
		t.Run(tc.what, func(t *testing.T) {
			t.Parallel()
			if got := readersByName(tc.cmID, tc.names...); !slices.Equal(got, tc.want) {
				t.Errorf("readersByName(%d, %q) = %q, want %q", tc.cmID, tc.names, got, tc.want)
			}
		})
	}
}

// Analytics is Python, so its four questions are copied here, with their numbers in questionNames. This
// fails when either copy falls behind.
func TestAnalyticsQuestionsMatchThePythonOnes(t *testing.T) {
	t.Parallel()
	source, err := os.ReadFile("../../api/services/metrics_repository.py")
	if err != nil {
		t.Fatal(err)
	}
	var want []string
	for _, assigned := range regexp.MustCompile(
		`(?m)^(?:APPLICATION_FORM_FIELDS|TOTAL_ADULTS_FIELD|ADDITIONAL_ADULTS_FIELD)\b[^=]*= (.+)$`,
	).FindAllSubmatch(source, -1) {
		for _, name := range regexp.MustCompile(`"([^"]+)"`).FindAllSubmatch(assigned[1], -1) {
			want = append(want, string(name[1]))
		}
	}
	if len(want) != 4 {
		t.Fatalf("read %q from the Python file, want four names", want)
	}
	if got := analyticsQuestions; !slices.Equal(got, want) {
		t.Errorf("analyticsQuestions = %q, want %q", got, want)
	}

	_, numbers, found := bytes.Cut(source, []byte("\nQUESTION_NUMBERS: dict[str, int] = {\n"))
	if !found {
		t.Fatal("the Python file has no QUESTION_NUMBERS")
	}
	numbers, _, _ = bytes.Cut(numbers, []byte("\n}"))
	constants := map[string]string{}
	for _, assigned := range regexp.MustCompile(`(?m)^(\w+_FIELD) = "([^"]+)"$`).FindAllSubmatch(source, -1) {
		constants[string(assigned[1])] = string(assigned[2])
	}
	lines := regexp.MustCompile(`(?m)^ +(?:"([^"]+)"|(\w+)): (\d+),$`).FindAllSubmatch(numbers, -1)
	numbered := make([]string, 0, len(lines))
	for _, line := range lines {
		cmID, err := strconv.Atoi(string(line[3]))
		if err != nil {
			t.Fatal(err)
		}
		name := cmp.Or(string(line[1]), constants[string(line[2])])
		if got := questionNames[cmID]; got != name {
			t.Errorf("Python has %d as %q, questionNames as %q", cmID, name, got)
		}
		numbered = append(numbered, name)
	}
	slices.Sort(numbered)
	slices.Sort(want)
	if !slices.Equal(numbered, want) {
		t.Errorf("Python has numbers for %q, want %q", numbered, want)
	}
}

// The question list is for admins (custom_field_defs' own rule), and the status goes to everyone.
func TestSyncStatusCarriesTheRenamesForAnAdmin(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "")
	withNow(t, afterRollover)
	app := newRenameTestApp(t)
	o, _ := newRunControls(t, "sessions")
	status := func(admin bool) (any, bool) {
		resp := callHandler(t, app, "/", func(e *core.RequestEvent) error {
			users := core.NewAuthCollection("users")
			users.Fields.Add(&core.BoolField{Name: "is_admin"})
			e.Auth = core.NewRecord(users)
			e.Auth.Set("is_admin", admin)
			return handleSyncStatus(e, &Scheduler{app: app, orchestrator: o})
		})
		var body map[string]any
		if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		got, ok := body["_renamed_questions"]
		return got, ok
	}
	if got, ok := status(true); ok {
		t.Errorf("nothing renamed: _renamed_questions = %v, want it left out", got)
	}
	addRename(t, app, 5, "BUS-to camp", "Bus there", afterRollover.UTC().Format("2006-01-02 15:04:05.000Z"))
	if got, _ := status(true); got == nil {
		t.Error("an admin's status has no _renamed_questions")
	} else if rows, _ := got.([]any); len(rows) != 1 {
		t.Errorf("_renamed_questions = %v, want one", got)
	}
	if got, ok := status(false); ok {
		t.Errorf("staff who are not admins got %v", got)
	}
}
