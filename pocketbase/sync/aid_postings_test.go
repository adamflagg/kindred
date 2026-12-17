package sync

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

const (
	aidTestCampAid   = "Example Camp Financial Assistance"
	aidTestIncentive = "Family Incentive Grant"
	aidTestLegacy    = "Legacy Regional Grant"
	aidTestFeeCat    = 5000 // a fictional non-aid fee category
)

// A household of two siblings: 1001 in summer session 11, 1002 in family session 21.
func seedAidSiblings(f *aidFixture, year int) {
	f.session(11, "Session 2", "main", year)
	f.session(12, "Session 3", "main", year)
	f.session(21, "Family Weekend 1", "family", year)
	f.household(100, year)
	f.person(1001, year, 100, 100)
	f.person(1002, year, 100, 100)
	f.attend(1001, 11, 2, year)
	f.attend(1002, 21, 2, year)
}

func TestAidPostingsSyncWritesAPostingAndAnUnclassifiedSource(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)

	f.run(2026)

	p := f.posting(9001)
	if p.GetString("attribution_level") != aidLevelSession ||
		p.GetString("attribution_method") != aidMethodPostedPersonSingle ||
		p.GetInt("attributed_person_cm_id") != 1001 || p.GetInt("attributed_session_cm_id") != 11 ||
		p.GetString("program_family") != programFamilySummer || p.GetFloat("amount") != -750 {
		t.Errorf("unexpected posting: %v", p.FieldsData())
	}
	if got := aidJSON(t, p, "flags"); !slices.Equal(got, []string{aidFlagUnclassifiedSource}) {
		t.Errorf("flags = %v", got)
	}
	sources := f.rows(colAidSources, 0)
	if len(sources) != 1 || sources[0].GetString("description_key") != "example camp financial assistance" ||
		sources[0].GetString("payer") != "" || !sources[0].GetDateTime("decided_at").IsZero() ||
		sources[0].GetString("description") != aidTestCampAid {
		t.Fatalf("expected one undecided source, got %d", len(sources))
	}
}

func TestAidPostingsSyncSkipsReversingLegsZeroAndNonAidRows(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	// An orphan positive reversing leg: never stored (only credit legs are history).
	f.txn(9001, 2026, 750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, true)
	f.txn(9003, 2026, 0, aidCategoryFinancialAssistance, "Application Marker", 100, 1001, 0, false)
	f.txn(9004, 2026, 3000, aidTestFeeCat, "Session 2 Tuition", 100, 1001, 11, false)
	f.txn(9005, 2026, -100, aidCategoryAdjustments, "Staff Discount", 100, 1001, 0, false)

	f.run(2026)

	if got := f.rows(colAidPostings, 2026); len(got) != 1 || got[0].GetInt("transaction_cm_id") != 9001 {
		t.Fatalf("expected only 9001, got %d postings", len(got))
	}
	if got := aidJSON(t, f.posting(9001), "flags"); !slices.Equal(got, []string{aidFlagUnclassifiedSource}) {
		t.Errorf("flags = %v", got)
	}
	// 3839 never auto-creates a source; the zero-amount marker's description is registered.
	sources := f.rows(colAidSources, 0)
	keys := make([]string, 0, len(sources))
	for _, r := range sources {
		keys = append(keys, r.GetString("description_key"))
	}
	slices.Sort(keys)
	if !slices.Equal(keys, []string{"application marker", "example camp financial assistance"}) {
		t.Errorf("source keys = %v", keys)
	}
}

// Staff decide an aid_sources row on Money > Funders; the sync only ever creates the undecided row. A run over a
// line whose description is already decided must leave that row exactly as staff wrote it.
func TestAidPostingsSyncNeverRewritesAnExistingAidSourceRow(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.fundTerms("staff_fund", 2017, fundSideOutside, false)
	saveRecord(t, f.app, colAidSources, map[string]any{"description_key": normalizeAidLabel(aidTestCampAid),
		"description": "Staff wording", "source_name": "Staff Source Name", "note": "Staff note",
		"payer": "staff_fund", "decided_at": "2026-01-05 00:00:00.000Z"})
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)

	f.run(2026)

	rows := f.rows(colAidSources, 0)
	if len(rows) != 1 {
		t.Fatalf("the sync must not add a second row for a decided description, got %d", len(rows))
	}
	rec := f.source(normalizeAidLabel(aidTestCampAid))
	if rec.GetString("payer") != "staff_fund" || rec.GetString("source_name") != "Staff Source Name" ||
		rec.GetString("note") != "Staff note" || rec.GetString("description") != "Staff wording" ||
		rec.GetDateTime("decided_at").String() != "2026-01-05 00:00:00.000Z" {
		t.Fatalf("the sync rewrote a staff-decided aid_sources row: %v", rec.FieldsData())
	}
}

// DB-15: Created counts aid_postings rows only. The run also creates household links (and may create
// unclassified aid_sources); those used to ride in the same count, so the sync_runs "created" overstated
// the rows added to the table the card is about. They are logged on the finish line instead.
func TestAidPostingsSyncCreatedCountsPostingsOnly(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.household(200, 2026)
	f.person(1003, 2026, 200, 100, 200) // links 100 and 200
	f.attend(1003, 12, 2, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 0, 0, false)
	f.reversePair(9002, 2026, -400, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1002, "2026-03-20 18:00:00.000Z")
	f.decideCampAid()

	first := f.run(2026)

	links := len(f.rows(colAidHouseholdLinks, 2026))
	posts := len(f.rows(colAidPostings, 2026))
	if links == 0 || posts == 0 {
		t.Fatalf("setup produced links=%d postings=%d, want both", links, posts)
	}
	if got := first.GetStats().Created; got != posts {
		t.Errorf("Created = %d, want %d (the aid_postings rows added; %d links are not postings)", got, posts, links)
	}
}

