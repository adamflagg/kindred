// Package lineage reads the private file that names which sessions are "the same
// session" across seasons, seeds an empty session_lineages collection from it, and saves
// staff's edits to that collection, which is the master copy.
//
// The file (config/session_lineages.json) is real camp data and never enters the
// repository; config/session_lineages.example.json documents its format with
// fictional rows. This file holds the format: ParseFile reads it, Validate checks it.
//
// Every error this package returns names a row index, a field and a rule, and never
// a value from the file. The boot seeder's failures reach CD's public Actions log, and
// the file is private, so a validation message that quoted a session id or a program
// name would publish it.
package lineage

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// FormatVersion is the file format this build reads. A file declaring a newer one is
// refused, not guessed at, so an old image never half-understands a new file.
const FormatVersion = 1

// The roles a row can give its session. Member is the default.
const (
	RoleMember      = "member"      // the session is the lineage that season
	RolePart        = "part"        // one of several sessions that together are the lineage that season
	RolePlaceholder = "placeholder" // an empty shell: never pairs, never a pairing target
	RoleDuplicate   = "duplicate"   // a second record for a session already present; same treatment
)

var roles = []string{RoleMember, RolePart, RolePlaceholder, RoleDuplicate}

// Limits that mirror the session_lineages collection (migration 1500000273), so a file
// that passes Validate cannot be refused by PocketBase halfway through a reconcile.
const (
	minYear            = 2000
	maxYear            = 2100
	maxKeyLen          = 64
	maxNoteLen         = 500
	maxReviewedNameLen = 200
)

// idSlugPattern holds an ID: key to digits, because it names a CampMinder id.
var idSlugPattern = regexp.MustCompile(`^ID:\d+$`)

// keyPattern is the collection's lineage_key pattern: PREFIX:slug, where the slug may
// also be digits (`ID:<cm_id>` is the implicit id lineage).
var keyPattern = regexp.MustCompile(`^[A-Z][A-Z0-9]*:[A-Za-z0-9-]+$`)

const fileName = "session_lineages.json"

// The type words of a "must be ..." message.
const (
	anInteger = "an integer"
	aString   = "a string"
)

// Row is one session's place in the lineage table.
type Row struct {
	Year        int
	SessionCMID int
	LineageKey  string
	Role        string
	// LineageSeason is the season this session occupies in its lineage's chain when that
	// is not Year (year-1 or year+1). Nil means "Year".
	LineageSeason *int
	Note          string
	ReviewedName  string
}

// File is a parsed lineage file.
type File struct {
	FormatVersion int
	Rows          []Row
	// UnknownFields names every key the parser does not know, as `color` or
	// `rows[3].color`: names only, never values. They are a warning for the caller to
	// log, not an error, so a newer file does not stop an older build's dev server.
	UnknownFields []string
}

// ParseFile reads a lineage file. It returns an error for malformed JSON and for a
// field of the wrong type (every such problem is reported, not just the first); it does
// not check the rules, which are Validate's. A nil File accompanies every error.
// An omitted role becomes RoleMember.
func ParseFile(data []byte) (*File, error) {
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))

	// Syntax first, so a malformed file reports a byte offset and nothing of its text:
	// encoding/json's own message quotes the offending character.
	var probe json.RawMessage
	if err := json.Unmarshal(data, &probe); err != nil {
		var syntax *json.SyntaxError
		if errors.As(err, &syntax) {
			return nil, fmt.Errorf("malformed JSON at byte offset %d", syntax.Offset)
		}
		return nil, errors.New("malformed JSON")
	}

	top, ok := decodeObject(probe)
	if !ok {
		return nil, errors.New("top level: must be an object")
	}
	t := splitTopLevel(top)
	f := &File{UnknownFields: t.unknown}
	problems := t.problems

	if t.version != nil && !decodeInto(t.version, &f.FormatVersion) {
		problems = append(problems, fmt.Errorf("format_version: must be %s", anInteger))
	}
	if t.rows != nil {
		rows, rowProblems, unknown := parseRows(t.rows)
		f.Rows = rows
		f.UnknownFields = append(f.UnknownFields, unknown...)
		problems = append(problems, rowProblems...)
	}

	if len(problems) > 0 {
		return nil, errors.Join(problems...)
	}
	return f, nil
}

