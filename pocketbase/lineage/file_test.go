package lineage

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

const exampleFile = "../../config/session_lineages.example.json"

func mustParse(t *testing.T, doc string) *File {
	t.Helper()
	f, err := ParseFile([]byte(doc))
	if err != nil {
		t.Fatalf("ParseFile: %v", err)
	}
	return f
}

// The example is the format's documentation AND the fictional seed other tests build
// on, so it must parse and validate clean with nothing the parser does not know: a
// drift between the example and the format fails here, not at someone's boot.
func TestParseFileAcceptsTheExample(t *testing.T) {
	data, err := os.ReadFile(exampleFile)
	if err != nil {
		t.Fatalf("read example: %v", err)
	}
	f, err := ParseFile(data)
	if err != nil {
		t.Fatalf("ParseFile: %v", err)
	}
	if err := f.Validate(); err != nil {
		t.Fatalf("example must validate clean:\n%v", err)
	}
	if len(f.UnknownFields) != 0 {
		t.Errorf("example carries fields the parser does not know: %v", f.UnknownFields)
	}
	if f.FormatVersion != FormatVersion {
		t.Errorf("FormatVersion = %d, want %d", f.FormatVersion, FormatVersion)
	}
	// Every row kind is exercised, so a reader of the example sees each one.
	roles := map[string]int{}
	var withSeason, withTheme, idKey int
	for _, r := range f.Rows {
		roles[r.Role]++
		if r.LineageSeason != nil {
			withSeason++
		}
		if r.Theme != "" {
			withTheme++
		}
		if strings.HasPrefix(r.LineageKey, "ID:") {
			idKey++
		}
	}
	if roles[RoleMember] == 0 || roles[RolePart] < 2 || roles[RolePlaceholder] == 0 || roles[RoleDuplicate] == 0 {
		t.Errorf("example must show member, two parts, a placeholder and a duplicate; got %v", roles)
	}
	if withSeason == 0 || withTheme == 0 || idKey == 0 {
		t.Errorf("example must show a lineage_season, a theme and an ID: key; got season=%d theme=%d id=%d",
			withSeason, withTheme, idKey)
	}
}

func TestParseFileCollectsUnknownFieldNames(t *testing.T) {
	f := mustParse(t, `{
		"_notes": ["ignored"],
		"format_version": 1,
		"color": "secret-top-value",
		"themes": ["Theme Red"],
		"rows": [
			{"year": 2025, "session_cm_id": 9100001, "lineage_key": "MAIN:a", "shade": "secret-row-value"},
			{"year": 2025, "session_cm_id": 9100002, "lineage_key": "MAIN:b"},
			{"year": 2025, "session_cm_id": 9100003, "lineage_key": "MAIN:c", "hue": 1, "tint": 2}
		]
	}`)
	want := []string{"color", "rows[0].shade", "rows[2].hue", "rows[2].tint"}
	if !reflect.DeepEqual(f.UnknownFields, want) {
		t.Errorf("UnknownFields = %v, want %v", f.UnknownFields, want)
	}
	for _, name := range f.UnknownFields {
		if strings.Contains(name, "secret") {
			t.Errorf("an unknown field entry carries a value: %q", name)
		}
	}
	if err := f.Validate(); err != nil {
		t.Errorf("unknown fields are a warning, never a problem: %v", err)
	}
}

func TestParseFileDefaultsRoleToMember(t *testing.T) {
	f := mustParse(t, `{"format_version": 1, "rows": [
		{"year": 2025, "session_cm_id": 9100001, "lineage_key": "MAIN:a"},
		{"year": 2025, "session_cm_id": 9100002, "lineage_key": "MAIN:b", "role": "part"}
	]}`)
	if got := f.Rows[0].Role; got != RoleMember {
		t.Errorf("omitted role = %q, want %q", got, RoleMember)
	}
	if got := f.Rows[1].Role; got != RolePart {
		t.Errorf("explicit role = %q, want %q", got, RolePart)
	}
	if f.Rows[0].LineageSeason != nil {
		t.Errorf("omitted lineage_season must stay nil, got %v", *f.Rows[0].LineageSeason)
	}
}

