package lodging

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/sync"
)

type bulkSaveKey struct{}

// bulkSaveContext marks a cabin or alias save that is one row of many (a
// roll-forward, the first load of the registry). refreshOnSave skips those:
// their after-save hooks all fire once the whole write has committed, and each
// would refresh every list again. Whoever saves with it calls
// refreshNameMeanings once, after the OUTER commit.
func bulkSaveContext() context.Context {
	return context.WithValue(context.Background(), bulkSaveKey{}, true)
}

func isBulkSave(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	v, _ := ctx.Value(bulkSaveKey{}).(bool)
	return v
}

// refreshOnSave keeps the lists of which typed name means which cabin
// (lodging_name_meanings) in step with a cabin or alias staff just saved,
// changed or deleted.
func refreshOnSave(e *core.RecordEvent) error {
	if !isBulkSave(e.Context) {
		refreshNameMeanings(e.App)
	}
	return e.Next()
}

// refreshNameMeanings refreshes the synced seasons and every season that has a
// list. It only logs a failure: the save it follows is committed and stands,
// and the nightly lodging_assignments run repairs the lists.
func refreshNameMeanings(app core.App) {
	seasons, err := sync.SyncedSeasons(time.Now())
	if err != nil {
		// The seasons that already have a list are still refreshed.
		slog.Error("lodging: synced seasons unknown, refreshing only the stored cabin name lists", "error", err)
	}
	if _, err := sync.RefreshNameMeanings(app, seasons); err != nil {
		slog.Error("lodging: the cabin name lists were not refreshed; the nightly run repairs them", "error", err)
	}
}

// nameMeaningsHandler answers a preview or a fill of one season's list.
func nameMeaningsHandler(
	run func(core.App, int) (sync.NameMeaningsResult, error),
) func(*core.RequestEvent) error {
	return func(re *core.RequestEvent) error {
		year, err := begunSeason(re)
		if err != nil {
			return re.JSON(http.StatusBadRequest, map[string]string{jsonErrorKey: err.Error()})
		}
		result, err := run(re.App, year)
		if err != nil {
			return re.JSON(http.StatusInternalServerError, map[string]string{jsonErrorKey: err.Error()})
		}
		return re.JSON(http.StatusOK, result)
	}
}

// begunSeason reads ?year= and refuses a season the sync does not cover or that
// has not begun: a season that has a list is refreshed from then on, so a typo
// would keep one alive.
func begunSeason(re *core.RequestEvent) (int, error) {
	year, err := seasonYear(re, "year")
	if err != nil {
		return 0, err
	}
	primary, err := sync.PrimarySeason(time.Now())
	if err != nil {
		return 0, fmt.Errorf("the current season is unknown: %w", err)
	}
	if !sync.ValidSyncYear(year) {
		return 0, fmt.Errorf("%d is not a season the sync covers", year)
	}
	if year > primary {
		return 0, fmt.Errorf("%d has not begun: the current season is %d", year, primary)
	}
	return year, nil
}