// Moving the side writes out of Created must not hide them from IsNoOp (kindred#3197's rule): a run
// whose only write is a new household link still changed aid_household_links, so the batch's
// changed-collections set (recordBatchChange, which the table export reads) must still see it.
func TestAidPostingsSyncLinkOnlyRunIsNotANoOp(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.household(200, 2026)
	f.person(1003, 2026, 200, 100, 200)
	f.attend(1003, 12, 2, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 0, 0, false)
	f.decideCampAid()
	f.run(2026)
	links := len(f.rows(colAidHouseholdLinks, 2026))

	f.household(300, 2026)
	f.person(1005, 2026, 300, 100, 300) // a new second household for the aid household 100
	f.attend(1005, 12, 2, 2026)
	second := f.run(2026)

	if got := len(f.rows(colAidHouseholdLinks, 2026)); got <= links {
		t.Fatalf("setup: links %d -> %d, want the rerun to add one", links, got)
	}
	stats := second.GetStats()
	if stats.Created != 0 {
		t.Errorf("Created = %d, want 0 (no aid_postings row added)", stats.Created)
	}
	if stats.IsNoOp() {
		t.Error("a run that created a household link reads as a no-op; its collections would not be marked changed")
	}
}

// Review Focus 4, extended: a rerun must not just write nothing, it must report every
// unchanged row -- postings and the auto household links -- as Skipped, the same way every
// comparable job (financial_aid_applications.go, financial_transactions.go,
// base_sync.go's ProcessSimpleRecord) counts an unchanged upsert. Before this fix the
// Aid Ledger admin card showed no counts at all on a no-change rerun, while every other
// sync card shows "N skipped".
func TestAidPostingsSyncRerunIsANoOp(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.household(200, 2026)
	f.person(1003, 2026, 200, 100, 200) // links 100 and 200
	f.attend(1003, 12, 2, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 0, 0, false)
	f.reversePair(9002, 2026, -400, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1002, "2026-03-20 18:00:00.000Z")
	f.decideCampAid()
	f.run(2026)

	wantSkipped := len(f.rows(colAidHouseholdLinks, 2026)) + len(f.rows(colAidPostings, 2026))
	if wantSkipped == 0 {
		t.Fatal("test setup produced nothing to skip on the rerun")
	}

	second := f.run(2026)

	if st := second.GetStats(); st.Created != 0 || st.Updated != 0 || st.Deleted != 0 || st.Skipped != wantSkipped {
		t.Fatalf("a re-run with no change must write nothing and report every unchanged row "+
			"(links + postings = %d) as skipped, got %+v", wantSkipped, st)
	}
}

// Review Focus 6, and spec §5 "Reversed rows are kept with their reversal date".
func TestAidPostingsSyncKeepsAReversedPostingAsHistory(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	id := f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	f.reversePair(9002, 2026, -400, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1002, "2026-03-20 18:00:00.000Z")
	f.run(2026)

	if got := f.rows(colAidPostings, 2026); len(got) != 2 {
		t.Fatalf("one live row and one reversed credit leg, got %d rows", len(got))
	}
	old := f.posting(9002)
	if !old.GetBool("is_reversed") || old.GetFloat("amount") != -400 ||
		old.GetDateTime("reversal_date").String() != "2026-03-20 18:00:00.000Z" ||
		old.GetInt("attributed_person_cm_id") != 1002 || old.GetString("program_family") != programFamilyFamilyCamp ||
		old.GetString("transaction_note") == "" {
		t.Errorf("the reversed posting must be kept, dated, attributed and annotated: %v", old.FieldsData())
	}
	if flags := aidJSON(t, old, "flags"); len(flags) != 0 {
		t.Errorf("a reversed history row carries no flags, got %v", flags)
	}

	f.reverseLive(id, "2026-04-01 16:00:00.000Z")
	s := f.run(2026)

	if got := f.rows(colAidPostings, 2026); len(got) != 2 {
		t.Fatalf("reversing 9001 must keep its row, got %d rows", len(got))
	}
	if p := f.posting(9001); !p.GetBool("is_reversed") || p.GetFloat("amount") != -750 {
		t.Errorf("9001 must now read as reversed history: %v", p.FieldsData())
	}
	if st := s.GetStats(); st.Deleted != 0 || st.Updated != 1 {
		t.Errorf("a reversal is one update and no delete, got %+v", st)
	}
}

func TestAidPostingsSyncSweepsARowThatIsNoLongerAid(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.fundTerms("community_fund_a", 2017, fundSideOutside, false)
	f.paidSource("Work Exchange Credit", "community_fund_a")
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	f.txn(9002, 2026, -400, aidCategoryAdjustments, "Work Exchange Credit", 100, 1002, 0, false)
	f.run(2026)
	if got := len(f.rows(colAidPostings, 2026)); got != 2 {
		t.Fatalf("setup: an adjustment paid by a fund is aid, expected 2 postings, got %d", got)
	}

	// Staff decide the adjustment is not aid. Only an adjustments line leaves the ledger this way: a primary
	// category line is synced whatever its payer (who-pays spec §5) and readers drop it by rule.
	rec := f.source("work exchange credit")
	rec.Set("payer", aidPayerNotAid)
	if err := f.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	s := f.run(2026)

	if got := f.rows(colAidPostings, 2026); len(got) != 1 || got[0].GetInt("transaction_cm_id") != 9001 {
		t.Fatalf("9002 is no longer aid and must be swept, got %d postings", len(got))
	}
	if s.GetStats().Deleted != 1 {
		t.Errorf("Deleted = %d", s.GetStats().Deleted)
	}
}

// Review Focus 7: outside money booked as camp aid, with fictional descriptions. The posting keeps its own
// description and records the reclassification as its effective one; who pays is read from that (spec §5).
func TestAidPostingsSyncReclassifiesAPostingThroughAnOverride(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.decideCampAid()
	f.fundTerms("outside_program", 2017, fundSideOutside, false)
	f.paidSource("Outside Program Award (reclassified)", "outside_program")
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	f.txn(9002, 2026, -400, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1002, 0, false)
	saveRecord(t, f.app, colAidOverrides, map[string]any{"year": 2026, "transaction_cm_id": 9001,
		"source_key_override": "outside program award (reclassified)", "source": aidOverrideSourceStaff})

	f.run(2026)

	p := f.posting(9001)
	if p.GetString("source_key") != "example camp financial assistance" ||
		p.GetString("effective_source_key") != "outside program award (reclassified)" {
		t.Errorf("9001 must keep its own description and take the target as its effective one: %v", p.FieldsData())
	}
	if p.GetString("attribution_level") != aidLevelSession ||
		p.GetString("attribution_method") != aidMethodPostedPersonSingle {
		t.Errorf("a reclassify-only override must leave placement to inference: %v", p.FieldsData())
	}
	if q := f.posting(9002); q.GetString("effective_source_key") != "example camp financial assistance" {
		t.Errorf("9002 has no override and keeps its own description: %v", q.FieldsData())
	}
}