func TestParseFileReadsEveryRowField(t *testing.T) {
	f := mustParse(t, `{"format_version": 1, "themes": ["Theme Red"], "rows": [
		{"year": 2025, "session_cm_id": 9100001, "lineage_key": "FAM:w1", "role": "member",
		 "lineage_season": 2024, "theme": "Theme Red", "note": "why", "reviewed_name": "Weekend 1"}
	]}`)
	season := 2024
	want := Row{Year: 2025, SessionCMID: 9100001, LineageKey: "FAM:w1", Role: RoleMember,
		LineageSeason: &season, Theme: "Theme Red", Note: "why", ReviewedName: "Weekend 1"}
	if !reflect.DeepEqual(f.Rows[0], want) {
		t.Errorf("row = %+v, want %+v", f.Rows[0], want)
	}
	if !reflect.DeepEqual(f.Themes, []string{"Theme Red"}) {
		t.Errorf("Themes = %v", f.Themes)
	}
}

func TestParseFileRejectsStructureProblems(t *testing.T) {
	for name, tc := range map[string]struct{ doc, want string }{
		"malformed json":            {`{"format_version": 1,`, "malformed JSON"},
		"empty input":               {``, "malformed JSON"},
		"top level not an object":   {`[1, 2]`, "top level: must be an object"},
		"null top level":            {`null`, "top level: must be an object"},
		"rows not an array":         {`{"format_version": 1, "rows": {}}`, "rows: must be an array"},
		"row not an object":         {`{"format_version": 1, "rows": [1]}`, "rows[0]: must be an object"},
		"themes not strings":        {`{"format_version": 1, "themes": [1]}`, "themes: must be an array of strings"},
		"format_version not an int": {`{"format_version": "1"}`, "format_version: must be an integer"},
		"year not an int": {
			`{"format_version": 1, "rows": [{"year": "x"}]}`,
			"rows[0].year: must be an integer",
		},
		"year fractional": {
			`{"format_version": 1, "rows": [{"year": 2025.5}]}`,
			"rows[0].year: must be an integer",
		},
		"cm id not an int": {
			`{"format_version": 1, "rows": [{"session_cm_id": true}]}`,
			"rows[0].session_cm_id: must be an integer",
		},
		"season not an int": {
			`{"format_version": 1, "rows": [{"lineage_season": "x"}]}`,
			"rows[0].lineage_season: must be an integer",
		},
		"key not a string": {
			`{"format_version": 1, "rows": [{"lineage_key": 5}]}`,
			"rows[0].lineage_key: must be a string",
		},
		"role not a string": {`{"format_version": 1, "rows": [{"role": 5}]}`, "rows[0].role: must be a string"},
		"theme not a string": {
			`{"format_version": 1, "rows": [{"theme": []}]}`,
			"rows[0].theme: must be a string",
		},
		"note not a string": {
			`{"format_version": 1, "rows": [{"note": {}}]}`,
			"rows[0].note: must be a string",
		},
		"reviewed_name not string": {
			`{"format_version": 1, "rows": [{"reviewed_name": 1}]}`,
			"rows[0].reviewed_name: must be a string",
		},
		"duplicate top-level key": {
			`{"format_version": 1, "rows": [], "rows": []}`,
			"rows: key appears more than once",
		},
		"duplicate row key": {
			`{"format_version": 1, "rows": [{"year": 2025, "year": 2026}]}`,
			"rows[0].year: key appears more than once",
		},
	} {
		t.Run(name, func(t *testing.T) {
			f, err := ParseFile([]byte(tc.doc))
			if err == nil {
				t.Fatalf("ParseFile accepted %q", tc.doc)
			}
			if f != nil {
				t.Error("a file that fails to parse must not be returned")
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error %q does not contain %q", err, tc.want)
			}
		})
	}
}

// encoding/json quotes the offending character in a syntax error ("invalid character 's'
// ..."), which is one character of the private file. The message must be offset-only.
func TestParseFileSyntaxErrorsReportOnlyAnOffset(t *testing.T) {
	offsetOnly := regexp.MustCompile(`^malformed JSON at byte offset \d+$`)
	for name, doc := range map[string]string{
		"bareword":      `{"format_version": 1, "rows": [secret-bareword]}`,
		"trailing text": `{"format_version": 1} secret-bareword`,
		"truncated":     `{"format_version": 1, "rows": [`,
		"empty":         ``,
		"bad escape":    `{"note": "\q"}`,
	} {
		_, err := ParseFile([]byte(doc))
		if err == nil {
			t.Fatalf("%s: ParseFile accepted a broken file", name)
		}
		if !offsetOnly.MatchString(err.Error()) {
			t.Errorf("%s: error %q must be exactly the offset form", name, err)
		}
	}
}