// topLevel is the document's members sorted into the keys the format knows.
type topLevel struct {
	version, rows json.RawMessage
	unknown       []string
	problems      []error
}

func splitTopLevel(members []member) topLevel {
	var t topLevel
	seen := map[string]bool{}
	for _, m := range members {
		if m.key == "_notes" {
			// Prose that travels with the data; the loader has no use for it, so a
			// repeated one is not worth refusing the file over.
			continue
		}
		if seen[m.key] {
			if isTopLevelKey(m.key) {
				t.problems = append(t.problems, fmt.Errorf("%s: key appears more than once", m.key))
			}
			continue
		}
		seen[m.key] = true
		switch m.key {
		case "format_version":
			t.version = m.raw
		case "rows":
			t.rows = m.raw
		default:
			t.unknown = append(t.unknown, m.key)
		}
	}
	return t
}

func isTopLevelKey(key string) bool {
	return key == "format_version" || key == "rows"
}

func parseRows(raw json.RawMessage) (rows []Row, problems []error, unknown []string) {
	var items []json.RawMessage
	if !decodeInto(raw, &items) {
		return nil, []error{errors.New("rows: must be an array")}, nil
	}
	for i, item := range items {
		members, ok := decodeObject(item)
		if !ok {
			problems = append(problems, fmt.Errorf("rows[%d]: must be an object", i))
			continue
		}
		row := Row{Role: RoleMember}
		seen := map[string]bool{}
		for _, m := range members {
			target, kind := rowField(&row, m.key)
			switch {
			case target == nil:
				if !seen[m.key] {
					unknown = append(unknown, fmt.Sprintf("rows[%d].%s", i, m.key))
				}
			case seen[m.key]:
				problems = append(problems, fmt.Errorf("rows[%d].%s: key appears more than once", i, m.key))
			case !decodeInto(m.raw, target):
				problems = append(problems, fmt.Errorf("rows[%d].%s: must be %s", i, m.key, kind))
			}
			seen[m.key] = true
		}
		rows = append(rows, row)
	}
	return rows, problems, unknown
}

// rowField returns where a row key's value is decoded to, and the type word for the
// "must be ..." message. A nil target means the key is not one the format knows.
func rowField(row *Row, key string) (target any, kind string) {
	switch key {
	case "year":
		return &row.Year, anInteger
	case "session_cm_id":
		return &row.SessionCMID, anInteger
	case "lineage_season":
		return &row.LineageSeason, anInteger
	case "lineage_key":
		return &row.LineageKey, aString
	case "role":
		return &row.Role, aString
	case "note":
		return &row.Note, aString
	case "reviewed_name":
		return &row.ReviewedName, aString
	}
	return nil, ""
}

type member struct {
	key string
	raw json.RawMessage
}

// decodeObject lists an object's members in file order, repeats included (a map would
// quietly keep the last of two `rows` keys and drop the first one's data). raw must
// already be valid JSON, so only its shape can fail.
func decodeObject(raw json.RawMessage) ([]member, bool) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return nil, false
	}
	var members []member
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, false
		}
		key, isString := keyTok.(string)
		if !isString {
			return nil, false
		}
		var value json.RawMessage
		if err := dec.Decode(&value); err != nil {
			return nil, false
		}
		members = append(members, member{key: key, raw: value})
	}
	return members, true
}

// decodeInto reports only whether raw fits dst. It deliberately drops encoding/json's
// error, whose text can quote the value (an overflowing number is printed whole).
func decodeInto(raw json.RawMessage, dst any) bool {
	return json.Unmarshal(raw, dst) == nil
}