// An override's target decides who pays (effectiveAidSource). The review asked for every edge of that rule pinned:
// a target that is undecided or missing is refused, so the line keeps its own description and payer; a not_aid
// target makes the line not aid (decided, so unflagged); a fund target, however old its terms, supplies the payer.
func TestAidPostingsSyncEffectiveDescriptionFollowsTheOverrideTarget(t *testing.T) {
	t.Parallel()
	const own, ownKey = "Own Undecided Grant", "own undecided grant"
	const target, targetKey = "Override Target Grant", "override target grant"
	cases := []struct {
		name         string
		setup        func(f *aidFixture)
		wantEffKey   string
		wantUnclassd bool
	}{
		{"undecided target keeps the line's own", func(f *aidFixture) { f.paidSource(target, "") }, ownKey, true},
		{"missing target keeps the line's own", func(f *aidFixture) {}, ownKey, true},
		{"not_aid target makes the line not aid", func(f *aidFixture) { f.paidSource(target, aidPayerNotAid) },
			targetKey, false},
		{"archived-fund target follows its payer", func(f *aidFixture) {
			f.fundTerms("retired_fund", 2017, fundSideOutside, false)
			f.paidSource(target, "retired_fund")
		}, targetKey, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			f := newAidFixture(t)
			seedAidSiblings(f, 2026)
			f.paidSource(own, "")
			c.setup(f)
			f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, own, 100, 1001, 0, false)
			saveRecord(t, f.app, colAidOverrides, map[string]any{"year": 2026, "transaction_cm_id": 9001,
				"source_key_override": targetKey, "source": aidOverrideSourceStaff})

			f.run(2026)

			p := f.posting(9001)
			if p.GetString("source_key") != ownKey || p.GetString("effective_source_key") != c.wantEffKey {
				t.Errorf("source_key/effective = %q/%q, want %q/%q", p.GetString("source_key"),
					p.GetString("effective_source_key"), ownKey, c.wantEffKey)
			}
			flagged := slices.Contains(aidJSON(t, p, "flags"), aidFlagUnclassifiedSource)
			if flagged != c.wantUnclassd {
				t.Errorf("unclassified flag = %v, want %v", flagged, c.wantUnclassd)
			}
		})
	}
}

// An adjustments line (3839) is synced by its effective description's payer: an override onto a fund description
// brings it in, while the same line with no override (undecided own description) stays out.
func TestAidPostingsSyncAdjustmentLineIsIncludedByTheTargetsPayer(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.decideCampAid()
	f.paidSource("Undecided Discount", "")
	f.txn(9001, 2026, -300, aidCategoryAdjustments, "Undecided Discount", 100, 1001, 0, false)
	f.txn(9002, 2026, -300, aidCategoryAdjustments, "Undecided Discount", 100, 1002, 0, false)
	saveRecord(t, f.app, colAidOverrides, map[string]any{"year": 2026, "transaction_cm_id": 9001,
		"source_key_override": normalizeAidLabel(aidTestCampAid), "source": aidOverrideSourceStaff})

	f.run(2026)

	if p := f.posting(9001); p.GetString("effective_source_key") != normalizeAidLabel(aidTestCampAid) {
		t.Errorf("an override onto a fund description must bring the 3839 line in: %v", p.FieldsData())
	}
	if _, err := f.app.FindFirstRecordByFilter(colAidPostings, "transaction_cm_id = 9002"); err == nil {
		t.Error("a 3839 line with no fund payer must not be synced")
	}
}

var (
	aidMigrationCollectionVar = regexp.MustCompile(`const (\w+) = app\.findCollectionByNameOrId\("(\w+)"\)`)
	aidMigrationRemoveField   = regexp.MustCompile(`(\w+)\.fields\.removeByName\("(\w+)"\)`)
)

// aidFieldsDroppedBy reads a migration's up half (everything before its down callback) and returns the fields it
// removes, by collection. Reading only the up half keeps down's re-added definitions out of the answer.
func aidFieldsDroppedBy(t *testing.T, file string) map[string][]string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "pb_migrations", file))
	if err != nil {
		t.Fatalf("read %s: %v", file, err)
	}
	up, _, found := strings.Cut(string(b), "}, (app) =>")
	if !found {
		t.Fatalf("%s has no down callback to split on", file)
	}
	collectionOf := map[string]string{}
	for _, m := range aidMigrationCollectionVar.FindAllStringSubmatch(up, -1) {
		collectionOf[m[1]] = m[2]
	}
	dropped := map[string][]string{}
	for _, m := range aidMigrationRemoveField.FindAllStringSubmatch(up, -1) {
		name, ok := collectionOf[m[1]]
		if !ok {
			t.Fatalf("%s removes a field from unknown variable %s", file, m[1])
		}
		dropped[name] = append(dropped[name], m[2])
	}
	return dropped
}

// CI's fixture-vs-schema diff covers newSyncTestApp only. This keeps newAidTestApp honest about the aid_*
// collections it hand-builds: every field must be declared by a migration and not dropped by a later one.
func TestAidTestFixtureFieldsAreDeclaredInMigrations(t *testing.T) {
	t.Parallel()
	app := newAidTestApp(t)
	files := map[string][]string{
		colAidSources: {"1500000196_aid_sources.js", "1500000210_aid_grantors_and_grants.js",
			"1500000229_aid_reports_sources.js", "1500000258_aid_who_pays.js"},
		colAidHouseholdLinks: {"1500000197_aid_household_links.js"},
		colAidPostings:       {"1500000198_aid_postings.js"},
		colAidOverrides:      {"1500000199_aid_overrides_and_dispositions.js"},
		colAidFundTerms:      {"1500000258_aid_who_pays.js"},
	}
	// Found by its name, not its number, so a renumber above main's highest never breaks this test.
	drops, globErr := filepath.Glob(filepath.Join("..", "pb_migrations", "*_aid_who_pays_drop_legacy.js"))
	if globErr != nil || len(drops) != 1 {
		t.Fatalf("want exactly one pb_migrations/*_aid_who_pays_drop_legacy.js, got %v (err %v)", drops, globErr)
	}
	dropped := aidFieldsDroppedBy(t, filepath.Base(drops[0]))
	if len(dropped[colAidSources]) == 0 || len(dropped[colAidPostings]) == 0 {
		t.Fatalf("the drop migration must be read as removing fields, got %v", dropped)
	}
	for name, list := range files {
		var raw strings.Builder
		for _, file := range list {
			b, err := os.ReadFile(filepath.Join("..", "pb_migrations", file))
			if err != nil {
				t.Fatalf("read %s: %v", file, err)
			}
			raw.Write(b)
		}
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatalf("fixture collection %s: %v", name, err)
		}
		for _, field := range col.Fields {
			if field.GetName() == "id" {
				continue
			}
			if !strings.Contains(raw.String(), `name: "`+field.GetName()+`"`) {
				t.Errorf("fixture field %s.%s is not declared in %v", name, field.GetName(), list)
			}
			if slices.Contains(dropped[name], field.GetName()) {
				t.Errorf("fixture field %s.%s was dropped by a later migration", name, field.GetName())
			}
		}
	}
}

