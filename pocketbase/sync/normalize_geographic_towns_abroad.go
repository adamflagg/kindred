package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/camp/kindred/pocketbase/fastapi"
)

// The place list has US towns only, so a town abroad gets its spot on the map from OpenStreetMap, once. Which towns
// are asked for, and what goes out, is in api/services/geo_service.py (find_towns_abroad).

const townsAbroadPath = "/api/internal/towns-abroad"

// townsAbroadClient waits longer than geoNormalizeClient: the lookup takes a second or more per town, 50 at most.
var townsAbroadClient = &http.Client{Timeout: 10 * time.Minute}

type townsAbroadResponse struct {
	Asked    int `json:"asked"`
	Found    int `json:"found"`
	NoAnswer int `json:"no_answer"`
	Waiting  int `json:"waiting"`
}

// findTownsAbroad has the spots of the season's new towns abroad looked up, from the mappings just stored. Only a
// synced season's: the replay of a closed one asks nobody. A failure is logged and fails nothing, since the names are
// stored by now and the next night tries again.
func (n *NormalizeGeographicSync) findTownsAbroad(ctx context.Context, year int) {
	synced, err := SyncedSeasons(nowFn())
	if err != nil {
		slog.Error("Towns abroad not looked up", "year", year, "error", err)
		return
	}
	if !slices.Contains(synced, year) {
		return
	}
	done, err := callTownsAbroadAPI(ctx, n.apiBaseURL(), year)
	if err != nil {
		slog.Error("Towns abroad not looked up", "year", year, "error", err)
		return
	}
	slog.Info("Looked up towns abroad",
		"year", year, "asked", done.Asked, "found", done.Found, "no_answer", done.NoAnswer, "waiting", done.Waiting)
}

func callTownsAbroadAPI(ctx context.Context, apiURL string, year int) (*townsAbroadResponse, error) {
	endpoint := apiURL + townsAbroadPath + "?year=" + strconv.Itoa(year)
	req, err := fastapi.NewInternalRequest(ctx, http.MethodPost, endpoint, http.NoBody)
	if err != nil {
		return nil, fmt.Errorf("building request to %s: %w", endpoint, err)
	}
	resp, err := townsAbroadClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("calling %s: %w", endpoint, err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("reading response: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s returned %d: %s", endpoint, resp.StatusCode, string(body))
	}
	var done townsAbroadResponse
	if err := json.Unmarshal(body, &done); err != nil {
		return nil, fmt.Errorf("parsing response of %s: %w", endpoint, err)
	}
	return &done, nil
}
