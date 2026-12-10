package sync

import (
	"context"
	"errors"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// TestAidCollectionsAreNeverExportedToSheets: no aid_ collection reaches a
// Google Sheet -- not as a tab, and not as a lookup a column resolves through
// (campership spec §14.3). The Exports folder's audience is deliberately wider
// than finance (workbook_manager.go), so a family's aid there would be a leak.
// Matched by prefix so an aid_ table a later sub-project adds is covered.
func TestAidCollectionsAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	configs := append(GetReadableYearExports(), GetReadableGlobalExports()...)
	if len(configs) == 0 {
		t.Fatal("no export configs found; this test would prove nothing")
	}
	isAid := func(name string) bool { return strings.HasPrefix(strings.ToLower(name), "aid_") }
	for _, cfg := range configs {
		if isAid(cfg.Collection) {
			t.Errorf("sheet %q exports %s; aid_ collections must never reach Sheets", cfg.SheetName, cfg.Collection)
		}
		for _, col := range cfg.Columns {
			for _, ref := range []string{col.RelatedCol, col.IntermediateCol} {
				if isAid(ref) {
					t.Errorf("sheet %q column %q resolves through %s; aid_ collections must never reach Sheets",
						cfg.SheetName, col.Header, ref)
				}
			}
		}
	}
}

// TestFinancialTransactionsAreNeverExportedToSheets: the raw CampMinder ledger
// (every Financial Assistance and Family Incentive credit, by household and
// person) must not reach the Exports folder, whose audience is wider than the
// aid roles that guard it in Camperships (owner ruling 2026-12-10, CSTATE-MGL-G3).
// Neither a tab of its own nor a lookup a column resolves through.
func TestFinancialTransactionsAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	assertNeverExported(t, "financial_transactions", "Financial Transactions")
}

// TestFinancialAidApplicationsAreNeverExportedToSheets: the per-household aid
// applications (income, requested amounts, contact details) must not reach the
// Exports folder either (owner ruling 2026-12-10, completing kindred#2836's
// first half). Neither a tab nor a lookup a column resolves through.
func TestFinancialAidApplicationsAreNeverExportedToSheets(t *testing.T) {
	t.Parallel()
	assertNeverExported(t, "financial_aid_applications", "FA Applications")
}

func assertNeverExported(t *testing.T, banned, bannedSheet string) {
	t.Helper()
	configs := append(GetReadableYearExports(), GetReadableGlobalExports()...)
	if len(configs) == 0 {
		t.Fatal("no export configs found; this test would prove nothing")
	}
	for _, cfg := range configs {
		if cfg.Collection == banned {
			t.Errorf("sheet %q exports %s; it must never reach Sheets", cfg.SheetName, banned)
		}
		for i := range cfg.Columns {
			col := &cfg.Columns[i]
			for _, ref := range []string{col.RelatedCol, col.IntermediateCol} {
				if ref == banned {
					t.Errorf("sheet %q column %q resolves through %s; it must never reach Sheets",
						cfg.SheetName, col.Header, banned)
				}
			}
		}
	}
	if _, ok := GenerateDefaultConfig().Tables[banned]; ok {
		t.Errorf("GenerateDefaultConfig still lists %s; it must never reach Sheets", banned)
	}
	for _, name := range GetReadableYearExportSheetNames() {
		if name == bannedSheet {
			t.Errorf("year export sheet names still list %q", name)
		}
	}
}

// TestRetiredExportTabs pins the explicit list of tabs removed from existing
// workbooks. Exact names only: the delete must never be a pattern.
func TestRetiredExportTabs(t *testing.T) {
	t.Parallel()
	want := []string{"Financial Transactions", "FA Applications"}
	if len(retiredExportTabs) != len(want) {
		t.Fatalf("retiredExportTabs = %v, want %v", retiredExportTabs, want)
	}
	for i, name := range want {
		if retiredExportTabs[i] != name {
			t.Errorf("retiredExportTabs[%d] = %q, want %q", i, retiredExportTabs[i], name)
		}
	}
}

func TestDeleteRetiredTabs_DeletesOnlyListedTabs(t *testing.T) {
	t.Parallel()
	w := NewMockSheetsWriter()
	w.ExistingTabs = map[string]bool{
		"Financial Transactions": true, "FA Applications": true,
		"Attendees": true, "Financial Categories": true, "FA Applications 2": true, "Sheet1": true,
	}
	deleteRetiredTabs(context.Background(), w, "wb-1")
	got := append([]string(nil), w.DeletedSheets...)
	sort.Strings(got)
	want := []string{"FA Applications", "Financial Transactions"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("deleted %v, want exactly %v", got, want)
	}
	for _, keep := range []string{"Attendees", "Financial Categories", "FA Applications 2", "Sheet1"} {
		if !w.ExistingTabs[keep] {
			t.Errorf("tab %q was removed; only the retired list may be", keep)
		}
	}
}

func TestDeleteRetiredTabs_AbsentTabsAreANoOp(t *testing.T) {
	t.Parallel()
	w := NewMockSheetsWriter()
	w.ExistingTabs = map[string]bool{"Attendees": true}
	deleteRetiredTabs(context.Background(), w, "wb-1")
	if !w.ExistingTabs["Attendees"] || len(w.ExistingTabs) != 1 {
		t.Errorf("existing tabs changed: %v", w.ExistingTabs)
	}
}

func TestDeleteRetiredTabs_ErrorDoesNotAbortTheRest(t *testing.T) {
	t.Parallel()
	w := &failFirstDeleteWriter{MockSheetsWriter: NewMockSheetsWriter()}
	deleteRetiredTabs(context.Background(), w, "wb-1")
	if !reflect.DeepEqual(w.attempted, retiredExportTabs) {
		t.Fatalf("attempted %v after the first delete failed, want every retired tab %v", w.attempted, retiredExportTabs)
	}
}

// failFirstDeleteWriter records every delete it is asked for and fails the first.
type failFirstDeleteWriter struct {
	*MockSheetsWriter
	attempted []string
}

func (f *failFirstDeleteWriter) DeleteSheet(_ context.Context, _, tab string) error {
	f.attempted = append(f.attempted, tab)
	if len(f.attempted) == 1 {
		return errors.New("boom")
	}
	return nil
}

func TestDeleteRetiredTabs_NeverTouchesTheDefaultTab(t *testing.T) {
	t.Parallel()
	for _, name := range retiredExportTabs {
		if name == "Sheet1" {
			t.Fatal("the default Sheet1 is handled by its own deletion, not the retired list")
		}
	}
}