// Validate checks every rule and returns ALL problems joined, so a maintainer fixes the
// file in one pass. Each names a row index and a field, never a value.
func (f *File) Validate() error {
	if f == nil {
		return errors.New("no file")
	}
	problems := validateVersion(f.FormatVersion)
	if len(f.Rows) == 0 {
		// An empty file must refuse, never mean "reconcile to zero rows".
		problems = append(problems, errors.New("rows: must not be empty"))
	}
	problems = append(problems, validateRows(f.Rows)...)
	return errors.Join(problems...)
}

func validateVersion(version int) []error {
	switch {
	case version < 1:
		return []error{fmt.Errorf("format_version: must be set to a positive integer (this build reads %d)",
			FormatVersion)}
	case version > FormatVersion:
		return []error{fmt.Errorf("format_version: newer than this build reads (%d)", FormatVersion)}
	}
	return nil
}

func validateRows(rows []Row) []error {
	type rowKey struct{ year, cmID int }
	var problems []error
	firstRow := map[rowKey]int{}
	for i := range rows {
		r := &rows[i]
		problems = append(problems, validateRow(i, r)...)
		// (year, cm id) is the key. A row with either half broken is already reported,
		// and counting it as a duplicate would only add noise.
		if validYear(r.Year) && r.SessionCMID >= 1 {
			k := rowKey{r.Year, r.SessionCMID}
			if first, dup := firstRow[k]; dup {
				problems = append(problems,
					fmt.Errorf("rows[%d]: duplicates rows[%d] (same year and session_cm_id)", i, first))
			} else {
				firstRow[k] = i
			}
		}
	}
	return problems
}

func validYear(year int) bool { return year >= minYear && year <= maxYear }

// validateRow checks the rules that need only the row itself.
func validateRow(i int, r *Row) []error {
	var problems []error
	add := func(format string, args ...any) { problems = append(problems, fmt.Errorf(format, args...)) }

	if !validYear(r.Year) {
		add("rows[%d].year: must be between %d and %d", i, minYear, maxYear)
	}
	if r.SessionCMID < 1 {
		add("rows[%d].session_cm_id: must be at least 1", i)
	}
	switch {
	case utf8.RuneCountInString(r.LineageKey) > maxKeyLen:
		add("rows[%d].lineage_key: longer than %d characters", i, maxKeyLen)
	case !keyPattern.MatchString(r.LineageKey):
		add("rows[%d].lineage_key: must match PREFIX:slug (%s)", i, keyPattern)
	case strings.HasPrefix(r.LineageKey, "ID:") && !idSlugPattern.MatchString(r.LineageKey):
		add("rows[%d].lineage_key: an ID: key must be ID:<digits>", i)
	}
	if !slices.Contains(roles, r.Role) {
		add("rows[%d].role: must be one of %s", i, strings.Join(roles, ", "))
	}
	if r.LineageSeason != nil && *r.LineageSeason != r.Year-1 && *r.LineageSeason != r.Year+1 {
		add("rows[%d].lineage_season: must be year-1 or year+1", i)
	}
	if utf8.RuneCountInString(r.Note) > maxNoteLen {
		add("rows[%d].note: longer than %d characters", i, maxNoteLen)
	}
	if utf8.RuneCountInString(r.ReviewedName) > maxReviewedNameLen {
		add("rows[%d].reviewed_name: longer than %d characters", i, maxReviewedNameLen)
	}
	return problems
}

// candidatePaths are where the private file may live, in order: a mount into a container (no
// image carries the file), then the working directory (dev, run from the repo root), then the
// repo's config directory seen from pocketbase/.
var candidatePaths = []string{
	"/app/config/" + fileName,
	"./config/" + fileName,
	"../config/" + fileName,
}

// FindFile returns the first candidate path that is a regular file. found is false when
// none is: a clone without the private config, or CI, which the loader treats as "no
// file", not as an error.
func FindFile() (path string, found bool) {
	return firstExistingFile(candidatePaths)
}

func firstExistingFile(candidates []string) (string, bool) {
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
			return candidate, true
		}
	}
	return "", false
}
