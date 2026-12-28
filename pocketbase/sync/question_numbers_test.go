package sync

import (
	"bufio"
	"context"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// A wrong number in questionNames fills a column with another question's answers, and nothing
// complains (kindred#3710). These hold every number to the definition CampMinder stores under it.

// storedQuestions reads testdata/question_numbers.txt: every stored CampMinder definition (Dec 2026) that
// has a number in questionNames or a name in it, as CampMinder spells it. It is copied from the
// definitions and never from the list, so a typing slip in either one shows.
func storedQuestions(t *testing.T) map[int]string {
	t.Helper()
	file, err := os.Open("testdata/question_numbers.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = file.Close() }()
	stored := map[int]string{}
	for lines := bufio.NewScanner(file); lines.Scan(); {
		number, quoted, _ := strings.Cut(lines.Text(), " ")
		cmID, idErr := strconv.Atoi(number)
		name, nameErr := strconv.Unquote(quoted)
		if idErr != nil || nameErr != nil {
			t.Fatalf("bad line %q", lines.Text())
		}
		if _, twice := stored[cmID]; twice {
			t.Errorf("%d is stored twice", cmID)
		}
		stored[cmID] = name
	}
	return stored
}

func TestEachQuestionNumberBelongsToItsNameAndToNoOther(t *testing.T) {
	t.Parallel()
	stored := storedQuestions(t)
	if len(stored) == 0 {
		t.Fatal("no stored questions to check against")
	}
	numberOf := map[string]int{}
	for cmID, raw := range stored {
		name := normalizeFieldName(raw)
		if other, twice := numberOf[name]; twice {
			t.Errorf("CampMinder has %q twice: %d and %d", name, other, cmID)
		}
		numberOf[name] = cmID
		if got := questionNames[cmID]; got != name {
			t.Errorf("questionNames[%d] = %q, but CampMinder's question %d is %q", cmID, got, cmID, name)
		}
	}
	for cmID, name := range questionNames {
		if _, ok := stored[cmID]; !ok {
			t.Errorf("questionNames has %d (%q), which is not a stored question", cmID, name)
		}
	}
}

// aidFormQuestions reads the case labels of mapFieldToApplication, which route the aid form.
func aidFormQuestions(t *testing.T) []string {
	t.Helper()
	parsed, err := parser.ParseFile(token.NewFileSet(), "financial_aid_applications.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	constants := map[string]string{}
	var labels []ast.Expr
	ast.Inspect(parsed, func(n ast.Node) bool {
		switch node := n.(type) {
		case *ast.ValueSpec:
			for i, name := range node.Names {
				if i < len(node.Values) {
					if lit, ok := node.Values[i].(*ast.BasicLit); ok && lit.Kind == token.STRING {
						constants[name.Name], _ = strconv.Unquote(lit.Value)
					}
				}
			}
		case *ast.FuncDecl:
			if node.Name.Name != "mapFieldToApplication" {
				return true
			}
			ast.Inspect(node, func(n ast.Node) bool {
				if clause, ok := n.(*ast.CaseClause); ok {
					labels = append(labels, clause.List...)
				}
				return true
			})
		}
		return true
	})
	names := make([]string, 0, len(labels))
	for _, label := range labels {
		switch node := label.(type) {
		case *ast.BasicLit:
			name, _ := strconv.Unquote(node.Value)
			names = append(names, name)
		case *ast.Ident:
			names = append(names, constants[node.Name])
		}
	}
	return names
}

// Every question a page shows has a number, so a new one can't be added by its name alone.
func TestEveryQuestionAPageShowsHasANumber(t *testing.T) {
	t.Parallel()
	aid := aidFormQuestions(t)
	if len(aid) < 60 {
		t.Fatalf("read only %d aid form questions from the source", len(aid))
	}
	shown := slices.Concat(slices.Collect(maps.Keys(routedFamilyCampFields)), aid, analyticsQuestions,
		[]string{congregationQuestion})
	numbered := slices.Collect(maps.Values(questionNames))
	for _, name := range shown {
		if !slices.Contains(numbered, name) {
			t.Errorf("%q is stored or counted, but questionNames has no number for it", name)
		}
	}
	for _, name := range numbered {
		if !slices.Contains(shown, name) {
			t.Errorf("questionNames has %q, which nothing reads", name)
		}
	}
}

// fieldNamesByNumber is what each of the two form jobs calls every question in defs.
func fieldNamesByNumber(t *testing.T, defs map[int]string) (weekend, aid map[int]string) {
	t.Helper()
	app := newFieldDefsTestApp(t, defs)
	weekendDefs, err := NewFamilyCampDerivedSync(app).loadFieldDefinitions(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	aidDefs, err := NewFinancialAidApplicationsSync(app).loadFieldDefinitions(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	records, err := app.FindAllRecords("custom_field_defs")
	if err != nil {
		t.Fatal(err)
	}
	weekend, aid = map[int]string{}, map[int]string{}
	for _, record := range records {
		if name, ok := weekendDefs[record.Id]; ok {
			weekend[record.GetInt("cm_id")] = name
		}
		if def, ok := aidDefs[record.Id]; ok {
			aid[record.GetInt("cm_id")] = def.name
		}
	}
	return weekend, aid
}

func TestTheFormJobsKnowEveryQuestionWhateverCampMinderCallsIt(t *testing.T) {
	t.Parallel()
	stored := storedQuestions(t)
	numbers := slices.Sorted(maps.Keys(stored))
	stored[36527] = "Family Camp-Goals Other"      // admitted by the weekend job, stored nowhere
	stored[223992] = "FA-Deposit"                  // admitted by the aid job, stored nowhere
	stored[900001] = "Family Camp-Zip Line Waiver" // a question Kindred has never seen
	wantWeekend, wantAid := fieldNamesByNumber(t, stored)
	if len(wantWeekend) < len(routedFamilyCampFields) || len(wantAid) < len(aidFormQuestions(t)) {
		t.Fatalf("today's names admit %d and %d questions, too few to compare", len(wantWeekend), len(wantAid))
	}

	for _, tc := range []struct {
		what   string
		rename func(i int) string
	}{
		{"every question reworded", func(i int) string { return fmt.Sprintf("Question %d", i) }},
		// The worst rename: each question takes the name another one had.
		{"every question named as the next one was",
			func(i int) string { return stored[numbers[(i+1)%len(numbers)]] }},
	} {
		t.Run(tc.what, func(t *testing.T) {
			t.Parallel()
			renamed := maps.Clone(stored)
			for i, cmID := range numbers {
				renamed[cmID] = tc.rename(i)
			}
			weekend, aid := fieldNamesByNumber(t, renamed)
			if !maps.Equal(weekend, wantWeekend) {
				t.Errorf("weekend job:\n got %v\nwant %v", weekend, wantWeekend)
			}
			if !maps.Equal(aid, wantAid) {
				t.Errorf("aid job:\n got %v\nwant %v", aid, wantAid)
			}
		})
	}
}

// A question deleted in CampMinder and made again has a new number and the old name.
func TestAQuestionMadeAgainIsFoundByItsName(t *testing.T) {
	t.Parallel()
	weekend, aid := fieldNamesByNumber(t, map[int]string{
		900003: "Family Camp-Goals Attending ", 900004: "FA-Total Rent"})
	if want := map[int]string{900003: "Family Camp-Goals Attending"}; !maps.Equal(weekend, want) {
		t.Errorf("weekend job = %v, want %v", weekend, want)
	}
	if want := map[int]string{900004: "FA-Total Rent"}; !maps.Equal(aid, want) {
		t.Errorf("aid job = %v, want %v", aid, want)
	}
}

func TestARenamedWeekendQuestionStillFillsItsColumn(t *testing.T) {
	t.Parallel()
	const year = 2026
	app := newFamilyCampReplayTestApp(t)
	goals := seedRow(t, app, "custom_field_defs", map[string]any{"cm_id": 36526, "name": "What are you hoping for?"})
	person := seedRow(t, app, "persons", map[string]any{"year": year, "household": "hh_001"})
	seedRow(t, app, "person_custom_values", map[string]any{
		"year": year, "person": person.Id, "field_definition": goals.Id, "value": "time outdoors",
	})
	s := NewFamilyCampDerivedSync(app)
	s.Season, s.Year = 2027, year // 2026 is an open season whatever the date
	if err := s.Sync(context.Background()); err != nil {
		t.Fatalf("Sync: %v", err)
	}
	rows, err := app.FindAllRecords("family_camp_registrations")
	if err != nil || len(rows) != 1 {
		t.Fatalf("registrations = %d (%v), want 1", len(rows), err)
	}
	if got := rows[0].GetString("goals"); !strings.Contains(got, "time outdoors") {
		t.Errorf("goals = %q, want the answer to the renamed question", got)
	}
}

func TestARenamedAidQuestionStillFillsItsColumn(t *testing.T) {
	t.Parallel()
	app := newFAApplicationsTestApp(t)
	rent := faAddDef(t, app, 213010, "What do you pay for your home?", true)
	person := faAddPerson(t, app, 1001)
	faAddValue(t, app, person, rent, "1200", faSeasonalAt)
	faRun(t, app)
	if got := faRow(t, app, person).GetFloat("total_rent"); got != 1200 {
		t.Errorf("total_rent = %v, want the answer to the renamed question", got)
	}
}

// Geo Data reads every question questionName calls the congregation one, as the form jobs do.
func TestTheCongregationQuestionIsFoundByNumberFirst(t *testing.T) {
	t.Parallel()
	const number = 34485
	for _, tc := range []struct {
		what string
		defs map[int]string
		want []int
	}{
		{"today's name", map[int]string{7: "Shirt Size", number: congregationQuestion}, []int{number}},
		{"renamed", map[int]string{number: "Your synagogue"}, []int{number}},
		{"renamed and kept, and made again", // the numbered one comes last, so its answer wins
			map[int]string{7: congregationQuestion, number: "Your synagogue"}, []int{7, number}},
		{"deleted and made again", map[int]string{7: "Shirt Size", 8: congregationQuestion}, []int{8}},
		{"made again with a space after it", map[int]string{8: congregationQuestion + " "}, []int{8}},
		{"a question with its own number took the name", map[int]string{36526: congregationQuestion}, []int{}},
		{"gone", map[int]string{7: "Shirt Size"}, []int{}},
	} {
		t.Run(tc.what, func(t *testing.T) {
			t.Parallel()
			app := newFieldDefsTestApp(t, tc.defs)
			ids, err := (&NormalizeGeographicSync{App: app}).congregationFieldIDs()
			if (err != nil) != (len(tc.want) == 0) {
				t.Fatalf("found %q, error %v; want %v", ids, err, tc.want)
			}
			got := []int{}
			for _, id := range ids {
				found, err := app.FindRecordById("custom_field_defs", id)
				if err != nil {
					t.Fatal(err)
				}
				got = append(got, found.GetInt("cm_id"))
			}
			if !slices.Equal(got, tc.want) {
				t.Errorf("found questions %v, want %v", got, tc.want)
			}
		})
	}
}

// Staff retire a question by rewording it, and ask it again in a new one under the old name.
func TestTheCongregationQuestionAskedAgainKeepsBothQuestionsAnswers(t *testing.T) {
	t.Parallel()
	s := newGeoSeason(t, nil)
	retired := s.save("custom_field_defs", map[string]any{"cm_id": 34485, "name": "OLD congregation"})
	asked := s.save("custom_field_defs", map[string]any{"cm_id": 900001, "name": congregationQuestion})
	answer := func(question, person *core.Record, value string) {
		s.save("person_custom_values", map[string]any{
			"person": person.Id, "field_definition": question.Id, "value": value, "year": overrideYear,
		})
	}
	early, late, both := s.camper(map[string]any{}), s.camper(map[string]any{}), s.camper(map[string]any{})
	answer(retired, early, "Beth One")
	answer(asked, late, "Beth Two")
	answer(asked, both, "Beth Two")
	answer(retired, both, "Beth One")

	s.mustSync()

	s.expect("answered the retired question", early, "normalized_congregation", "Beth One")
	s.expect("answered the new one", late, "normalized_congregation", "Beth Two")
	s.expect("answered both", both, "normalized_congregation", "Beth One")
}