// Review Focus 3.
func TestAidPostingsSyncKeepsPostingsWhenTheSeasonHasNoTransactions(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	f.run(2026)

	if _, err := f.app.DB().NewQuery("DELETE FROM financial_transactions").Execute(); err != nil {
		t.Fatal(err)
	}
	f.run(2026)

	if got := f.rows(colAidPostings, 2026); len(got) != 1 {
		t.Fatalf("an empty season must not sweep its postings, got %d", len(got))
	}
}

// Review Focus 2, plus staff links and the stale-auto sweep.
func TestAidPostingsSyncHouseholdLinks(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	f.session(11, "Session 2", "main", 2026)
	f.session(41, "Adult Weekend", "adult", 2026)
	for _, h := range []int{100, 200, 300, 400, 600} {
		f.household(h, 2026)
	}
	f.person(1001, 2026, 100, 100, 200) // camper: primary 100, alternate 200
	f.attend(1001, 11, 2, 2026)
	f.person(1005, 2026, 300, 400) // adult guest whose childhood home is 400
	f.attend(1005, 41, 2, 2026)
	f.person(1006, 2026, 400) // someone in the parents' household, enrolled in summer
	f.attend(1006, 11, 2, 2026)
	saveRecord(t, f.app, colAidHouseholdLinks, map[string]any{"year": 2026, "household_cm_id": 500,
		"family_key": "hh-500", "source": aidLinkSourceAuto}) // stale
	saveRecord(t, f.app, colAidHouseholdLinks, map[string]any{"year": 2026, "household_cm_id": 600,
		"family_key": "hh-100", "source": aidLinkSourceStaff}) // staff merge
	f.txn(9001, 2026, -500, aidCategoryFinancialAssistance, aidTestCampAid, 200, 0, 0, false) // other parent's home
	f.txn(9002, 2026, -300, aidCategoryFinancialAssistance, aidTestCampAid, 300, 0, 0, false) // the adult guest
	f.txn(9003, 2026, -100, aidCategoryFinancialAssistance, aidTestCampAid, 600, 0, 0, false) // staff-merged home
	// Fix round 1 probe: a posting on the parents' own household 400, with no
	// person, must reach sibling camper 1006 (summer session 11) and never the
	// adult guest 1005, even though 1005's childhood household is also 400.
	f.txn(9004, 2026, -200, aidCategoryFinancialAssistance, aidTestCampAid, 400, 0, 0, false)

	f.run(2026)

	type link struct {
		h      int
		key    string
		source string
	}
	linkRows := f.rows(colAidHouseholdLinks, 2026)
	got := make([]link, 0, len(linkRows))
	for _, r := range linkRows {
		got = append(got, link{r.GetInt("household_cm_id"), r.GetString("family_key"), r.GetString("source")})
	}
	slices.SortFunc(got, func(a, b link) int { return a.h - b.h })
	want := []link{{100, "hh-100", "auto"}, {200, "hh-100", "auto"}, {600, "hh-100", "staff"}}
	if !slices.Equal(got, want) {
		t.Errorf("links = %v, want %v (no 300/400 link; stale 500 swept; staff 600 kept)", got, want)
	}
	if p := f.posting(9001); p.GetInt("attributed_person_cm_id") != 1001 {
		t.Errorf("the other parent's posting must reach the camper through the link: %v", p.FieldsData())
	}
	if p := f.posting(9002); p.GetInt("attributed_person_cm_id") != 1005 ||
		p.GetString("program_family") != programFamilyAdultWeekend {
		t.Errorf("the adult guest's posting must not reach the parents' household: %v", p.FieldsData())
	}
	if p := f.posting(9003); p.GetInt("attributed_person_cm_id") != 1001 {
		t.Errorf("a staff link must join household 600 to the family: %v", p.FieldsData())
	}
	if p := f.posting(9004); p.GetInt("attributed_person_cm_id") != 1006 ||
		p.GetString("attribution_level") != aidLevelSession || p.GetString("program_family") != programFamilySummer {
		t.Errorf("a posting on the parents' household must reach the sibling camper, "+
			"not the adult guest whose childhood home is the same household: %v", p.FieldsData())
	}
}

// kindred#3213: an Adult Reg (family_adult) attendee is an adult guest like an
// adult-weekend one -- indexed under their own household, never their childhood
// home -- and their aid is Family Camp aid.
func TestAidPostingsSyncTreatsAnAdultRegAttendeeAsAnAdultGuest(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	f.session(11, "Session 2", "main", 2026)
	f.session(51, "Adult Reg: Family Camp 4", "family_adult", 2026)
	for _, h := range []int{300, 400} {
		f.household(h, 2026)
	}
	f.person(1005, 2026, 300, 400) // Adult Reg guest whose childhood home is 400
	f.attend(1005, 51, 2, 2026)
	f.person(1006, 2026, 400) // someone in the parents' household, enrolled in summer
	f.attend(1006, 11, 2, 2026)
	f.txn(9002, 2026, -300, aidCategoryFinancialAssistance, aidTestCampAid, 300, 0, 0, false) // the guest
	f.txn(9004, 2026, -200, aidCategoryFinancialAssistance, aidTestCampAid, 400, 0, 0, false) // the parents

	f.run(2026)

	if links := f.rows(colAidHouseholdLinks, 2026); len(links) != 0 {
		t.Errorf("an Adult Reg guest must not link their own household to their childhood home: %d links", len(links))
	}
	if p := f.posting(9002); p.GetInt("attributed_person_cm_id") != 1005 ||
		p.GetString("program_family") != programFamilyFamilyCamp {
		t.Errorf("the Adult Reg guest's posting must land on them as Family Camp aid: %v", p.FieldsData())
	}
	if p := f.posting(9004); p.GetInt("attributed_person_cm_id") != 1006 {
		t.Errorf("a posting on the parents' household must reach the sibling camper, "+
			"not the Adult Reg guest whose childhood home is the same household: %v", p.FieldsData())
	}
}

