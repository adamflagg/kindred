// Package campminder provides a client for interacting with the CampMinder API
package campminder

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	baseURL = "https://api.campminder.com"

	// maxRequestRetries caps retries on HTTP 429 responses for regular requests
	// (makeRequestWithURL), auth requests (authenticateAtURL), and every
	// makeRequest/makeRequestWithTimeout call (doRequest). makeRequestNoRetry does not
	// retry a 429 -- its callers own that retry -- though a GET's transport failure is still
	// retried (sendWithRetry).
	maxRequestRetries = 10

	// rateLimitBaseBackoff is makeRequest's first wait after a 429 whose body carries no
	// "Try again in N seconds" hint; each further unhinted 429 doubles it.
	rateLimitBaseBackoff = 5 * time.Second
	// rateLimitMaxBackoff caps an unhinted wait in makeRequest. A hinted wait is honored as
	// given, up to rateLimitMaxHintedWait, in every retry loop (rateLimitWaitFor for makeRequest,
	// parseRateLimitSecondsFor for authenticateAtURL and makeRequestWithURL); jitterWait
	// then stretches it by up to rateLimitJitterFraction, so a clamped wait sleeps up to 6m.
	rateLimitMaxBackoff = 60 * time.Second
	// rateLimitMaxHintedWait caps a hinted wait so a malformed or absurd CampMinder hint
	// (e.g. "Try again in 999999 seconds") can't sleep for days. Deliberately larger than
	// rateLimitMaxBackoff so a genuine long hint (e.g. 90s) is still honored in full instead
	// of being truncated into an immediate re-429.
	rateLimitMaxHintedWait = 5 * time.Minute

	// CampMinder query-parameter names, repeated across nearly every request
	// this client makes. Named so a typo becomes a compile-time reference
	// error instead of a silently-wrong wire request (#2665).
	paramClientID   = "clientid"
	paramSeasonID   = "seasonid"
	paramPageNumber = "pagenumber"
	paramPageSize   = "pagesize"

	// paramValueTrue is the CampMinder wire convention for a boolean-true
	// query value (e.g. "includecamperdetails=true", "orderascending=true").
	paramValueTrue = "true"

	// requestTimeout is the client's deadline for one request, headers and body. It was 30 s
	// until 2026-12: the persons sync then failed on most mornings when one GetPersons batch
	// (500 people with relatives and households) took longer ("Client.Timeout exceeded while
	// awaiting headers"). A call that needs longer sets its own (transactionDetailsTimeout).
	requestTimeout = 60 * time.Second

	// transportAttempts is how many times a GET is sent when it fails before any answer: a
	// client timeout, a reset or refused connection, a body cut off mid-read (sendWithRetry).
	transportAttempts = 3
)

// transportRetryWaits are the waits before the second and third transport attempts. Worst
// case for one read that fails every time: 3 x requestTimeout + 8 s = 188 s, against 30 s
// before the retry.
var transportRetryWaits = [transportAttempts - 1]time.Duration{2 * time.Second, 6 * time.Second}

// sleepFn is the sleep function used by the doRequest and makeRequestWithURL 429 retry
// loops. Override in tests to skip real delays. The auth loop waits via sleepCtxFn instead.
var sleepFn = time.Sleep

