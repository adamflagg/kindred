// Package fastapi is how PocketBase's Go code reaches the FastAPI service.
//
// In production the two run in separate containers on the `kindred-internal`
// network, and FastAPI is at API_URL (http://api:8000, set in both
// docker-compose files). In a worktree, scripts/worktree/new.sh writes API_URL
// with that worktree's own port. With neither, it is the dev default
// 127.0.0.1:8000, which is where scripts/start_dev.sh starts uvicorn.
package fastapi

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"time"
)

// devBaseURL is FastAPI's address when API_URL is unset: scripts/start_dev.sh.
const devBaseURL = "http://127.0.0.1:8000"

// cacheInvalidatePath is FastAPI's server-cache invalidate endpoint
// (api/routers/internal.py). It is under /api/internal/, which the auth
// middleware guards with the shared secret (NewInternalRequest) and Caddy
// blocks at the edge; PocketBase's callers carry no user. The public
// /api/metrics/cache/invalidate requires registration.manage (admins pass).
const cacheInvalidatePath = "/api/internal/metrics/cache/invalidate"

// InvalidateTimeout bounds one invalidate call. The endpoint only clears
// in-memory caches and schedules a background warm, so it answers in
// milliseconds; anything slower is an API that is down or wedged. Exported
// because a finished sync now waits on this call before it publishes, and the
// sync layer's own bound is derived from it.
const InvalidateTimeout = 5 * time.Second

// InternalSecretHeader carries the shared secret FastAPI's auth middleware checks on every
// /api/internal/* route. The value is INTERNAL_API_SECRET, held by this container and the API's only.
const InternalSecretHeader = "X-Kindred-Internal-Secret"

// NewInternalRequest builds a request to one of FastAPI's /api/internal routes, carrying the
// shared secret from INTERNAL_API_SECRET (read per call). With none set it sends no header and
// FastAPI refuses the call (503). Every caller of an internal route builds its request here.
func NewInternalRequest(ctx context.Context, method, target string, body io.Reader) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err != nil {
		return nil, fmt.Errorf("building internal request: %w", err)
	}
	if secret := os.Getenv("INTERNAL_API_SECRET"); secret != "" {
		req.Header.Set(InternalSecretHeader, secret)
	}
	return req, nil
}

// BaseURL returns FastAPI's base URL: API_URL when set, the dev default otherwise.
func BaseURL() string {
	if u := os.Getenv("API_URL"); u != "" {
		return u
	}
	return devBaseURL
}

// InvalidateCaches asks FastAPI to clear its server caches after `syncType`
// finished, so it clears only what that job could have changed (the metrics
// response cache, the lodging year cache and the social graph cache, each when
// the job writes a table it reads -- api/constants/sync_job_writes.py). An empty
// syncType sends no parameter, which FastAPI treats as "clear everything".
//
// Returns an error for the caller to log. Callers treat it as best-effort:
// every cache still expires on its own TTL.
func InvalidateCaches(ctx context.Context, baseURL, syncType string) error {
	return invalidateCaches(ctx, &http.Client{Timeout: InvalidateTimeout}, baseURL, syncType)
}

func invalidateCaches(ctx context.Context, client *http.Client, baseURL, syncType string) error {
	endpoint := baseURL + cacheInvalidatePath
	if syncType != "" {
		endpoint += "?" + url.Values{"sync_type": {syncType}}.Encode()
	}
	req, err := NewInternalRequest(ctx, http.MethodPost, endpoint, http.NoBody)
	if err != nil {
		return fmt.Errorf("building cache-invalidate request: %w", err)
	}
	// G704 (SSRF): baseURL is API_URL, an operator-set env var, or the fixed
	// dev default; syncType is a registered job id and is query-encoded.
	// Nothing request-derived reaches the URL.
	resp, err := client.Do(req) //nolint:gosec // see G704 note above
	if err != nil {
		return fmt.Errorf("calling %s: %w", cacheInvalidatePath, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s returned %d", cacheInvalidatePath, resp.StatusCode)
	}
	return nil
}