func TestAidPostingsSyncAppliesAnOverride(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 0, 0, false)
	saveRecord(t, f.app, colAidOverrides, map[string]any{"year": 2026, "transaction_cm_id": 9001,
		"attributed_person_cm_id": 1001, "attributed_session_cm_id": 12, "source": aidOverrideSourceStaff})

	f.run(2026)

	p := f.posting(9001)
	if p.GetString("attribution_level") != aidLevelOverride ||
		p.GetString("attribution_method") != aidMethodOverrideStaff ||
		p.GetInt("attributed_session_cm_id") != 12 || p.GetString("program_family") != programFamilySummer {
		t.Errorf("override not applied: %v", p.FieldsData())
	}
}

func TestAidPostingsSyncDryRunWritesNothing(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	s := f.service()
	s.Year, s.DryRun = 2026, true
	if err := s.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(f.rows(colAidPostings, 0)) != 0 || len(f.rows(colAidSources, 0)) != 0 ||
		len(f.rows(colAidHouseholdLinks, 0)) != 0 {
		t.Fatal("dry run wrote rows")
	}
	if s.GetStats().Created != 1 {
		t.Errorf("dry run must report the would-be posting, got %+v", s.GetStats())
	}
}

func TestAidPostingsSyncDailyRunCoversTheSeasonWindow(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t) // its service() pins Season 2026, the window's middle year
	for _, y := range []int{2024, 2025, 2027} {
		f.household(100+y, y)
		f.txn(9000+y, y, -100, aidCategoryFinancialAssistance, aidTestCampAid, 100+y, 0, 0, false)
	}
	f.run(0)
	for y, want := range map[int]int{2024: 0, 2025: 1, 2027: 1} {
		if got := len(f.rows(colAidPostings, y)); got != want {
			t.Errorf("season %d: %d postings, want %d", y, got, want)
		}
	}
}

// TestDailyQueueRunsAidPostingsOverTheSeasonWindow drives aid_postings through
// runSyncAndWait, the path every current-season queue (the 3am daily, a current-year
// full run) takes. runSyncAndWait resets a YearSetter to the live season before Sync,
// and for aid_postings that is not neutral: a non-zero Year pins ONE season, while 0
// is the N-1..N+1 window the design gives the daily run. Pinned, the ledger stopped
// refreshing N-1 and N+1 even though financial_transactions still re-syncs them daily,
// which matters most right after the season switch, when N-1 is the season whose tail
// staff still work.
//
// Registered in serialGroups: CAMPMINDER_SEASON_ID is t.Setenv.
func TestDailyQueueRunsAidPostingsOverTheSeasonWindow(t *testing.T) {
	t.Setenv("CAMPMINDER_SEASON_ID", "2026")
	f := newAidFixture(t)
	for _, y := range []int{2025, 2026, 2027} {
		f.household(100+y, y)
		f.txn(9000+y, y, -100, aidCategoryFinancialAssistance, aidTestCampAid, 100+y, 0, 0, false)
	}
	o := NewOrchestrator(nil)
	o.RegisterService("aid_postings", f.service())

	origin := newBatch(triggerDaily)
	o.registerBatch(origin.batchID)
	if err := o.runSyncAndWait(t.Context(), "aid_postings", origin); err != nil {
		t.Fatalf("runSyncAndWait: %v", err)
	}
	for _, y := range []int{2025, 2026, 2027} {
		if got := len(f.rows(colAidPostings, y)); got != 1 {
			t.Errorf("season %d: %d postings, want 1 (the daily run covers N-1..N+1)", y, got)
		}
	}

	// A named season still pins: a historical replay or an explicit ?year= run covers
	// that season alone.
	historical := newBatch(triggerHistorical).forYear(2027)
	o.registerBatch(historical.batchID)
	if err := o.runSyncAndWait(t.Context(), "aid_postings", historical); err != nil {
		t.Fatalf("runSyncAndWait (historical): %v", err)
	}
	if got := o.GetService("aid_postings").(*AidPostingsSync).Year; got != 2027 {
		t.Errorf("a historical origin must pin the season: Year = %d, want 2027", got)
	}
}

// Review Focus (item 2): a sweep-guard refusal on one season in the N-1..N+1
// window must not stop the others -- SP1's financial_transactions.go pattern
// (log, continue, join the errors) is what aid_postings.go must copy.
func TestAidPostingsSyncASeasonGuardRefusalDoesNotStopTheOthers(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t) // its service() pins Season 2026, the window's middle year

	// Season 2025 (N-1): one aid posting exists from an earlier run.
	f.household(1100, 2025)
	f.fundTerms("legacy_fund", 2017, fundSideOutside, false)
	f.paidSource(aidTestLegacy, "legacy_fund")
	f.txn(9101, 2025, -100, aidCategoryAdjustments, aidTestLegacy, 1100, 0, 0, false)
	f.run(2025)
	if got := len(f.rows(colAidPostings, 2025)); got != 1 {
		t.Fatalf("setup: expected one 2025 posting, got %d", got)
	}

	// Staff decide its (adjustments) source is not aid, so a rerun computes zero
	// drafts for 2025 while financial_transactions for 2025 still has rows --
	// exactly the collapse OrphanSweepGuard exists to refuse.
	rec := f.source(normalizeAidLabel(aidTestLegacy))
	rec.Set("payer", aidPayerNotAid)
	err := f.app.Save(rec)
	if err != nil {
		t.Fatal(err)
	}

	// Season 2026 (N, live): an ordinary aid posting.
	f.household(1200, 2026)
	f.txn(9102, 2026, -200, aidCategoryFinancialAssistance, aidTestCampAid, 1200, 0, 0, false)

	s := f.service()
	s.Year = 0
	err = s.Sync(f.t.Context())
	if err == nil {
		t.Fatal("expected Sync to return the joined refusal error")
	}
	if !strings.Contains(err.Error(), "2025") {
		t.Errorf("error should name the refused season: %v", err)
	}

	if got := len(f.rows(colAidPostings, 2026)); got != 1 {
		t.Errorf("season 2026 (the live season) must still be written despite 2025's refusal, got %d postings", got)
	}
	if got := len(f.rows(colAidPostings, 2025)); got != 1 {
		t.Errorf("season 2025's stale posting must be left alone (a refused sweep deletes nothing), got %d", got)
	}
}