// sleepCtxFn is the context-aware wait used by the auth retry loop and the transport retry: it returns early with
// ctx.Err() when the caller's context ends. Override in tests to skip real delays or record
// waits.
var sleepCtxFn = func(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// jitterFn is the random source for rate-limit wait jitter, a value in [0, 1). Override in tests
// to make waits exact.
var jitterFn = rand.Float64

// rateLimitJitterFraction is the most a rate-limit wait is stretched, after its clamp: waiters
// that were limited in the same window must not all wake on the same second and compete for the
// next one. It applies to every wait in the auth and pre-built-URL loops (their unhinted 60s
// included) and to makeRequest's hinted waits; makeRequest's unhinted ladder is unjittered.
const rateLimitJitterFraction = 0.2

// jitterWait stretches d by 0-20 %.
func jitterWait(d time.Duration) time.Duration {
	return d + time.Duration(float64(d)*rateLimitJitterFraction*jitterFn())
}

// retryAfterSeconds reads the Retry-After header as whole seconds (the HTTP-date form is not
// used by CampMinder's gateway and is ignored).
func retryAfterSeconds(h http.Header) (int, bool) {
	if h == nil {
		return 0, false
	}
	n, err := strconv.Atoi(strings.TrimSpace(h.Get("Retry-After")))
	if err != nil || n <= 0 {
		return 0, false
	}
	return n, true
}

// Client wraps CampMinder API interactions
type Client struct {
	apiKey          string
	subscriptionKey string
	clientID        string
	seasonID        int
	httpClient      *http.Client

	// tokenMu guards accessToken, tokenExpiry, and tokenRefreshing.
	// The mutex is NOT held during network I/O; callers read needed values,
	// release, do HTTP, then re-acquire to write results. tokenRefreshing
	// prevents redundant concurrent refreshes: only the goroutine that sets it
	// to true performs the actual HTTP call; others see the updated token after
	// the lock is re-acquired. The current call paths are single-goroutine,
	// but the orchestrator's baseClient + CloneWithYear pattern makes a future
	// concurrent refresh plausible; this mutex is defensive.
	tokenMu         sync.Mutex
	tokenRefreshing bool
	accessToken     string
	tokenExpiry     time.Time

	// authURL overrides the production auth endpoint. Non-empty only in tests.
	authURL string

	// apiBaseURL overrides baseURL for regular (non-auth) API requests (apiBase). Non-empty
	// only in tests.
	apiBaseURL string
}

// Config holds CampMinder configuration
type Config struct {
	APIKey   string
	ClientID string
	SeasonID int
}

// NewClient creates a new CampMinder client
func NewClient(cfg *Config) (*Client, error) {
	if cfg.APIKey == "" || cfg.ClientID == "" || cfg.SeasonID == 0 {
		return nil, fmt.Errorf("missing required CampMinder configuration")
	}

	// Get subscription key from environment
	subscriptionKey := os.Getenv("CAMPMINDER_PRIMARY_KEY")
	if subscriptionKey == "" {
		return nil, fmt.Errorf("CAMPMINDER_PRIMARY_KEY not set in environment")
	}

	client := &Client{
		apiKey:          cfg.APIKey,
		subscriptionKey: subscriptionKey,
		clientID:        cfg.ClientID,
		seasonID:        cfg.SeasonID,
		httpClient:      &http.Client{Timeout: requestTimeout},
	}

	return client, nil
}

// authenticate gets a new JWT token from CampMinder.
// Delegates to authenticateAtURL using the production endpoint (or the
// test-injected override stored in c.authURL).
func (c *Client) authenticate(ctx context.Context) error {
	target := c.authURL
	if target == "" {
		target = fmt.Sprintf("%s/auth/apikey", baseURL)
	}
	return c.authenticateAtURL(ctx, target)
}

// authenticateAtURL gets a new JWT token from the given auth URL.
// Retries on HTTP 429 up to maxRequestRetries times (matching the cap used by
// makeRequestWithURL). Unbounded recursion on 429 is fixed here (#1078).
func (c *Client) authenticateAtURL(ctx context.Context, authURL string) error {
	slog.Debug("CampMinder authenticating", "clientID", c.clientID)

	// Use the subscription key captured at client construction time (#1136).
	// NewClient already validates this is non-empty, so no re-check needed here.
	primaryKey := c.subscriptionKey

	for attempt := range maxRequestRetries + 1 {
		req, err := http.NewRequestWithContext(ctx, "GET", authURL, http.NoBody)
		if err != nil {
			return fmt.Errorf("create auth request: %w", err)
		}

		// Set headers as per Python implementation
		req.Header.Set("Authorization", c.apiKey) // API key without Bearer prefix
		req.Header.Set("Ocp-Apim-Subscription-Key", primaryKey)
		req.Header.Set("X-Request-ID", fmt.Sprintf("AUTH-%d", time.Now().Unix()))

		resp, err := c.httpClient.Do(req)
		if err != nil {
			return fmt.Errorf("auth request failed: %w", err)
		}

		if resp.StatusCode != http.StatusOK {
			body, _ := io.ReadAll(resp.Body)
			_ = resp.Body.Close()

			// Handle rate limiting — sleep and retry, capped at maxRequestRetries.
			if resp.StatusCode == http.StatusTooManyRequests {
				// Cap exhausted on this attempt: return the sentinel error so
				// callers can distinguish "rate-limited too many times" from a
				// generic auth failure.
				if attempt == maxRequestRetries {
					return fmt.Errorf("auth rate limit exceeded after %d retries", maxRequestRetries)
				}
				waitTime := jitterWait(time.Duration(c.parseRateLimitSecondsFor(string(body), resp.Header)) * time.Second)
				slog.Warn("CampMinder rate limited during auth",
					"wait_seconds", waitTime.Seconds(),
					"attempt", attempt+1,
					"max_retries", maxRequestRetries,
				)
				// Context-aware: a caller whose ctx ends must not sit out the wait.
				if err := sleepCtxFn(ctx, waitTime); err != nil {
					return fmt.Errorf("auth retry wait interrupted: %w", err)
				}
				continue
			}

			return fmt.Errorf("auth failed with status %d: %s", resp.StatusCode, string(body))
		}

		slog.Debug("CampMinder authentication successful")

		var authResp struct {
			Token string `json:"Token"` // Capital T as per Python response
		}

		if err := json.NewDecoder(resp.Body).Decode(&authResp); err != nil {
			_ = resp.Body.Close()
			return fmt.Errorf("decode auth response: %w", err)
		}
		_ = resp.Body.Close()

		// Parse token expiry from JWT before acquiring the lock so we don't
		// hold the mutex across any non-trivial computation.
		var expiry time.Time
		parts := strings.Split(authResp.Token, ".")
		if len(parts) == 3 {
			// Decode payload (base64)
			payload := parts[1]
			// Add padding if needed
			if m := len(payload) % 4; m != 0 {
				payload += strings.Repeat("=", 4-m)
			}

			if decoded, err := base64.StdEncoding.DecodeString(payload); err == nil {
				var claims map[string]any
				if err := json.Unmarshal(decoded, &claims); err == nil {
					if exp, ok := claims["exp"].(float64); ok {
						expiry = time.Unix(int64(exp), 0)
					} else {
						expiry = time.Now().Add(time.Hour)
					}
				} else {
					expiry = time.Now().Add(time.Hour)
				}
			} else {
				expiry = time.Now().Add(time.Hour)
			}
		} else {
			expiry = time.Now().Add(time.Hour)
		}

		// Acquire the mutex only to write the token fields.
		c.tokenMu.Lock()
		c.accessToken = authResp.Token
		c.tokenExpiry = expiry
		c.tokenMu.Unlock()

		return nil
	}

	// The loop covers attempts 0..maxRequestRetries (maxRequestRetries+1 total).
	// The cap-exceeded sentinel is returned inside the loop on attempt==maxRequestRetries,
	// so this line is only reached if maxRequestRetries+1 is somehow zero (impossible).
	return fmt.Errorf("auth rate limit exceeded after %d retries", maxRequestRetries)
}

// ensureAuthenticated ensures we have a valid token.
//
// Locking strategy: the mutex is acquired to read and update the token fields
// and the tokenRefreshing flag. It is NOT held during the network call.
//
//   - If the token is valid → fast return (no network).
//   - If a refresh is already in progress (tokenRefreshing == true) → spin-wait
//     until the refreshing goroutine clears the flag, then re-check the token.
//     A waiter whose ctx ends gives up with an error wrapping ctx.Err().
//   - If no refresh is in progress → set the flag, release the lock, do the
//     HTTP call, re-acquire the lock to write the result, clear the flag.
//
// This prevents redundant concurrent refreshes without holding the mutex across
// network I/O.
func (c *Client) ensureAuthenticated(ctx context.Context) error {
	for {
		c.tokenMu.Lock()
		if c.accessToken != "" && time.Now().Before(c.tokenExpiry.Add(-5*time.Minute)) {
			// Token is valid — fast path.
			c.tokenMu.Unlock()
			return nil
		}
		if c.tokenRefreshing {
			// Another goroutine is already refreshing; release and yield.
			c.tokenMu.Unlock()
			// A caller whose ctx has ended must not wait on someone else's refresh.
			if err := ctx.Err(); err != nil {
				return fmt.Errorf("waiting for token refresh: %w", err)
			}
			// Brief yield so we don't spin-burn CPU; runtime.Gosched() is
			// sufficient — we are not doing real-time work here.
			time.Sleep(time.Millisecond)
			continue
		}
		// We are the goroutine responsible for refreshing.
		c.tokenRefreshing = true
		c.tokenMu.Unlock()
		break
	}

	// Perform the refresh without holding the lock.
	err := c.authenticate(ctx)

	// Clear the refreshing flag regardless of success/failure so waiters can proceed.
	c.tokenMu.Lock()
	c.tokenRefreshing = false
	c.tokenMu.Unlock()

	return err
}

// makeRequestWithURL makes an authenticated API request with a pre-built URL, bound to ctx.
// It retries HTTP 429 up to maxRequestRetries times, and a GET's transport failure as
// sendWithRetry does. ctx ends the call at its next request or transport-retry wait; a 429 wait
// (sleepFn) is not cut short, so a cancelled caller returns once that wait is over.
func (c *Client) makeRequestWithURL(ctx context.Context, method, fullURL string) ([]byte, error) {
	for retryCount := 0; ; retryCount++ {
		if err := c.ensureAuthenticated(ctx); err != nil {
			return nil, fmt.Errorf("authentication failed: %w", err)
		}

		ans, err := c.sendWithRetry(ctx, c.httpClient, method, func() (*http.Request, error) {
			req, reqErr := http.NewRequestWithContext(ctx, method, fullURL, http.NoBody)
			if reqErr != nil {
				return nil, fmt.Errorf("create request: %w", reqErr)
			}
			req.Header.Set("Authorization", fmt.Sprintf("Bearer %s", c.accessToken))
			req.Header.Set("Accept", "application/json")
			// Use the subscription key captured at client construction time (#1136).
			req.Header.Set("Ocp-Apim-Subscription-Key", c.subscriptionKey)
			return req, nil
		})
		if err != nil {
			return nil, err
		}

		// Handle rate limiting
		if ans.status == http.StatusTooManyRequests && retryCount < maxRequestRetries {
			// hint+5 (clamped at rateLimitMaxHintedWait), else Retry-After+5, else 60; then jittered.
			waitTime := jitterWait(time.Duration(c.parseRateLimitSecondsFor(string(ans.body), ans.header)) * time.Second)
			slog.Warn("CampMinder rate limited",
				"wait_seconds", waitTime.Seconds(),
				"retry", retryCount+1,
				"max_retries", maxRequestRetries,
			)
			sleepFn(waitTime)
			continue
		}

		if ans.status != http.StatusOK {
			return nil, fmt.Errorf("API error %d: %s", ans.status, string(ans.body))
		}

		return ans.body, nil
	}
}

// answer is one HTTP response, read in full and closed.
type answer struct {
	status int
	header http.Header
	body   []byte
}

// sendWithRetry sends the request newReq builds and reads its body. A GET that fails before
// any answer -- a client timeout, a reset connection, a body cut off mid-read -- is sent
// again, up to transportAttempts in all, after transportRetryWaits; a GET is idempotent, so a
// second send is safe. A write is sent once. A caller whose ctx has ended is not retried, and
// a wait cut short by ctx returns the request's error with ctx's. An HTTP status, 429 or 500
// included, is an answer and is returned to the caller as is.
func (c *Client) sendWithRetry(
	ctx context.Context, hc *http.Client, method string, newReq func() (*http.Request, error),
) (answer, error) {
	for attempt := 1; ; attempt++ {
		req, err := newReq()
		if err != nil {
			return answer{}, err
		}
		ans, err := send(hc, req)
		if err == nil {
			return ans, nil
		}
		if method != http.MethodGet || attempt >= transportAttempts || ctx.Err() != nil {
			return answer{}, err
		}
		wait := transportRetryWaits[attempt-1]
		slog.Warn("CampMinder request failed, retrying",
			"path", req.URL.Path, "attempt", attempt, "max_attempts", transportAttempts,
			"wait", wait, "timeout", isTimeout(err))
		if waitErr := sleepCtxFn(ctx, wait); waitErr != nil {
			return answer{}, fmt.Errorf("%w (retry wait interrupted: %w)", err, waitErr)
		}
	}
}

// send makes one request and reads its whole body; a failure of either is a transport error.
func send(hc *http.Client, req *http.Request) (answer, error) {
	resp, err := hc.Do(req)
	if err != nil {
		return answer{}, fmt.Errorf("request failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return answer{}, fmt.Errorf("read response: %w", err)
	}
	return answer{status: resp.StatusCode, header: resp.Header, body: body}, nil
}

// isTimeout reports whether err is a timeout, for the retry log line.
func isTimeout(err error) bool {
	var ne net.Error
	return errors.As(err, &ne) && ne.Timeout()
}

// makeRequest makes an authenticated API request with the client's default timeout.
func (c *Client) makeRequest(method, endpoint string, params map[string]string) ([]byte, error) {
	return c.doRequest(context.Background(), c.httpClient, method, endpoint, params,
		requestPolicy{retry429: true, retryTransport: true})
}

// makeRequestNoRetry is makeRequest for a caller that owns the 429 retry itself: bound to ctx,
// and a 429 comes back at once as a *RateLimitError carrying the wait instead of being retried
// here. Only the custom-field-values fetches use it -- their syncs wrap each fetch in
// ratelimit.ExecuteWithRetry, and a 429 retry here too would nest the two loops. A GET's
// transport failure is still retried (sendWithRetry): ExecuteWithRetry retries only a
// *RateLimitError, so the two do not nest.
func (c *Client) makeRequestNoRetry(
	ctx context.Context, method, endpoint string, params map[string]string,
) ([]byte, error) {
	return c.doRequest(ctx, c.httpClient, method, endpoint, params, requestPolicy{retryTransport: true})
}

// makeRequestWithTimeout is makeRequest with its own deadline for this one call. The shallow
// copy shares the parent's Transport (and so its connection pool) and changes only Timeout,
// so one slow endpoint does not lengthen every other request's deadline. Its transport failure
// is not retried: a call that needs a long deadline is one whose timeout means the endpoint is
// truly slow, and each retry would cost that whole deadline again.
func (c *Client) makeRequestWithTimeout(
	method, endpoint string, params map[string]string, timeout time.Duration,
) ([]byte, error) {
	hc := *c.httpClient
	hc.Timeout = timeout
	return c.doRequest(context.Background(), &hc, method, endpoint, params, requestPolicy{retry429: true})
}

// requestPolicy is what doRequest retries.
type requestPolicy struct {
	// retry429 retries HTTP 429 here; without it the first 429 returns a *RateLimitError.
	retry429 bool
	// retryTransport retries a GET's transport failure (sendWithRetry).
	retryTransport bool
}

// doRequest sends one API request. With policy.retry429 it retries HTTP 429 up to
// maxRequestRetries times (rateLimitWait sets each wait); without it, the first 429 returns a
// *RateLimitError. With policy.retryTransport a GET's transport failure is retried too.
func (c *Client) doRequest(
	ctx context.Context, hc *http.Client, method, endpoint string, params map[string]string, policy requestPolicy,
) ([]byte, error) {
	fullURL := fmt.Sprintf("%s/%s", c.apiBase(), strings.TrimPrefix(endpoint, "/"))
	if len(params) > 0 && method == "GET" {
		values := url.Values{}
		for k, v := range params {
			values.Add(k, v)
		}
		fullURL = fmt.Sprintf("%s?%s", fullURL, values.Encode())
	}

	for attempt := 0; ; attempt++ {
		if err := c.ensureAuthenticated(ctx); err != nil {
			return nil, fmt.Errorf("authentication failed: %w", err)
		}
		newReq := func() (*http.Request, error) { return c.newAPIRequest(ctx, method, fullURL, params) }
		var ans answer
		var err error
		if policy.retryTransport {
			ans, err = c.sendWithRetry(ctx, hc, method, newReq)
		} else {
			var req *http.Request
			if req, err = newReq(); err == nil {
				ans, err = send(hc, req)
			}
		}
		if err != nil {
			return nil, err
		}
		body := ans.body

		if ans.status == http.StatusTooManyRequests {
			if !policy.retry429 {
				rle := &RateLimitError{Endpoint: endpoint, Wait: rateLimitWait(string(body), 0)}
				slog.Warn("CampMinder rate limited", "endpoint", endpoint, "wait", rle.Wait, "retry", "caller")
				return nil, rle
			}
			if attempt >= maxRequestRetries {
				return nil, fmt.Errorf("rate limit exceeded (429) after %d retries", maxRequestRetries)
			}
			wait := rateLimitWaitFor(string(body), ans.header, attempt)
			slog.Warn("CampMinder rate limited",
				"endpoint", endpoint, "wait", wait, "retry", attempt+1, "max_retries", maxRequestRetries)
			sleepFn(wait)
			continue
		}
		if ans.status >= 400 {
			return nil, fmt.Errorf("API error %d: %s", ans.status, string(body))
		}
		return body, nil
	}
}

// apiBase is the API root: production's, or the test-injected apiBaseURL.
func (c *Client) apiBase() string {
	if c.apiBaseURL != "" {
		return c.apiBaseURL
	}
	return baseURL
}

// newAPIRequest builds one attempt's request. A POST/PUT body is rebuilt on every attempt
// because a sent body has been consumed.
func (c *Client) newAPIRequest(
	ctx context.Context, method, fullURL string, params map[string]string,
) (*http.Request, error) {
	var req *http.Request
	var err error
	if method == "GET" {
		req, err = http.NewRequestWithContext(ctx, method, fullURL, http.NoBody)
	} else {
		jsonBody, _ := json.Marshal(params)
		req, err = http.NewRequestWithContext(ctx, method, fullURL, bytes.NewBuffer(jsonBody))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
		}
	}
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.accessToken)
	req.Header.Set("Ocp-Apim-Subscription-Key", c.subscriptionKey)
	return req, nil
}

