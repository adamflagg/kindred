package sync

import (
	"testing"
	"time"
)

// TestParseCampMinderTimestamp pins the exact shape custom-value last_updated
// arrives in. It is a TEXT column carrying CampMinder's raw .NET DateTimeOffset
// -- seven fractional digits and a +00:00 offset.
//
// ParseDate (date_utils.go) also parses this format; what it cannot do is hand
// back a time.Time. It returns a whole-second string, and AttributeSession
// compares against session start dates, so the typed parse is the point.
func TestParseCampMinderTimestamp(t *testing.T) {
	t.Parallel()
	got, ok := ParseCampMinderTimestamp("2025-04-21T17:51:11.5964281+00:00")
	if !ok {
		t.Fatal("failed to parse the CampMinder last_updated format")
	}
	if got.UTC().Format("2006-01-02 15:04") != "2025-04-21 17:51" {
		t.Errorf("parsed to %s", got.UTC())
	}

	if _, ok := ParseCampMinderTimestamp(""); ok {
		t.Error("empty string reported as parsed")
	}
	if _, ok := ParseCampMinderTimestamp("not a date"); ok {
		t.Error("garbage reported as parsed")
	}
}

// TestLoadSessionWindowsReadsDateFields: camp_sessions.start_date is a
// PocketBase DATE field, stored as "2025-05-23 07:00:00.000Z". That layout
// matches none of date_utils.go's DateFormats -- verified by running all eight
// against it -- so it must be read via GetDateTime, not ParseDate.
func TestLoadSessionWindowsReadsDateFields(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	addSession(t, app, 940000009, "Family Camp 1", "family",
		"2025-05-23 07:00:00.000Z", "2025-05-26 07:00:00.000Z", 2025)
	addSession(t, app, 940000015, "Women's Weekend", "adult",
		"2025-10-16 07:00:00.000Z", "2025-10-19 07:00:00.000Z", 2025)
	addSession(t, app, 940000002, "Session 2", "summer",
		"2025-06-25 07:00:00.000Z", "2025-07-10 07:00:00.000Z", 2025)

	got, err := LoadSessionWindows(app, 2025, []string{"family"})
	if err != nil {
		t.Fatalf("LoadSessionWindows: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("expected 1 family session, got %d", len(got))
	}
	for _, w := range got {
		if w.CMID != 940000009 {
			t.Errorf("CMID = %d, want 940000009", w.CMID)
		}
		if w.Start.UTC().Format("2006-01-02") != "2025-05-23" {
			t.Errorf("Start = %s; the date field did not parse", w.Start.UTC())
		}
		if w.End.UTC().Format("2006-01-02") != "2025-05-26" {
			t.Errorf("End = %s", w.End.UTC())
		}
	}
}

// TestBuildHouseholdSessionIndexUsesActiveEnrollmentOnly: status_id = 2 is
// "active enrolled". Any other status is not attending, and counting them would
// manufacture ambiguity where there is none.
func TestBuildHouseholdSessionIndexUsesActiveEnrollmentOnly(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fc1 := addSession(t, app, 940000009, "Family Camp 1", "family",
		"2025-05-23 07:00:00.000Z", "2025-05-26 07:00:00.000Z", 2025)
	fc6 := addSession(t, app, 940000012, "Family Camp 6", "family",
		"2025-09-18 07:00:00.000Z", "2025-09-21 07:00:00.000Z", 2025)

	hh := addHousehold(t, app, 9001, 2025)
	emma := addPerson(t, app, 5001, 9001, 2025, hh)
	addAttendee(t, app, emma, fc1, 5001, 2, 2025) // active
	addAttendee(t, app, emma, fc6, 5001, 5, 2025) // cancelled

	idx, err := buildHouseholdSessionIndex(app, 2025, []string{"family"})
	if err != nil {
		t.Fatalf("buildHouseholdSessionIndex: %v", err)
	}
	if len(idx[9001]) != 1 {
		t.Fatalf("household 9001 has %d sessions, want 1 (the cancelled one must not count)", len(idx[9001]))
	}
	if idx[9001][0].CMID != 940000009 {
		t.Errorf("got session %d, want 940000009", idx[9001][0].CMID)
	}
}

// TestBuildHouseholdSessionIndexDedupesSiblings: two enrolled children in one
// household attending the same weekend is ONE household-weekend, not two.
func TestBuildHouseholdSessionIndexDedupesSiblings(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fc1 := addSession(t, app, 940000009, "Family Camp 1", "family",
		"2025-05-23 07:00:00.000Z", "2025-05-26 07:00:00.000Z", 2025)

	hh := addHousehold(t, app, 9001, 2025)
	emma := addPerson(t, app, 5001, 9001, 2025, hh)
	liam := addPerson(t, app, 5002, 9001, 2025, hh)
	addAttendee(t, app, emma, fc1, 5001, 2, 2025)
	addAttendee(t, app, liam, fc1, 5002, 2, 2025)

	idx, err := buildHouseholdSessionIndex(app, 2025, []string{"family"})
	if err != nil {
		t.Fatalf("buildHouseholdSessionIndex: %v", err)
	}
	if len(idx[9001]) != 1 {
		t.Errorf("two siblings at one weekend produced %d session entries, want 1", len(idx[9001]))
	}
}

// The filter exists so a one-party replay can reuse the sync's builder instead
// of copying its query. What makes that reuse worth anything is that the two
// agree, so this asserts the filtered result is exactly the slice the full
// index holds for that party -- not merely non-empty.
func TestBuildSessionIndexFilteredToOnePartyMatchesTheFullIndex(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fc1 := addSession(t, app, cmIDFamilyCamp1, "Family Camp 1", "family",
		"2025-05-23 07:00:00.000Z", "2025-05-26 07:00:00.000Z", 2025)
	fc6 := addSession(t, app, cmIDFamilyCamp6, "Family Camp 6", "family",
		"2025-09-18 07:00:00.000Z", "2025-09-21 07:00:00.000Z", 2025)

	hh1 := addHousehold(t, app, 9001, 2025)
	emma := addPerson(t, app, 5001, 9001, 2025, hh1)
	addAttendee(t, app, emma, fc1, 5001, 2, 2025)
	addAttendee(t, app, emma, fc6, 5001, 2, 2025)

	hh2 := addHousehold(t, app, 9002, 2025)
	liam := addPerson(t, app, 5002, 9002, 2025, hh2)
	addAttendee(t, app, liam, fc1, 5002, 2, 2025)

	fullIdx, err := buildSessionIndexes(app, 2025, []string{"family"}, true, allParties)
	if err != nil {
		t.Fatalf("full index: %v", err)
	}
	scopedIdx, err := buildSessionIndexes(app, 2025, []string{"family"}, true, 9001)
	if err != nil {
		t.Fatalf("scoped index: %v", err)
	}
	// Replay's per-party path reads the attribution reading.
	full, scoped := fullIdx.Attribution, scopedIdx.Attribution

	if len(scoped) != 1 {
		t.Fatalf("scoped index holds %d parties, want only 9001", len(scoped))
	}
	if len(scoped[9002]) != 0 {
		t.Error("the filter leaked another household into the scoped index")
	}
	if len(scoped[9001]) != len(full[9001]) {
		t.Fatalf("scoped 9001 has %d windows, full index has %d",
			len(scoped[9001]), len(full[9001]))
	}
	// Order matters as much as membership: AttributeSession documents that its
	// candidates arrive sorted by Start, and picks BestGuess by walking them.
	for i := range full[9001] {
		if scoped[9001][i] != full[9001][i] {
			t.Errorf("window %d differs: scoped %+v, full %+v",
				i, scoped[9001][i], full[9001][i])
		}
	}
}

// TestAttributeSessionSingle: the usual case.
func TestAttributeSessionSingle(t *testing.T) {
	t.Parallel()
	only := SessionWindow{ID: "s1", CMID: 940000009, Name: "Family Camp 1",
		Start: time.Date(2025, 5, 23, 7, 0, 0, 0, time.UTC),
		End:   time.Date(2025, 5, 26, 7, 0, 0, 0, time.UTC)}

	got := AttributeSession([]SessionWindow{only}, time.Time{})
	if got.Reason != attrSingleSession {
		t.Errorf("Reason = %q, want %q", got.Reason, attrSingleSession)
	}
	if got.SessionID != "s1" {
		t.Errorf("SessionID = %q, want s1", got.SessionID)
	}
}

// TestAttributeSessionNone: some cabin values in 2025 belong to households with no
// active family enrollment. They are queue items, not drops and not errors.
func TestAttributeSessionNone(t *testing.T) {
	t.Parallel()
	got := AttributeSession(nil, time.Time{})
	if got.Reason != attrNoSession {
		t.Errorf("Reason = %q, want %q", got.Reason, attrNoSession)
	}
	if got.SessionID != "" {
		t.Errorf("SessionID = %q; nothing may be attributed with no candidate", got.SessionID)
	}
}

// TestAttributeSessionAmbiguousSuggestsButDoesNotAssign reproduces a real 2025
// household: enrolled in Family Camp 1 (May 23), Family Camp 5 (Sep 11), Family
// Camp 6 (Sep 18) and Winter Family Camp (Dec 21), with one cabin value last
// edited 10 September -- the day before Family Camp 5.
//
// Spec 3.6 says flag these for manual entry rather than guess, so SessionID
// stays empty and only BestGuess carries the heuristic.
func TestAttributeSessionAmbiguousSuggestsButDoesNotAssign(t *testing.T) {
	t.Parallel()
	mk := func(id string, cmID int, month, day int) SessionWindow {
		return SessionWindow{ID: id, CMID: cmID,
			Start: time.Date(2025, time.Month(month), day, 7, 0, 0, 0, time.UTC),
			End:   time.Date(2025, time.Month(month), day+3, 7, 0, 0, 0, time.UTC)}
	}
	candidates := []SessionWindow{
		mk("s1", 940000009, 5, 23),
		mk("s5", 940000014, 9, 11),
		mk("s6", 940000012, 9, 18),
		mk("sw", 940000021, 12, 21),
	}
	lastUpdated := time.Date(2025, 9, 10, 18, 0, 0, 0, time.UTC)

	got := AttributeSession(candidates, lastUpdated)
	if got.Reason != attrAmbiguousSession {
		t.Errorf("Reason = %q, want %q", got.Reason, attrAmbiguousSession)
	}
	if got.SessionID != "" {
		t.Errorf("SessionID = %q; an ambiguous party must not be assigned", got.SessionID)
	}
	if got.BestGuess != "s5" {
		t.Errorf("BestGuess = %q, want s5 (earliest session starting on or after 10 Sep)", got.BestGuess)
	}
	if len(got.Candidates) != 4 {
		t.Errorf("Candidates = %d, want all 4 for the queue item", len(got.Candidates))
	}
}

// TestAttributeSessionAmbiguousAfterAllSessions: a value edited after every
// weekend has ended -- staff tidying records at season close -- suggests the
// LAST weekend, since that is the one the value most plausibly describes.
func TestAttributeSessionAmbiguousAfterAllSessions(t *testing.T) {
	t.Parallel()
	candidates := []SessionWindow{
		{ID: "s1", CMID: 940000009, Start: time.Date(2025, 5, 23, 7, 0, 0, 0, time.UTC)},
		{ID: "s3", CMID: 940000022, Start: time.Date(2025, 8, 28, 7, 0, 0, 0, time.UTC)},
	}
	got := AttributeSession(candidates, time.Date(2025, 12, 15, 0, 0, 0, 0, time.UTC))
	if got.BestGuess != "s3" {
		t.Errorf("BestGuess = %q, want s3 (the last weekend)", got.BestGuess)
	}
	if got.SessionID != "" {
		t.Error("still must not assign")
	}
}

// TestAttributeSessionAmbiguousWithoutTimestamp: no timestamp, no suggestion --
// but still a queue item rather than a drop.
func TestAttributeSessionAmbiguousWithoutTimestamp(t *testing.T) {
	t.Parallel()
	candidates := []SessionWindow{
		{ID: "s1", CMID: 940000009, Start: time.Date(2025, 5, 23, 7, 0, 0, 0, time.UTC)},
		{ID: "s3", CMID: 940000022, Start: time.Date(2025, 8, 28, 7, 0, 0, 0, time.UTC)},
	}
	got := AttributeSession(candidates, time.Time{})
	if got.Reason != attrAmbiguousSession {
		t.Errorf("Reason = %q", got.Reason)
	}
	if got.BestGuess != "" {
		t.Errorf("BestGuess = %q; there is nothing to base a guess on", got.BestGuess)
	}
}

// OD-52: an Adult Reg (`family_adult`) enrolment is an enrolment at its PAIRED
// Family Camp weekend, for both grains. The window is the Family Camp
// weekend's own, so a placement lands on that board and dedupes with a child
// of the same household there.
func TestBuildSessionIndexAttributesAdultRegToItsPairedWeekend(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	fc1 := addSession(t, app, cmIDFamilyCamp1, "Family Camp 1", "family",
		"2025-05-23 07:00:00.000Z", "2025-05-26 07:00:00.000Z", 2025)
	ar1 := addAdultRegSession(t, app, 1309601, cmIDFamilyCamp1,
		"2025-05-23 07:00:00.000Z", "2025-05-26 07:00:00.000Z", 2025)

	// An adults-only household: two Adult Reg adults, no child.
	hh := addHousehold(t, app, 9101, 2025)
	grace := addPerson(t, app, 5101, 9101, 2025, hh)
	noah := addPerson(t, app, 5102, 9101, 2025, hh)
	addAttendee(t, app, grace, ar1, 5101, 2, 2025)
	addAttendee(t, app, noah, ar1, 5102, 2, 2025)

	// A family whose grandparent registered on Adult Reg: one weekend, once.
	hh2 := addHousehold(t, app, 9102, 2025)
	emma := addPerson(t, app, 5103, 9102, 2025, hh2)
	olivia := addPerson(t, app, 5104, 9102, 2025, hh2)
	addAttendee(t, app, emma, fc1, 5103, 2, 2025)
	addAttendee(t, app, olivia, ar1, 5104, 2, 2025)

	households, err := buildHouseholdSessionIndex(app, 2025, []string{"family"})
	if err != nil {
		t.Fatalf("buildHouseholdSessionIndex: %v", err)
	}
	for _, hhCMID := range []int{9101, 9102} {
		got := households[hhCMID]
		if len(got) != 1 || got[0].CMID != cmIDFamilyCamp1 || got[0].ID != fc1 {
			t.Errorf("household %d windows = %+v, want only Family Camp 1 (%s)", hhCMID, got, fc1)
		}
	}

	people, err := buildPersonSessionIndex(app, 2025, []string{"adult"})
	if err != nil {
		t.Fatalf("buildPersonSessionIndex: %v", err)
	}
	for _, personCMID := range []int{5101, 5102, 5104} {
		got := people[personCMID]
		if len(got) != 1 || got[0].CMID != cmIDFamilyCamp1 || got[0].ID != fc1 {
			t.Errorf("person %d windows = %+v, want only Family Camp 1 (%s)", personCMID, got, fc1)
		}
	}
	if len(people[5103]) != 0 {
		t.Errorf("a Family Camp child is not a person-grain party: %+v", people[5103])
	}
}

// An Adult Reg session whose paired weekend is not in the year has nowhere to
// land: no window, rather than a window naming the Adult Reg session itself.
func TestBuildSessionIndexSkipsAnAdultRegSessionWithNoPairedWeekend(t *testing.T) {
	t.Parallel()
	app := newSyncTestApp(t)
	ar := addAdultRegSession(t, app, 1309601, 1999999,
		"2025-05-23 07:00:00.000Z", "2025-05-26 07:00:00.000Z", 2025)
	hh := addHousehold(t, app, 9101, 2025)
	grace := addPerson(t, app, 5101, 9101, 2025, hh)
	addAttendee(t, app, grace, ar, 5101, 2, 2025)

	households, err := buildHouseholdSessionIndex(app, 2025, []string{"family"})
	if err != nil {
		t.Fatalf("buildHouseholdSessionIndex: %v", err)
	}
	if len(households[9101]) != 0 {
		t.Errorf("windows = %+v, want none", households[9101])
	}
}
