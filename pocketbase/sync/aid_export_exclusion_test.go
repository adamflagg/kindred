package sync

import (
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
	configs := append(GetReadableYearExports(), GetReadableGlobalExports()...)
	if len(configs) == 0 {
		t.Fatal("no export configs found; this test would prove nothing")
	}
	const banned = "financial_transactions"
	for _, cfg := range configs {
		if cfg.Collection == banned {
			t.Errorf("sheet %q exports %s; it must never reach Sheets", cfg.SheetName, banned)
		}
		for _, col := range cfg.Columns {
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
		if name == "Financial Transactions" {
			t.Errorf("year export sheet names still list %q", name)
		}
	}
}