// sessionsPageSize is the page size used by GetSessions and GetSessionGroups.
// Both methods loop across pages using TotalCount, so this bounds request
// count rather than capping the result set (see #2437).
const sessionsPageSize = 100

// emptyTooSoon is the error for a page that came back without rows before the end of its list, and nil
// for any other page. Taken for the end, such a page would make the rows on it look gone, and the sync
// deletes or retires what is gone. count is the list's length as CampMinder gives it on every page, one
// past the end included.
//
// The link to a next page can't tell: CampMinder also sends one with a full page that is the last. Nor
// can the count of GetBunks, which is not the number of bunks.
func emptyTooSoon(page, pageSize, rows, count int) error {
	before := (page - 1) * pageSize // the most rows the earlier pages held
	noCount := page > 1 && count == 0
	if rows > 0 || (count <= before && !noCount) {
		return nil
	}
	return fmt.Errorf("page %d came back empty before the end of the list (CampMinder's count: %d)", page, count)
}

// GetSessions retrieves all sessions for the configured season, paginating
// as needed so that a TotalCount beyond one page is never silently dropped
// (#2437).
//
//nolint:dupl // Similar pattern to GetSessionGroups, intentional for different endpoints
func (c *Client) GetSessions() ([]map[string]any, error) {
	var all []map[string]any

	for page := 1; ; page++ {
		params := map[string]string{
			paramClientID:   c.clientID,
			paramSeasonID:   strconv.Itoa(c.seasonID),
			paramPageNumber: strconv.Itoa(page),
			paramPageSize:   strconv.Itoa(sessionsPageSize),
		}

		body, err := c.makeRequest("GET", "sessions", params)
		if err != nil {
			return nil, err
		}

		var response struct {
			TotalCount int              `json:"TotalCount"`
			Results    []map[string]any `json:"Results"`
		}

		if err := json.Unmarshal(body, &response); err != nil {
			return nil, fmt.Errorf("decode sessions response: %w", err)
		}
		if err := emptyTooSoon(page, sessionsPageSize, len(response.Results), response.TotalCount); err != nil {
			return nil, fmt.Errorf("sessions: %w", err)
		}

		all = append(all, response.Results...)

		if len(response.Results) == 0 || len(all) >= response.TotalCount {
			break
		}
	}

	return all, nil
}