// ---------------------------------------------------------------------------
// F1/P1: a missing classification file, or a heavily-unclassified season, must
// be loud (prod ran a whole season silently unclassified and nothing warned).
// ---------------------------------------------------------------------------

// TestAidPostingsSyncNoWarningsOnAHealthyRun: every live source decided, with none of F2's
// conditions true, must not warn at all -- the negative space the warning tests need to mean anything.
func TestAidPostingsSyncNoWarningsOnAHealthyRun(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)

	f.decideCampAid()
	s := f.run(2026)

	if got := s.GetStats().AidLedgerWarnings; got != 0 {
		t.Errorf("a healthy run (classified, no stale input) must not warn, got AidLedgerWarnings=%d", got)
	}
}

// TestAidPostingsSyncWarnsWhenMoreThanHalfOfLiveAidIsUnclassified: most of the season's aid
// descriptions are undecided -- the data-quality signal F1 also asked for.
func TestAidPostingsSyncWarnsWhenMoreThanHalfOfLiveAidIsUnclassified(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false) // classified
	f.txn(9002, 2026, -100, aidCategoryFinancialAssistance, "Mystery Grant A", 100, 1002, 0, false)
	f.txn(9003, 2026, -200, aidCategoryFinancialAssistance, "Mystery Grant B", 100, 1002, 0, false)
	f.txn(9004, 2026, -300, aidCategoryFinancialAssistance, "Mystery Grant C", 100, 1002, 0, false)

	f.decideCampAid()
	s := f.run(2026)

	if s.GetStats().AidLedgerWarnings < 1 {
		t.Errorf("3 of 4 live postings unclassified must warn, got AidLedgerWarnings=%d", s.GetStats().AidLedgerWarnings)
	}
}

// TestAidPostingsSyncDoesNotWarnAtExactlyHalfUnclassified: the threshold is MORE than half,
// so an even split must stay quiet.
func TestAidPostingsSyncDoesNotWarnAtExactlyHalfUnclassified(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false) // classified
	f.txn(9002, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1002, 0, false) // classified
	f.txn(9003, 2026, -100, aidCategoryFinancialAssistance, "Mystery Grant A", 100, 1002, 0, false)
	f.txn(9004, 2026, -200, aidCategoryFinancialAssistance, "Mystery Grant B", 100, 1002, 0, false)

	f.decideCampAid()
	s := f.run(2026)

	if got := s.GetStats().AidLedgerWarnings; got != 0 {
		t.Errorf("exactly half unclassified must not warn, got AidLedgerWarnings=%d", got)
	}
}

// TestAidPostingsSyncWarnsWhenMostDecidedAidIsUnclassifiedBesideNotAidLines: who-pays spec §5 syncs not_aid
// lines now, and they are decided (just not aid), so they are left out of the denominator. 2 of the 3 live aid
// lines are unclassified: that warns, however many not_aid lines sit beside them (2 of 5 would not).
func TestAidPostingsSyncWarnsWhenMostDecidedAidIsUnclassifiedBesideNotAidLines(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.paidSource("Placeholder Credit", aidPayerNotAid)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false) // classified
	f.txn(9002, 2026, -100, aidCategoryFinancialAssistance, "Mystery Grant A", 100, 1002, 0, false)
	f.txn(9003, 2026, -200, aidCategoryFinancialAssistance, "Mystery Grant B", 100, 1002, 0, false)
	f.txn(9004, 2026, -300, aidCategoryFinancialAssistance, "Placeholder Credit", 100, 1002, 0, false)
	f.txn(9005, 2026, -400, aidCategoryFinancialAssistance, "Placeholder Credit", 100, 1001, 0, false)

	f.decideCampAid()
	s := f.run(2026)

	if got := s.GetStats().AidLedgerWarnings; got != 1 {
		t.Errorf("2 of 3 live aid lines unclassified (not_aid aside) must warn once, got AidLedgerWarnings=%d",
			got)
	}
}

// TestAidPostingsSyncNotAidLinesAreNotUnclassified: not_aid lines are decided, so a season of them beside one
// classified line never warns (they count in neither the numerator nor the denominator).
func TestAidPostingsSyncNotAidLinesAreNotUnclassified(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.paidSource("Placeholder Credit", aidPayerNotAid)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false) // classified
	f.txn(9004, 2026, -300, aidCategoryFinancialAssistance, "Placeholder Credit", 100, 1002, 0, false)
	f.txn(9005, 2026, -400, aidCategoryFinancialAssistance, "Placeholder Credit", 100, 1001, 0, false)

	f.decideCampAid()
	s := f.run(2026)

	if got := s.GetStats().AidLedgerWarnings; got != 0 {
		t.Errorf("not_aid lines are decided and must not warn, got AidLedgerWarnings=%d", got)
	}
}

// ---------------------------------------------------------------------------
// F2/P2(b): financial_transactions failing earlier in the same run must not let
// aid_postings report clean success off yesterday's data.
// ---------------------------------------------------------------------------

// TestAidPostingsSyncWarnsWhenTransactionsLastRunFailed: financial_transactions' most recent
// sync_runs row failed. aid_postings must still run (from the last good data) but must not be
// silent about it.
func TestAidPostingsSyncWarnsWhenTransactionsLastRunFailed(t *testing.T) {
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	f.recordSyncRun(serviceNameFinancialTransactions, statusSuccess,
		"2026-09-25T10:00:00.000Z", "2026-09-25T10:02:00.000Z")
	f.recordSyncRun(serviceNameFinancialTransactions, statusFailed,
		"2026-09-27T10:00:00.000Z", "2026-09-27T10:05:00.000Z")

	logs := captureSweepLogs(t)
	f.decideCampAid()
	s := f.run(2026)

	// Exactly one: the fixture wires no ledger tick trigger, so the skipped-tick warning stays silent.
	if s.GetStats().AidLedgerWarnings != 1 {
		t.Errorf("financial_transactions' last run failing must count as one warning, got AidLedgerWarnings=%d",
			s.GetStats().AidLedgerWarnings)
	}
	// The as-of time is the last SUCCESSFUL run's end, not the failed run's.
	if !strings.Contains(logs.String(), "2026-09-25 10:02:00") {
		t.Errorf("log must name the last successful run's as-of time, got:\n%s", logs.String())
	}
}