func TestParseFileReportsEveryStructureProblem(t *testing.T) {
	_, err := ParseFile([]byte(`{"format_version": 1, "rows": [{"year": "x"}, {"role": 7}]}`))
	if err == nil {
		t.Fatal("want an error")
	}
	for _, want := range []string{"rows[0].year", "rows[1].role"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q must name %s", err, want)
		}
	}
}

func TestParseFileToleratesAByteOrderMark(t *testing.T) {
	if _, err := ParseFile([]byte("\xef\xbb\xbf" + `{"format_version": 1}`)); err != nil {
		t.Errorf("a UTF-8 byte order mark is what some editors write: %v", err)
	}
}

func validFile() *File {
	season := 2024
	return &File{
		FormatVersion: FormatVersion,
		Themes:        []string{"Theme Red", "Theme Blue"},
		Rows: []Row{
			{Year: 2025, SessionCMID: 9100001, LineageKey: "MAIN:session-a", Role: RoleMember},
			{Year: 2025, SessionCMID: 9100002, LineageKey: "FAM:weekend-1", Role: RoleMember,
				LineageSeason: &season, Theme: "Theme Red"},
		},
	}
}

func intPtr(v int) *int { return &v }

func TestValidateAcceptsAValidFile(t *testing.T) {
	if err := validFile().Validate(); err != nil {
		t.Errorf("valid file rejected: %v", err)
	}
}

func TestValidate(t *testing.T) {
	long := func(n int) string { return strings.Repeat("x", n) }
	for name, tc := range map[string]struct {
		mutate func(f *File)
		want   string
	}{
		"format_version missing":  {func(f *File) { f.FormatVersion = 0 }, "format_version: "},
		"format_version negative": {func(f *File) { f.FormatVersion = -1 }, "format_version: "},
		"format_version newer": {
			func(f *File) { f.FormatVersion = FormatVersion + 1 },
			"format_version: newer than",
		},
		"rows empty": {func(f *File) { f.Rows = nil }, "rows: must not be empty"},
		"year too low": {
			func(f *File) { f.Rows[1].Year = 1999 },
			"rows[1].year: must be between 2000 and 2100",
		},
		"year too high": {
			func(f *File) { f.Rows[1].Year = 2101 },
			"rows[1].year: must be between 2000 and 2100",
		},
		"year zero": {
			func(f *File) { f.Rows[0].Year = 0 },
			"rows[0].year: must be between 2000 and 2100",
		},
		"session_cm_id zero": {
			func(f *File) { f.Rows[0].SessionCMID = 0 },
			"rows[0].session_cm_id: must be at least 1",
		},
		"session_cm_id negative": {
			func(f *File) { f.Rows[1].SessionCMID = -5 },
			"rows[1].session_cm_id: must be at least 1",
		},
		"key empty": {
			func(f *File) { f.Rows[0].LineageKey = "" },
			"rows[0].lineage_key: must match",
		},
		"key without prefix": {
			func(f *File) { f.Rows[0].LineageKey = "session-a" },
			"rows[0].lineage_key: must match",
		},
		"key lower-case prefix": {
			func(f *File) { f.Rows[0].LineageKey = "main:a" },
			"rows[0].lineage_key: must match",
		},
		"key with space": {
			func(f *File) { f.Rows[1].LineageKey = "MAIN:a b" },
			"rows[1].lineage_key: must match",
		},
		"key with trailing newline": {
			func(f *File) { f.Rows[1].LineageKey = "MAIN:a\n" },
			"rows[1].lineage_key: must match",
		},
		"key too long": {
			func(f *File) { f.Rows[0].LineageKey = "MAIN:" + long(60) },
			"rows[0].lineage_key: longer than 64",
		},
		"role unknown": {
			func(f *File) { f.Rows[1].Role = "leader" },
			"rows[1].role: must be one of member, part, placeholder, duplicate",
		},
		"role empty": {func(f *File) { f.Rows[0].Role = "" }, "rows[0].role: must be one of"},
		"duplicate year and cm id": {
			func(f *File) { f.Rows[1].Year, f.Rows[1].SessionCMID = 2025, 9100001 },
			"rows[1]: duplicates rows[0]",
		},
		"season equals year": {
			func(f *File) { f.Rows[0].LineageSeason = intPtr(2025) },
			"rows[0].lineage_season: must be year-1 or year+1",
		},
		"season two years off": {
			func(f *File) { f.Rows[0].LineageSeason = intPtr(2023) },
			"rows[0].lineage_season: must be year-1 or year+1",
		},
		"season zero": {
			func(f *File) { f.Rows[0].LineageSeason = intPtr(0) },
			"rows[0].lineage_season: must be year-1 or year+1",
		},
		"theme not in themes": {
			func(f *File) { f.Rows[1].Theme = "Theme Green" },
			"rows[1].theme: not in the file's themes",
		},
		"themes duplicate": {
			func(f *File) { f.Themes = []string{"Theme Red", "Theme Red"} },
			"themes[1]: duplicates themes[0]",
		},
		"themes empty entry": {
			func(f *File) { f.Themes = []string{"Theme Red", ""} },
			"themes[1]: must not be empty",
		},
		"themes entry too long": {func(f *File) { f.Themes = []string{long(61)} }, "themes[0]: longer than 60"},
		"note too long": {
			func(f *File) { f.Rows[0].Note = long(501) },
			"rows[0].note: longer than 500",
		},
		"reviewed_name too long": {
			func(f *File) { f.Rows[1].ReviewedName = long(201) },
			"rows[1].reviewed_name: longer than 200",
		},
		"theme with no themes declared": {func(f *File) { f.Themes = nil }, "rows[1].theme: not in the file's themes"},
	} {
		t.Run(name, func(t *testing.T) {
			f := validFile()
			tc.mutate(f)
			err := f.Validate()
			if err == nil {
				t.Fatal("Validate accepted a bad file")
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error %q does not contain %q", err, tc.want)
			}
		})
	}
}