// GetAttendeesPage retrieves attendees with pagination
func (c *Client) GetAttendeesPage(page, pageSize int) (results []map[string]any, hasMore bool, err error) {
	params := map[string]string{
		paramClientID:   c.clientID,
		paramSeasonID:   strconv.Itoa(c.seasonID),
		paramPageNumber: strconv.Itoa(page),
		paramPageSize:   strconv.Itoa(pageSize),
	}

	body, err := c.makeRequest("GET", "sessions/attendees", params)
	if err != nil {
		return nil, false, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Next       *string          `json:"Next"`
		Results    []map[string]any `json:"Results"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, false, fmt.Errorf("decode attendees response: %w", err)
	}
	if err := emptyTooSoon(page, pageSize, len(response.Results), response.TotalCount); err != nil {
		return nil, false, err
	}

	hasMore = response.Next != nil && *response.Next != ""
	return response.Results, hasMore, nil
}

// FewestPeopleNeverAllGone is the shortest list of people for which an answer with nobody in it is a
// failed request. CampMinder leaves out a person it no longer has, so a few people can really all be
// gone, at most a family whose records were merged or deleted together. Ten is above a family, and
// far under the parts a long list is cut into (long_lists.go).
const FewestPeopleNeverAllGone = 10

// GetPersons retrieves person records by IDs, in several requests when the list is too long for one
// (long_lists.go). An error means no records at all: a part that failed is never left out of the
// answer. A part that names FewestPeopleNeverAllGone people or more and brings nobody has failed too.
func (c *Client) GetPersons(ctx context.Context, personIDs []int) ([]map[string]any, error) {
	params := url.Values{}
	params.Set(paramClientID, c.clientID)
	params.Set(paramSeasonID, strconv.Itoa(c.seasonID))
	for _, include := range []string{
		"includecamperdetails", "includecontactdetails", "includerelatives",
		"includefamilypersons", "includehouseholddetails", "includetags",
	} {
		params.Set(include, paramValueTrue)
	}

	const idParam = "id"
	var people []map[string]any
	requests := c.listRequests("persons", params, newIDList(idParam, personIDs))
	for i, request := range requests {
		// One page: a person is one row, so the page is as long as the list.
		body, err := c.getListPage(ctx, "persons", request, 1, len(request[idParam]))
		if err != nil {
			return nil, fmt.Errorf("persons request %d of %d: %w", i+1, len(requests), err)
		}

		var response struct {
			TotalCount int              `json:"TotalCount"`
			Results    []map[string]any `json:"Results"`
		}
		if err := json.Unmarshal(body, &response); err != nil {
			return nil, fmt.Errorf("decode persons response: %w", err)
		}
		if asked := len(request[idParam]); len(response.Results) == 0 && asked >= FewestPeopleNeverAllGone {
			return nil, fmt.Errorf("persons request %d of %d: CampMinder was asked for %d people and answered with nobody",
				i+1, len(requests), asked)
		}
		people = append(people, response.Results...)
	}
	return people, nil
}

// GetPersonsPage retrieves all persons with pagination (no seasonid for latest data)
func (c *Client) GetPersonsPage(page, pageSize int) (results []map[string]any, hasMore bool, err error) {
	params := map[string]string{
		paramClientID:             c.clientID,
		paramPageNumber:           strconv.Itoa(page),
		paramPageSize:             strconv.Itoa(pageSize),
		"includecamperdetails":    paramValueTrue,
		"includecontactdetails":   paramValueTrue,
		"includerelatives":        paramValueTrue,
		"includefamilypersons":    paramValueTrue,
		"includehouseholddetails": paramValueTrue,
		"includetags":             paramValueTrue,
		// No seasonid - gets latest data
	}

	body, err := c.makeRequest("GET", "persons", params)
	if err != nil {
		return nil, false, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Next       *string          `json:"Next"`
		Results    []map[string]any `json:"Results"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, false, fmt.Errorf("decode persons response: %w", err)
	}

	hasMore = response.Next != nil && *response.Next != ""
	return response.Results, hasMore, nil
}