// TestAidPostingsSyncNoStaleWarningWhenTransactionsLastRunSucceeded: the common case -- last
// night's transactions sync was clean, so aid_postings must not warn about staleness at all.
func TestAidPostingsSyncNoStaleWarningWhenTransactionsLastRunSucceeded(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.txn(9001, 2026, -750, aidCategoryFinancialAssistance, aidTestCampAid, 100, 1001, 0, false)
	f.recordSyncRun(serviceNameFinancialTransactions, statusSuccess,
		"2026-09-27T10:00:00.000Z", "2026-09-27T10:02:00.000Z")

	f.decideCampAid()
	s := f.run(2026)

	if got := s.GetStats().AidLedgerWarnings; got != 0 {
		t.Errorf("a successful last transactions run must not warn about staleness, got AidLedgerWarnings=%d", got)
	}
}

// Ruling 2026-10-01 (plan review): the sweep deletes stale automatic links by
// record id from a read it took earlier. A person who turns one of them into a
// staff exclusion meanwhile (FastAPI's create_link updates the row in place:
// source "staff", excluded) must keep it: the sweep deletes only a row that is
// STILL automatic when it deletes.
func TestAidPostingsSweepKeepsALinkStaffExcludedDuringTheSync(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	f.session(11, "Session 2", "main", 2026)
	for _, h := range []int{100, 200} {
		f.household(h, 2026)
	}
	f.person(1001, 2026, 100, 100, 200) // camper: primary 100, alternate 200 -> auto links 100 and 200
	f.attend(1001, 11, 2, 2026)
	f.txn(9001, 2026, -500, aidCategoryFinancialAssistance, aidTestCampAid, 200, 0, 0, false)
	for _, h := range []int{500, 700} { // two stale automatic links: the sweep deletes both
		saveRecord(t, f.app, colAidHouseholdLinks, map[string]any{"year": 2026, "household_cm_id": h,
			"family_key": fmt.Sprintf("hh-%d", h), "source": aidLinkSourceAuto})
	}

	// When the sweep deletes the first stale row, a person excludes the OTHER one,
	// which the sweep read as automatic and has not deleted yet.
	excluded := 0
	f.app.OnRecordDelete(colAidHouseholdLinks).BindFunc(func(e *core.RecordEvent) error {
		if excluded != 0 {
			return e.Next()
		}
		excluded = 500
		if e.Record.GetInt("household_cm_id") == 500 {
			excluded = 700
		}
		other, err := e.App.FindFirstRecordByFilter(colAidHouseholdLinks,
			"year = 2026 && household_cm_id = {:h}", map[string]any{"h": excluded})
		if err != nil {
			return fmt.Errorf("finding the link to exclude: %w", err)
		}
		other.Set("source", aidLinkSourceStaff)
		other.Set("excluded", true)
		if err := e.App.Save(other); err != nil {
			return fmt.Errorf("excluding: %w", err)
		}
		return e.Next()
	})

	f.run(2026)

	if excluded == 0 {
		t.Fatal("the hook never fired, so this test exercised nothing")
	}
	var kept []string
	for _, r := range f.rows(colAidHouseholdLinks, 2026) {
		if h := r.GetInt("household_cm_id"); h == 500 || h == 700 {
			kept = append(kept, fmt.Sprintf("%d %s excluded=%v", h, r.GetString("source"), r.GetBool("excluded")))
		}
	}
	want := []string{fmt.Sprintf("%d staff excluded=true", excluded)}
	if !slices.Equal(kept, want) {
		t.Errorf("stale links after the sweep = %v, want %v: the staff exclusion was deleted", kept, want)
	}
}

// Who-pays spec §5: every non-zero line in the two primary aid categories is synced whatever its decision. A Not
// aid line is synced too -- readers drop it by the rule -- and carries no unclassified flag (it is decided).
func TestIncludeAidRowSyncsNotAidPrimaryLines(t *testing.T) {
	t.Parallel()
	notAid := &aidSourceView{Payer: aidPayerNotAid}
	for _, category := range []int{aidCategoryFinancialAssistance, aidCategoryFamilyIncentive} {
		if !includeAidRow(category, -400, notAid, false) {
			t.Errorf("category %d: a not_aid primary line must be synced", category)
		}
		if includeAidRow(category, 0, notAid, false) {
			t.Errorf("category %d: a zero line is never synced", category)
		}
	}

	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.paidSource("Placeholder Credit", aidPayerNotAid)
	f.txn(9002, 2026, -400, aidCategoryFinancialAssistance, "Placeholder Credit", 100, 1002, 0, false)
	f.run(2026)
	if flags := aidJSON(t, f.posting(9002), "flags"); slices.Contains(flags, aidFlagUnclassifiedSource) {
		t.Errorf("a not_aid line is decided and must not be flagged unclassified: %v", flags)
	}
}

// An undecided primary line (empty payer) is synced, as an unclassified line is today, and is flagged: the flag
// now reads an empty payer -- a classified row whose payer is still undecided is flagged, a decided one is not.
func TestIncludeAidRowSyncsUndecidedPrimaryLines(t *testing.T) {
	t.Parallel()
	undecided := &aidSourceView{Payer: ""}
	for _, category := range []int{aidCategoryFinancialAssistance, aidCategoryFamilyIncentive} {
		if !includeAidRow(category, -250, undecided, false) {
			t.Errorf("category %d: an undecided primary line must be synced", category)
		}
	}
	if includeAidRow(aidCategoryFinancialAssistance, -250, nil, false) {
		t.Error("a line with no source row is never synced")
	}

	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.paidSource("Undecided Outside Grant", "")
	f.paidSource("Community Fund A Grant", "community_fund_a")
	f.txn(9003, 2026, -250, aidCategoryFamilyIncentive, "Undecided Outside Grant", 100, 1001, 0, false)
	f.txn(9004, 2026, -250, aidCategoryFinancialAssistance, "Community Fund A Grant", 100, 1001, 0, false)
	f.run(2026)
	if flags := aidJSON(t, f.posting(9003), "flags"); !slices.Equal(flags, []string{aidFlagUnclassifiedSource}) {
		t.Errorf("an undecided line (payer '') must be flagged unclassified, got %v", flags)
	}
	if flags := aidJSON(t, f.posting(9004), "flags"); slices.Contains(flags, aidFlagUnclassifiedSource) {
		t.Errorf("a line paid by a fund must not be flagged unclassified, got %v", flags)
	}
}