func TestValidateBoundariesAreInclusive(t *testing.T) {
	f := validFile()
	f.Rows[0].Year = 2000
	f.Rows[1].Year = 2100
	f.Rows[1].LineageSeason = intPtr(2099)
	f.Rows[0].LineageKey = "ID:9100001"
	f.Rows[0].Note = strings.Repeat("x", 500)
	f.Rows[0].ReviewedName = strings.Repeat("x", 200)
	f.Themes = []string{strings.Repeat("x", 60)}
	f.Rows[1].Theme = strings.Repeat("x", 60)
	if err := f.Validate(); err != nil {
		t.Errorf("boundary values rejected: %v", err)
	}
}

func TestValidateSameCMIDInTwoSeasonsIsNotADuplicate(t *testing.T) {
	f := validFile()
	f.Rows[1].SessionCMID = f.Rows[0].SessionCMID // CampMinder reuses ids across years
	f.Rows[1].Year = 2024
	f.Rows[1].LineageSeason = nil
	f.Rows[1].Theme = ""
	if err := f.Validate(); err != nil {
		t.Errorf("(year, cm id) is the key, not cm id alone: %v", err)
	}
}

func TestValidateReportsEveryProblem(t *testing.T) {
	f := validFile()
	f.Rows[0].Year = 1900
	f.Rows[1].LineageKey = "bad"
	f.Rows[1].Role = "nope"
	err := f.Validate()
	if err == nil {
		t.Fatal("want an error")
	}
	for _, want := range []string{"rows[0].year", "rows[1].lineage_key", "rows[1].role"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q must name %s", err, want)
		}
	}
	var joined interface{ Unwrap() []error }
	if !errors.As(err, &joined) || len(joined.Unwrap()) != 3 {
		t.Errorf("want 3 joined problems, got %v", err)
	}
}

func TestValidateNamesBothRowsOfADuplicate(t *testing.T) {
	f := validFile()
	f.Rows = append(f.Rows, Row{Year: 2025, SessionCMID: 9100001, LineageKey: "MAIN:other", Role: RoleMember})
	err := f.Validate()
	if err == nil || !strings.Contains(err.Error(), "rows[2]: duplicates rows[0]") {
		t.Errorf("want the later row to name the earlier one, got %v", err)
	}
}