// GetSeasonID returns the configured season ID
func (c *Client) GetSeasonID() int {
	return c.seasonID
}

// GetClientID returns the configured client ID
func (c *Client) GetClientID() string {
	return c.clientID
}

// GetBunks retrieves all bunks for the configured season
func (c *Client) GetBunks() ([]map[string]any, error) {
	params := map[string]string{
		paramClientID:    c.clientID,
		paramSeasonID:    strconv.Itoa(c.seasonID),
		paramPageNumber:  "1",
		paramPageSize:    "500",
		"orderby":        "Name",
		"orderascending": paramValueTrue,
	}

	body, err := c.makeRequest("GET", "bunks", params)
	if err != nil {
		return nil, err
	}

	var response struct {
		Results []map[string]any `json:"Results"`
		Count   int              `json:"count"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode bunks response: %w", err)
	}

	return response.Results, nil
}

// GetBunkPlansPage retrieves a page of bunk plans
func (c *Client) GetBunkPlansPage(page, pageSize int) (results []map[string]any, hasMore bool, err error) {
	params := map[string]string{
		paramClientID:    c.clientID,
		paramSeasonID:    strconv.Itoa(c.seasonID),
		paramPageNumber:  strconv.Itoa(page),
		paramPageSize:    strconv.Itoa(pageSize),
		"orderascending": paramValueTrue,
	}

	body, err := c.makeRequest("GET", "bunks/plans", params)
	if err != nil {
		return nil, false, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
		Next       *string          `json:"next"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, false, fmt.Errorf("decode bunk plans response: %w", err)
	}
	if err := emptyTooSoon(page, pageSize, len(response.Results), response.TotalCount); err != nil {
		return nil, false, err
	}

	hasMore = response.Next != nil && *response.Next != ""
	return response.Results, hasMore, nil
}

// GetBunkAssignments retrieves every bunk assignment of the given bunk plans in the given bunks: all
// pages, of several requests when the two lists are too long for one (long_lists.go). An error means no
// assignments at all: a part or page that failed, or came back empty too soon, is never left out of the
// answer.
func (c *Client) GetBunkAssignments(
	ctx context.Context, bunkPlanIDs, bunkIDs []int, pageSize int,
) ([]map[string]any, error) {
	params := url.Values{}
	params.Set(paramClientID, c.clientID)
	params.Set(paramSeasonID, strconv.Itoa(c.seasonID))

	const path = "bunks/assignments"
	var groups []map[string]any
	// Each plan and bunk pair is in one request, so a pair an earlier request brought is a repeat.
	pair := func(group map[string]any) string { return fmt.Sprint(group["BunkPlanID"], " ", group["BunkID"]) }
	brought := map[string]bool{}
	requests := c.listRequests(path, params, newIDList("bunkplanids", bunkPlanIDs), newIDList("bunkids", bunkIDs))
	for i, request := range requests {
		earlier := len(groups)
		count := 0
		for page := 1; ; page++ {
			body, err := c.getListPage(ctx, path, request, page, pageSize)
			if err != nil {
				return nil, fmt.Errorf("bunk assignments request %d of %d, page %d: %w", i+1, len(requests), page, err)
			}

			var response struct {
				TotalCount int              `json:"TotalCount"`
				Results    []map[string]any `json:"Results"`
			}
			if err := json.Unmarshal(body, &response); err != nil {
				return nil, fmt.Errorf("decode assignments response: %w", err)
			}
			// Every request ends with an empty page. One that gives no count is judged by the count of
			// the page before it.
			if response.TotalCount > 0 {
				count = response.TotalCount
			}
			if err := emptyTooSoon(page, pageSize, len(response.Results), count); err != nil {
				return nil, fmt.Errorf("bunk assignments request %d of %d: %w", i+1, len(requests), err)
			}
			if len(response.Results) == 0 {
				break
			}
			for _, group := range response.Results {
				if !brought[pair(group)] {
					groups = append(groups, group)
				}
			}
		}
		for _, group := range groups[earlier:] {
			brought[pair(group)] = true
		}
	}
	return groups, nil
}

// CloneWithYear creates a new client instance with a different year.
// This is useful for historical syncs without affecting the original client.
// The clone gets its own *http.Client (same timeout, separate pointer) so
// mutations to one clone's transport settings don't bleed into the parent.
// Token fields are read under the lock so the clone starts with a consistent
// snapshot of the parent's current credentials.
func (c *Client) CloneWithYear(year int) *Client {
	c.tokenMu.Lock()
	accessToken := c.accessToken
	tokenExpiry := c.tokenExpiry
	c.tokenMu.Unlock()

	// Give the clone its own http.Client (same timeout) so mutations to
	// one clone's transport settings don't bleed into the parent.
	var cloneHTTPClient *http.Client
	if c.httpClient != nil {
		cloneHTTPClient = &http.Client{Timeout: c.httpClient.Timeout}
	} else {
		cloneHTTPClient = &http.Client{Timeout: requestTimeout}
	}

	newClient := &Client{
		apiKey:          c.apiKey,
		subscriptionKey: c.subscriptionKey,
		clientID:        c.clientID,
		seasonID:        year, // Use the provided year
		httpClient:      cloneHTTPClient,
		accessToken:     accessToken,
		tokenExpiry:     tokenExpiry,
	}
	return newClient
}

// RateLimitError is an HTTP 429 that makeRequestNoRetry hands back instead of retrying.
// RetryAfter is how long to wait before trying again: CampMinder's "Try again in N seconds"
// hint plus a 5s buffer, clamped at rateLimitMaxHintedWait, or rateLimitBaseBackoff when the
// body carries no hint -- the same first wait makeRequest's own retry would use. The message
// keeps "429" and "rate limit" for readability in logs; ratelimit.HandleError no longer matches
// on that text -- it recognizes this error only by its typed RetryAfter() hint (errors.As).
type RateLimitError struct {
	Endpoint string
	Wait     time.Duration
}

func (e *RateLimitError) Error() string {
	return fmt.Sprintf("rate limit exceeded (429) on %s; retry after %s", e.Endpoint, e.Wait)
}

// RetryAfter satisfies the hint interface ratelimit.RateLimiter.HandleError looks for, so
// the caller's ExecuteWithRetry waits at least this long.
func (e *RateLimitError) RetryAfter() time.Duration { return e.Wait }

