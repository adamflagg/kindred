package sync

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/camp/kindred/pocketbase/fastapi"
)

// carrySessionNamesPath gives a new season's sessions the short and tiny names of the sessions they continue
// (bunking/session_names.py). FastAPI does it because Session Lineage, which says what a session continues, is there.
const carrySessionNamesPath = "/api/internal/session-names/carry"

// firstCarriedNamesSeason is the first season whose sessions take names (LAST_RULE_SEASON in
// bunking/session_name_rule.py is the one before). FastAPI carries nothing into an earlier one, so it is not asked:
// its being down would fail a sync that lost nothing.
const firstCarriedNamesSeason = 2028

var carrySessionNamesClient = &http.Client{Timeout: time.Minute}

// CarrySessionNames is SessionsSync.CarryNames at every production construction site.
func CarrySessionNames(ctx context.Context, year int) error {
	return postCarrySessionNames(ctx, getAPIURL(), year)
}

func postCarrySessionNames(ctx context.Context, apiURL string, year int) error {
	if year < firstCarriedNamesSeason {
		return nil
	}
	url := fmt.Sprintf("%s%s?year=%d", apiURL, carrySessionNamesPath, year)
	req, err := fastapi.NewInternalRequest(ctx, http.MethodPost, url, http.NoBody)
	if err != nil {
		return fmt.Errorf("building the session names request: %w", err)
	}
	resp, err := carrySessionNamesClient.Do(req)
	if err != nil {
		return fmt.Errorf("carrying session names: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("carrying session names returned %d", resp.StatusCode)
	}
	return nil
}

// carryNames runs after the sessions are stored. A failure does not fail the sync, which did store them, but it is
// counted, so the run shows it; the next run tries again.
func (s *SessionsSync) carryNames(ctx context.Context, year int) {
	if s.CarryNames == nil || s.DryRun {
		return
	}
	if err := s.CarryNames(ctx, year); err != nil {
		s.Stats.Errors++
		slog.Error("New sessions did not take last season's short names", "year", year, "error", err)
	}
}