// CD prints PocketBase's log into a public Actions log when the image fails to boot,
// and the file is private. Nothing the file said may come back in an error.
func TestValidationErrorsNeverQuoteValues(t *testing.T) {
	secrets := []string{
		"zz-secret-key", "Secret Theme", "987654321", "2999", "4242", "zz-secret-role",
		"secret-note-text", "secret-reviewed-name", "Dup Theme", "secret-year-string",
		"99999999999999999999", "secret-bareword", "Secret Themes String", "secret-format",
	}
	long := strings.Repeat("y", 600)

	f := &File{
		FormatVersion: 987,
		Themes:        []string{"Dup Theme", "Dup Theme"},
		Rows: []Row{
			{Year: 2999, SessionCMID: -987654321, LineageKey: "zz-secret-key", Role: "zz-secret-role",
				LineageSeason: intPtr(4242), Theme: "Secret Theme",
				Note: "secret-note-text" + long, ReviewedName: "secret-reviewed-name" + long},
			{Year: 2025, SessionCMID: 987654321, LineageKey: "MAIN:ok", Role: RoleMember},
			{Year: 2025, SessionCMID: 987654321, LineageKey: "MAIN:ok2", Role: RoleMember},
		},
	}
	err := f.Validate()
	if err == nil {
		t.Fatal("want validation problems")
	}
	assertNoSecrets(t, "Validate", err.Error(), secrets)
	for _, want := range []string{"format_version", "themes[1]", "rows[0].year", "rows[0].session_cm_id",
		"rows[0].lineage_key", "rows[0].role", "rows[0].lineage_season", "rows[0].theme", "rows[0].note",
		"rows[0].reviewed_name", "rows[2]"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("Validate error must name %s: %v", want, err)
		}
	}

	for name, doc := range map[string]string{
		"type errors": `{"format_version": "secret-format", "themes": "Secret Themes String", "rows": [
			{"year": "secret-year-string", "session_cm_id": 99999999999999999999, "role": 12345,
			 "lineage_key": 987654321, "note": 4242}]}`,
		"syntax error":  `{"format_version": 1, "rows": [secret-bareword]}`,
		"trailing text": `{"format_version": 1} secret-bareword`,
		"truncated":     `{"format_version": 1, "note": "secret-note-text`,
	} {
		_, perr := ParseFile([]byte(doc))
		if perr == nil {
			t.Fatalf("%s: ParseFile accepted a broken file", name)
		}
		assertNoSecrets(t, "ParseFile "+name, perr.Error(), secrets)
	}
}

func assertNoSecrets(t *testing.T, where, text string, secrets []string) {
	t.Helper()
	for _, s := range secrets {
		if strings.Contains(text, s) {
			t.Errorf("%s error text carries a value from the file (%q):\n%s", where, s, text)
		}
	}
}

func TestFindFileOrder(t *testing.T) {
	if _, err := os.Stat("/app/config/" + fileName); err == nil {
		t.Skip("a real /app/config file exists on this machine, so the relative candidates cannot win")
	}
	root := t.TempDir()
	sub := filepath.Join(root, "sub")
	for _, dir := range []string{filepath.Join(sub, "config"), filepath.Join(root, "config")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Chdir(sub)

	if path, found := FindFile(); found {
		t.Fatalf("nothing exists yet, got %q", path)
	}

	parent := filepath.Join(root, "config", fileName)
	if err := os.WriteFile(parent, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if path, found := FindFile(); !found || path != "../config/"+fileName {
		t.Errorf("only ../config has it: got %q, %v", path, found)
	}

	cwd := filepath.Join(sub, "config", fileName)
	if err := os.WriteFile(cwd, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if path, found := FindFile(); !found || path != "./config/"+fileName {
		t.Errorf("./config comes before ../config: got %q, %v", path, found)
	}
}

func TestFindFileCandidates(t *testing.T) {
	want := []string{
		"/app/config/session_lineages.json",
		"./config/session_lineages.json",
		"../config/session_lineages.json",
	}
	if !reflect.DeepEqual(candidatePaths, want) {
		t.Errorf("candidatePaths = %v, want %v", candidatePaths, want)
	}
}

func TestFirstExistingFilePrefersEarlierCandidates(t *testing.T) {
	dir := t.TempDir()
	first := filepath.Join(dir, "first.json")
	second := filepath.Join(dir, "second.json")
	if err := os.WriteFile(second, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if path, found := firstExistingFile([]string{first, second}); !found || path != second {
		t.Errorf("got %q, %v; want %q", path, found, second)
	}
	if err := os.WriteFile(first, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if path, found := firstExistingFile([]string{first, second}); !found || path != first {
		t.Errorf("got %q, %v; want %q", path, found, first)
	}
	// A directory of that name is not the file.
	if err := os.Mkdir(filepath.Join(dir, "dir.json"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, found := firstExistingFile([]string{filepath.Join(dir, "dir.json")}); found {
		t.Error("a directory must not count as the file")
	}
}