// parseRateLimitHint extracts N from CampMinder's "Rate limit is exceeded. Try again in N
// seconds." 429 body, sent either plain or as {"message": "..."}.
func parseRateLimitHint(body string) (int, bool) {
	var jsonResp struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal([]byte(body), &jsonResp); err == nil && jsonResp.Message != "" {
		body = jsonResp.Message
	}
	var seconds int
	pattern := "Rate limit is exceeded. Try again in %d seconds."
	if _, err := fmt.Sscanf(body, pattern, &seconds); err == nil && seconds > 0 {
		return seconds, true
	}
	return 0, false
}

// parseRateLimitSecondsFor returns the body's hinted wait plus a 5 second buffer (clamped at
// rateLimitMaxHintedWait against a malformed or absurd hint), else the Retry-After header's
// (seconds, same buffer and clamp), or 60 seconds when neither carries a hint. The auth and
// pre-built-URL retry loops call it.
func (c *Client) parseRateLimitSecondsFor(body string, h http.Header) int {
	seconds, ok := parseRateLimitHint(body)
	if !ok {
		seconds, ok = retryAfterSeconds(h)
	}
	if ok {
		maxSeconds := int(rateLimitMaxHintedWait / time.Second)
		if seconds < 0 || seconds > maxSeconds-5 {
			return maxSeconds
		}
		return seconds + 5
	}
	return 60
}

// rateLimitWait is how long makeRequest sleeps before retry attempt+1: the hint plus a 5
// second buffer when CampMinder sent one (clamped at rateLimitMaxHintedWait against a
// malformed or absurd hint), otherwise 5s, 10s, 20s, 40s, then 60s.
func rateLimitWait(body string, attempt int) time.Duration {
	if seconds, ok := parseRateLimitHint(body); ok {
		wait := time.Duration(seconds+5) * time.Second
		if wait <= 0 || wait > rateLimitMaxHintedWait {
			return rateLimitMaxHintedWait
		}
		return wait
	}
	wait := rateLimitBaseBackoff << attempt
	if wait <= 0 || wait > rateLimitMaxBackoff {
		return rateLimitMaxBackoff
	}
	return wait
}

// rateLimitWaitFor is the wait makeRequest sleeps: the body's hint, else the Retry-After header,
// each with the 5 second buffer, clamped, and stretched by 0-20 % of jitter. With neither it is
// rateLimitWait's fixed backoff ladder, unjittered.
func rateLimitWaitFor(body string, h http.Header, attempt int) time.Duration {
	seconds, ok := parseRateLimitHint(body)
	if !ok {
		seconds, ok = retryAfterSeconds(h)
	}
	if !ok {
		return rateLimitWait(body, attempt)
	}
	// Clamp the count before converting: an absurd header (Atoi takes any int64) would wrap
	// round time.Duration into a short, positive wait.
	wait := rateLimitMaxHintedWait
	if maxSeconds := int(rateLimitMaxHintedWait / time.Second); seconds <= maxSeconds-5 {
		wait = time.Duration(seconds+5) * time.Second
	}
	return jitterWait(wait)
}

// GetSessionGroups retrieves session groupings for the configured season,
// paginating as needed so that a TotalCount beyond one page is never
// silently dropped (#2437).
//
//nolint:dupl // Similar pattern to GetSessions, intentional for different endpoints
func (c *Client) GetSessionGroups() ([]map[string]any, error) {
	var all []map[string]any

	for page := 1; ; page++ {
		params := map[string]string{
			paramClientID:   c.clientID,
			paramSeasonID:   strconv.Itoa(c.seasonID),
			paramPageNumber: strconv.Itoa(page),
			paramPageSize:   strconv.Itoa(sessionsPageSize),
		}

		body, err := c.makeRequest("GET", "sessions/groups", params)
		if err != nil {
			return nil, err
		}

		var response struct {
			TotalCount int              `json:"TotalCount"`
			Results    []map[string]any `json:"Results"`
		}

		if err := json.Unmarshal(body, &response); err != nil {
			return nil, fmt.Errorf("decode session groups response: %w", err)
		}
		if err := emptyTooSoon(page, sessionsPageSize, len(response.Results), response.TotalCount); err != nil {
			return nil, fmt.Errorf("session groups: %w", err)
		}

		all = append(all, response.Results...)

		if len(response.Results) == 0 || len(all) >= response.TotalCount {
			break
		}
	}

	return all, nil
}

// GetPersonTagDefinitions retrieves person tag definitions from CampMinder
// Endpoint: /persons/tags
// Returns: array of tag definitions with Name, IsSeasonal, IsHidden, LastUpdatedUTC
// Note: This endpoint returns a raw array, not a paginated response
func (c *Client) GetPersonTagDefinitions() ([]map[string]any, error) {
	params := map[string]string{
		paramClientID: c.clientID,
	}

	body, err := c.makeRequest("GET", "persons/tags", params)
	if err != nil {
		return nil, err
	}

	// This endpoint returns a raw array, not a paginated response
	var results []map[string]any
	if err := json.Unmarshal(body, &results); err != nil {
		return nil, fmt.Errorf("decode person tag definitions response: %w", err)
	}

	return results, nil
}

// GetCustomFieldDefinitionsPage retrieves custom field definitions with pagination
// Endpoint: GET /persons/custom-fields
// Returns: array of custom field definitions with Id, Name, DataType, Partition, IsSeasonal, IsArray, IsActive
func (c *Client) GetCustomFieldDefinitionsPage(
	page, pageSize int,
) (results []map[string]any, hasMore bool, err error) {
	params := map[string]string{
		paramClientID:   c.clientID,
		paramPageNumber: strconv.Itoa(page),
		paramPageSize:   strconv.Itoa(pageSize),
	}

	body, err := c.makeRequest("GET", "persons/custom-fields", params)
	if err != nil {
		return nil, false, err
	}

	// CampMinder uses inconsistent casing across endpoints
	// /persons/custom-fields uses camelCase: totalCount, next, result
	var response struct {
		TotalCount int              `json:"totalCount"`
		Next       *string          `json:"next"`
		Result     []map[string]any `json:"result"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, false, fmt.Errorf("decode custom field definitions response: %w", err)
	}
	if err := emptyTooSoon(page, pageSize, len(response.Result), response.TotalCount); err != nil {
		return nil, false, err
	}

	hasMore = response.Next != nil && *response.Next != ""
	return response.Result, hasMore, nil
}

// GetPersonCustomFieldValuesPage retrieves custom field values for a specific person with pagination
// Endpoint: GET /persons/{id}/custom-fields
// Returns: array of custom field values with id, clientId, seasonId, value, lastUpdated (camelCase)
// Note: Requires 1 API call per person - use sparingly
// Does NOT retry a 429: it returns a *RateLimitError at once, and the caller's
// ratelimit.ExecuteWithRetry is the only retry layer (see makeRequestNoRetry). ctx bounds the request.
//
//nolint:dupl // Similar pattern to GetHouseholdCustomFieldValuesPage, intentional for person variant
func (c *Client) GetPersonCustomFieldValuesPage(
	ctx context.Context, personID, page, pageSize int,
) (results []map[string]any, hasMore bool, err error) {
	endpoint := fmt.Sprintf("persons/%d/custom-fields", personID)
	params := map[string]string{
		paramClientID:   c.clientID,
		paramSeasonID:   strconv.Itoa(c.seasonID),
		paramPageNumber: strconv.Itoa(page),
		paramPageSize:   strconv.Itoa(pageSize),
	}

	body, err := c.makeRequestNoRetry(ctx, "GET", endpoint, params)
	if err != nil {
		return nil, false, err
	}

	// CampMinder uses camelCase for custom field endpoints
	var response struct {
		TotalCount int              `json:"totalCount"`
		Next       *string          `json:"next"`
		Result     []map[string]any `json:"result"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, false, fmt.Errorf("decode person custom field values response: %w", err)
	}

	hasMore = response.Next != nil && *response.Next != ""
	return response.Result, hasMore, nil
}