// An adjustments-category line (mostly staff discounts and work exchange) is synced only when its description's
// payer is a fund. Undecided and not_aid adjustments are never synced, and a line with no source row never is.
func TestIncludeAidRowAdjustmentNeedsAFund(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		src    *aidSourceView
		isFund bool
		want   bool
	}{
		{"paid by a fund", &aidSourceView{Payer: "community_fund_a"}, true, true},
		{"not aid", &aidSourceView{Payer: aidPayerNotAid}, false, false},
		{"undecided", &aidSourceView{Payer: ""}, false, false},
		{"no source row", nil, false, false},
	}
	for _, c := range cases {
		if got := includeAidRow(aidCategoryAdjustments, -300, c.src, c.isFund); got != c.want {
			t.Errorf("%s: includeAidRow = %v, want %v", c.name, got, c.want)
		}
	}
	if includeAidRow(aidCategoryAdjustments, 0, &aidSourceView{Payer: "community_fund_a"}, true) {
		t.Error("a zero adjustment is never synced")
	}
	if includeAidRow(aidTestFeeCat, -300, &aidSourceView{Payer: "community_fund_a"}, true) {
		t.Error("a non-aid category is never synced")
	}

	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.fundTerms("community_fund_a", 2017, fundSideOutside, false)
	f.paidSource("Community Fund A Grant", "community_fund_a")
	f.paidSource("Undecided Outside Grant", "")
	f.paidSource("Staff Discount", aidPayerNotAid)
	f.txn(9011, 2026, -300, aidCategoryAdjustments, "Community Fund A Grant", 100, 0, 0, false)
	f.txn(9012, 2026, -300, aidCategoryAdjustments, "Undecided Outside Grant", 100, 0, 0, false)
	f.txn(9013, 2026, -300, aidCategoryAdjustments, "Staff Discount", 100, 0, 0, false)
	f.run(2026)
	if got := f.rows(colAidPostings, 2026); len(got) != 1 || got[0].GetInt("transaction_cm_id") != 9011 {
		t.Fatalf("only the fund-paid adjustment 9011 is synced, got %d postings", len(got))
	}
}

// Parity with payer.py PayerIndex.meaning: a payer naming a fund with no terms in or before the posting's season reads
// as undecided, so its adjustments line is not synced. The fund here has terms only from 2027 on.
func TestAidPostingsSyncAdjustmentPaidByAFundWithNoTermsYetIsNotSynced(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.fundTerms("community_fund_a", 2017, fundSideOutside, false)
	f.fundTerms("community_fund_b", 2027, fundSideOutside, false)
	f.paidSource("Community Fund A Grant", "community_fund_a")
	f.paidSource("Community Fund B Grant", "community_fund_b")
	f.txn(9011, 2026, -300, aidCategoryAdjustments, "Community Fund A Grant", 100, 0, 0, false)
	f.txn(9012, 2026, -300, aidCategoryAdjustments, "Community Fund B Grant", 100, 0, 0, false)

	f.run(2026)

	if got := f.rows(colAidPostings, 2026); len(got) != 1 || got[0].GetInt("transaction_cm_id") != 9011 {
		t.Fatalf("only 9011 (a fund with 2026 terms) is synced; a fund with no terms by 2026 is undecided, got %d",
			len(got))
	}
}

// A primary-category line is synced whatever its payer (spec §5): deciding it is not aid leaves it in the ledger on
// the next run, never swept -- readers drop it by the rule.
func TestAidPostingsSyncKeepsAPrimaryLineWhosePayerBecomesNotAid(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.fundTerms("community_fund_a", 2017, fundSideOutside, false)
	f.paidSource("Community Fund A Grant", "community_fund_a")
	f.txn(9001, 2026, -400, aidCategoryFinancialAssistance, "Community Fund A Grant", 100, 1001, 0, false)
	f.run(2026)

	rec := f.source("community fund a grant")
	rec.Set("payer", aidPayerNotAid)
	if err := f.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	s := f.run(2026)

	if got := f.rows(colAidPostings, 2026); len(got) != 1 || got[0].GetInt("transaction_cm_id") != 9001 {
		t.Fatalf("9001 must stay synced after its payer becomes not_aid, got %d postings", len(got))
	}
	if st := s.GetStats(); st.Deleted != 0 {
		t.Errorf("nothing may be swept, got %+v", st)
	}
}

// Who pays follows the line's EFFECTIVE description: a staff reclassification (source_key_override) moves the line
// to the target description's payer, so the sync reads the target's who-pays decision and its fund's families, never
// the line's own description's (a review finding carried to who-pays PR 4).
func TestAidPostingsSyncReadsWhoPaysFromTheReclassifiedDescription(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.fundTerms("community_fund_a", 2017, fundSideOutside, false, programFamilySummer)
	f.fundTerms("community_fund_b", 2017, fundSideOutside, false, "family_camp")
	f.paidSource("Undecided Outside Grant", "")
	f.paidSource("Community Fund A Grant", "community_fund_a")
	f.paidSource("Community Fund B Grant", "community_fund_b")
	f.txn(9001, 2026, -300, aidCategoryFinancialAssistance, "Undecided Outside Grant", 100, 1001, 0, false)
	f.txn(9002, 2026, -400, aidCategoryFinancialAssistance, "Community Fund A Grant", 100, 1001, 0, false)
	for _, txn := range []int{9001, 9002} {
		saveRecord(t, f.app, colAidOverrides, map[string]any{"year": 2026, "transaction_cm_id": txn,
			"source_key_override": "community fund b grant", "source": aidOverrideSourceStaff})
	}

	f.run(2026)

	p := f.posting(9001)
	if p.GetString("effective_source_key") != "community fund b grant" ||
		slices.Contains(aidJSON(t, p, "flags"), aidFlagUnclassifiedSource) {
		t.Errorf("a line reclassified to a decided description is not undecided: %v", p.FieldsData())
	}
	// Fund A pays for summer, fund B for family camp: the summer camper's line reads B's families, so it mismatches.
	if q := f.posting(9002); !slices.Contains(aidJSON(t, q, "flags"), aidFlagImpliedProgramMismatch) {
		t.Errorf("a line reclassified to fund B must be checked against B's families, not A's: %v", q.FieldsData())
	}
}