// GetHouseholdCustomFieldValuesPage retrieves custom field values for a specific household with pagination
// Endpoint: GET /persons/households/{id}/custom-fields
// Returns: array of custom field values with id, clientId, seasonId, value, lastUpdated (camelCase)
// Note: Requires 1 API call per household - use sparingly
// Does NOT retry a 429: it returns a *RateLimitError at once, and the caller's
// ratelimit.ExecuteWithRetry is the only retry layer (see makeRequestNoRetry). ctx bounds the request.
//
//nolint:dupl // Similar pattern to GetPersonCustomFieldValuesPage, intentional for household variant
func (c *Client) GetHouseholdCustomFieldValuesPage(
	ctx context.Context, householdID, page, pageSize int,
) (results []map[string]any, hasMore bool, err error) {
	// Verified via API testing: custom-fields (with hyphen) is the correct format
	endpoint := fmt.Sprintf("persons/households/%d/custom-fields", householdID)
	params := map[string]string{
		paramClientID:   c.clientID,
		paramSeasonID:   strconv.Itoa(c.seasonID),
		paramPageNumber: strconv.Itoa(page),
		paramPageSize:   strconv.Itoa(pageSize),
	}

	body, err := c.makeRequestNoRetry(ctx, "GET", endpoint, params)
	if err != nil {
		return nil, false, err
	}

	// CampMinder uses camelCase for custom field endpoints
	var response struct {
		TotalCount int              `json:"totalCount"`
		Next       *string          `json:"next"`
		Result     []map[string]any `json:"result"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, false, fmt.Errorf("decode household custom field values response: %w", err)
	}

	hasMore = response.Next != nil && *response.Next != ""
	return response.Result, hasMore, nil
}

// GetDivisions retrieves all division definitions from CampMinder
// Endpoint: GET /divisions
// Returns: array of divisions with ID, Name, Description, GradeRange, GenderID, Capacity, etc.
// Note: Divisions are global (not year-specific) - they define age/gender groups
func (c *Client) GetDivisions() ([]map[string]any, error) {
	params := map[string]string{
		paramClientID:   c.clientID,
		paramPageNumber: "1",
		paramPageSize:   "500", // Get all divisions in one call (typically < 50)
	}

	body, err := c.makeRequest("GET", "divisions", params)
	if err != nil {
		return nil, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode divisions response: %w", err)
	}

	return response.Results, nil
}

// GetStaffProgramAreas retrieves staff program area definitions from CampMinder
// Endpoint: GET /staff/programareas
// Returns: array of program areas with ID, Name
// Note: Global lookup table (not year-specific)
func (c *Client) GetStaffProgramAreas() ([]map[string]any, error) {
	params := map[string]string{
		paramClientID:   c.clientID,
		paramPageNumber: "1",
		paramPageSize:   "500", // Get all in one call (typically < 100)
	}

	body, err := c.makeRequest("GET", "staff/programareas", params)
	if err != nil {
		return nil, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode staff program areas response: %w", err)
	}

	return response.Results, nil
}

// GetStaffOrgCategories retrieves staff organizational category definitions from CampMinder
// Endpoint: GET /staff/organizationalcategories
// Returns: array of org categories with ID, Name
// Note: Global lookup table (not year-specific)
func (c *Client) GetStaffOrgCategories() ([]map[string]any, error) {
	params := map[string]string{
		paramClientID:   c.clientID,
		paramPageNumber: "1",
		paramPageSize:   "500", // Get all in one call (typically < 100)
	}

	body, err := c.makeRequest("GET", "staff/organizationalcategories", params)
	if err != nil {
		return nil, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode staff org categories response: %w", err)
	}

	return response.Results, nil
}

// GetStaffPositions retrieves staff position definitions from CampMinder
// Endpoint: GET /staff/positions
// Returns: array of positions with ID, Name, ProgramAreaID, ProgramAreaName
// Note: Global lookup table (not year-specific)
func (c *Client) GetStaffPositions() ([]map[string]any, error) {
	params := map[string]string{
		paramClientID:   c.clientID,
		paramPageNumber: "1",
		paramPageSize:   "500", // Get all in one call (typically < 100)
	}

	body, err := c.makeRequest("GET", "staff/positions", params)
	if err != nil {
		return nil, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode staff positions response: %w", err)
	}

	return response.Results, nil
}

// GetStaffPage retrieves staff records with pagination
// Endpoint: GET /staff
// Parameters: seasonid (year), status (1=Active, 2=Resigned, 3=Dismissed, 4=Canceled)
// Returns: array of staff with PersonID, StatusID, Position1ID, Position2ID, BunkAssignments, etc.
func (c *Client) GetStaffPage(status, page, pageSize int) (results []map[string]any, hasMore bool, err error) {
	params := map[string]string{
		paramClientID:   c.clientID,
		paramSeasonID:   strconv.Itoa(c.seasonID),
		"status":        strconv.Itoa(status),
		paramPageNumber: strconv.Itoa(page),
		paramPageSize:   strconv.Itoa(pageSize),
	}

	body, err := c.makeRequest("GET", "staff", params)
	if err != nil {
		return nil, false, err
	}

	var response struct {
		TotalCount int              `json:"TotalCount"`
		Next       *string          `json:"Next"`
		Results    []map[string]any `json:"Results"`
	}

	if err := json.Unmarshal(body, &response); err != nil {
		return nil, false, fmt.Errorf("decode staff response: %w", err)
	}
	if err := emptyTooSoon(page, pageSize, len(response.Results), response.TotalCount); err != nil {
		return nil, false, err
	}

	hasMore = response.Next != nil && *response.Next != ""
	return response.Results, hasMore, nil
}

// GetFinancialCategories retrieves financial category definitions from CampMinder
// Endpoint: GET /financials/financialcategories
// Returns: array of categories with id, name, isArchived
// Note: Global lookup table (not year-specific)
func (c *Client) GetFinancialCategories(includeArchived bool) ([]map[string]any, error) {
	params := map[string]string{
		paramClientID:     c.clientID,
		"includeArchived": strconv.FormatBool(includeArchived),
		paramPageNumber:   "1",
		paramPageSize:     "500", // Get all in one call (typically < 100)
	}

	body, err := c.makeRequest("GET", "financials/financialcategories", params)
	if err != nil {
		return nil, err
	}

	// CampMinder uses inconsistent casing across endpoints
	// Try PascalCase paginated response first (TotalCount, Results)
	var pascalResponse struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
	}
	if err := json.Unmarshal(body, &pascalResponse); err == nil && pascalResponse.Results != nil {
		return pascalResponse.Results, nil
	}

	// Try camelCase paginated response (totalCount, result - singular like custom fields)
	var camelResponse struct {
		TotalCount int              `json:"totalCount"`
		Result     []map[string]any `json:"result"`
	}
	if err := json.Unmarshal(body, &camelResponse); err == nil && camelResponse.Result != nil {
		return camelResponse.Result, nil
	}

	// Try camelCase with plural results
	var camelPluralResponse struct {
		TotalCount int              `json:"totalCount"`
		Results    []map[string]any `json:"results"`
	}
	if err := json.Unmarshal(body, &camelPluralResponse); err == nil && camelPluralResponse.Results != nil {
		return camelPluralResponse.Results, nil
	}

	// Fall back to raw array response (API may return either)
	var results []map[string]any
	if err := json.Unmarshal(body, &results); err != nil {
		return nil, fmt.Errorf("decode financial categories response: %w", err)
	}

	return results, nil
}

// GetPaymentMethods retrieves payment method definitions from CampMinder
// Endpoint: GET /financials/paymentmethods
// Returns: array of methods with id, name
// Note: Global lookup table (not year-specific)
func (c *Client) GetPaymentMethods() ([]map[string]any, error) {
	// This endpoint doesn't take any parameters per the OpenAPI spec
	body, err := c.makeRequest("GET", "financials/paymentmethods", nil)
	if err != nil {
		return nil, err
	}

	// CampMinder uses inconsistent casing - try paginated responses first
	// Try PascalCase
	var pascalResponse struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
	}
	if err := json.Unmarshal(body, &pascalResponse); err == nil && pascalResponse.Results != nil {
		return pascalResponse.Results, nil
	}

	// Try camelCase with singular result
	var camelResponse struct {
		TotalCount int              `json:"totalCount"`
		Result     []map[string]any `json:"result"`
	}
	if err := json.Unmarshal(body, &camelResponse); err == nil && camelResponse.Result != nil {
		return camelResponse.Result, nil
	}

	// Try camelCase with plural results
	var camelPluralResponse struct {
		TotalCount int              `json:"totalCount"`
		Results    []map[string]any `json:"results"`
	}
	if err := json.Unmarshal(body, &camelPluralResponse); err == nil && camelPluralResponse.Results != nil {
		return camelPluralResponse.Results, nil
	}

	// Fall back to raw array response
	var results []map[string]any
	if err := json.Unmarshal(body, &results); err != nil {
		return nil, fmt.Errorf("decode payment methods response: %w", err)
	}

	return results, nil
}

// transactionDetailsTimeout is GetTransactionDetails' own deadline. One season is a single
// ~19 MB response that took ~20 s when first measured (2026-09-24), which the client's 30 s
// default leaves too little room for -- that measurement is what originally set this to 120 s.
// It was not enough: the endpoint is slow and variable, not just slow, and two days later one
// season alone took 2.5 min (150 s), then the very next night both seasons timed out
// outright ("Client.Timeout exceeded while awaiting headers"), so financial_transactions ran
// from stale data with no warning (F2 of the 2026-09-27 prod diagnosis; see aid_postings.go's
// stale-input check for the other half of that fix). 5 minutes leaves real margin above the
// worst case actually observed rather than the ~6x margin the original 20s->120s jump
// intended but variance ate into. A var so a test can shorten it.
var transactionDetailsTimeout = 5 * time.Minute

// GetTransactionDetails retrieves every transaction CampMinder files under one season.
// Endpoint: GET /financials/transactionreporting/transactiondetails. The response is a bare,
// unpaginated array.
//
// One call, no post-date bounds (campership design §6.1). The old month-by-month window
// over Jan-Dec of the season lost every row posted in the preceding Nov-Dec (most of a
// summer's tuition) and every late posting after Dec 31.
func (c *Client) GetTransactionDetails(season int, includeReversals bool) ([]map[string]any, error) {
	params := map[string]string{
		paramClientID:      c.clientID,
		"season":           strconv.Itoa(season),
		"includeReversals": strconv.FormatBool(includeReversals),
	}

	slog.Info("Fetching transactions", "season", season)
	body, err := c.makeRequestWithTimeout(
		"GET", "financials/transactionreporting/transactiondetails", params, transactionDetailsTimeout)
	if err != nil {
		return nil, fmt.Errorf("fetch transactions for season %d: %w", season, err)
	}

	results, err := c.parseTransactionResponse(body)
	if err != nil {
		return nil, fmt.Errorf("parse transactions for season %d: %w", season, err)
	}
	slog.Info("Fetched transactions", "season", season, "count", len(results))
	return results, nil
}

// parseTransactionResponse parses the transaction details API response
// CampMinder uses inconsistent casing across endpoints
//
// A wrapped response whose TotalCount exceeds the rows it carries is a page of the season,
// not the season, and is an error. Returned as if complete, the sync would store it as the
// whole season and could run the orphan sweep on it -- the sweep's count guard refuses only
// a response FAR shorter than what is stored. The error fails that season before its sweep.
func (c *Client) parseTransactionResponse(body []byte) ([]map[string]any, error) {
	// Try PascalCase paginated response
	var pascalResponse struct {
		TotalCount int              `json:"TotalCount"`
		Results    []map[string]any `json:"Results"`
	}
	if err := json.Unmarshal(body, &pascalResponse); err == nil && pascalResponse.Results != nil {
		return completeTransactionResults(pascalResponse.TotalCount, pascalResponse.Results)
	}

	// Try camelCase with singular result
	var camelResponse struct {
		TotalCount int              `json:"totalCount"`
		Result     []map[string]any `json:"result"`
	}
	if err := json.Unmarshal(body, &camelResponse); err == nil && camelResponse.Result != nil {
		return completeTransactionResults(camelResponse.TotalCount, camelResponse.Result)
	}

	// Try camelCase with plural results
	var camelPluralResponse struct {
		TotalCount int              `json:"totalCount"`
		Results    []map[string]any `json:"results"`
	}
	if err := json.Unmarshal(body, &camelPluralResponse); err == nil && camelPluralResponse.Results != nil {
		return completeTransactionResults(camelPluralResponse.TotalCount, camelPluralResponse.Results)
	}

	// Fall back to raw array response
	var results []map[string]any
	if err := json.Unmarshal(body, &results); err != nil {
		return nil, fmt.Errorf("decode transaction details response: %w", err)
	}

	return results, nil
}

// completeTransactionResults returns rows, or an error when totalCount says the response
// holds only part of the season. A totalCount of 0 means the field was absent.
func completeTransactionResults(totalCount int, rows []map[string]any) ([]map[string]any, error) {
	if totalCount > len(rows) {
		return nil, fmt.Errorf("partial transaction details response: %d of %d rows", len(rows), totalCount)
	}
	return rows, nil
}
