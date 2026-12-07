package campminder

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The persons sync failed on most mornings from 2026-11-29 to 2026-12-06 with "Client.Timeout
// exceeded while awaiting headers" on one GetPersons batch. Nothing retried it, so one slow
// CampMinder answer failed the whole run. A read now gets 60 s, and a GET whose send or body
// read fails is tried up to transportAttempts times in all, 2 s then 6 s apart, unless the
// caller's context has ended.

// slowThenOK answers its first `slow` requests only after the client has given up (it waits
// for the request's context to end), and every later one with body. calls counts requests.
func slowThenOK(calls *atomic.Int32, slow int32, body string) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) <= slow {
			select {
			case <-r.Context().Done():
			case <-time.After(5 * time.Second):
			}
			return
		}
		_, _ = w.Write([]byte(body))
	}))
}

// recordCtxSleeps swaps sleepCtxFn for a recorder that does not wait, restoring it on cleanup.
func recordCtxSleeps(t *testing.T) *[]time.Duration {
	t.Helper()
	var waits []time.Duration
	orig := sleepCtxFn
	sleepCtxFn = func(ctx context.Context, d time.Duration) error {
		waits = append(waits, d)
		return ctx.Err()
	}
	t.Cleanup(func() { sleepCtxFn = orig })
	return &waits
}

// shortTimeoutClient is newTestAPIClient with a client timeout short enough that a slow answer
// fails fast.
func shortTimeoutClient(srv *httptest.Server) *Client {
	c := newTestAPIClient(srv)
	c.httpClient.Timeout = 100 * time.Millisecond
	return c
}

const personsBody = `{"TotalCount":1,"Results":[{"ID":5001}]}`

func TestNewClient_ReadsGetSixtySeconds(t *testing.T) {
	t.Setenv("CAMPMINDER_PRIMARY_KEY", "test-key")
	c, err := NewClient(&Config{APIKey: "k", ClientID: "c", SeasonID: 2026})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	if c.httpClient.Timeout != 60*time.Second {
		t.Errorf("client timeout = %v, want 60s", c.httpClient.Timeout)
	}
	if got := c.CloneWithYear(2025).httpClient.Timeout; got != 60*time.Second {
		t.Errorf("clone timeout = %v, want 60s", got)
	}
	if got := (&Client{}).CloneWithYear(2025).httpClient.Timeout; got != 60*time.Second {
		t.Errorf("clone of a client with no http.Client: timeout = %v, want 60s", got)
	}
}

// The failing call: one GetPersons batch times out, and the retry 2 s later succeeds.
func TestGetPersons_RetriesATimedOutBatch(t *testing.T) {
	waits := recordCtxSleeps(t)
	var calls atomic.Int32
	srv := slowThenOK(&calls, 1, personsBody)
	defer srv.Close()

	got, err := shortTimeoutClient(srv).GetPersons(context.Background(), []int{5001})
	if err != nil {
		t.Fatalf("GetPersons: %v", err)
	}
	if len(got) != 1 {
		t.Errorf("persons = %d, want 1", len(got))
	}
	if calls.Load() != 2 {
		t.Errorf("requests = %d, want 2 (a timeout, then success)", calls.Load())
	}
	if want := []time.Duration{2 * time.Second}; !slices.Equal(*waits, want) {
		t.Errorf("waits = %v, want %v", *waits, want)
	}
}

// Three attempts in all, 2 s then 6 s apart; the last attempt's error is returned.
func TestGetPersons_GivesUpAfterThreeAttempts(t *testing.T) {
	waits := recordCtxSleeps(t)
	var calls atomic.Int32
	srv := slowThenOK(&calls, 100, personsBody)
	defer srv.Close()

	_, err := shortTimeoutClient(srv).GetPersons(context.Background(), []int{5001})
	if err == nil {
		t.Fatal("GetPersons returned nil error when every attempt timed out")
	}
	if !strings.Contains(err.Error(), "request failed") || !strings.Contains(err.Error(), "Client.Timeout") {
		t.Errorf("error = %q, want the request failure and its timeout", err)
	}
	if calls.Load() != 3 {
		t.Errorf("requests = %d, want 3", calls.Load())
	}
	if want := []time.Duration{2 * time.Second, 6 * time.Second}; !slices.Equal(*waits, want) {
		t.Errorf("waits = %v, want %v", *waits, want)
	}
}

// CSTATE-SD-G12: the pre-built-URL path honours the caller's context. A cancelled caller sends
// nothing and is not retried.
func TestGetPersons_HonoursACancelledContext(t *testing.T) {
	waits := recordCtxSleeps(t)
	var calls atomic.Int32
	srv := slowThenOK(&calls, 0, personsBody)
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := shortTimeoutClient(srv).GetPersons(ctx, []int{5001})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want one wrapping context.Canceled", err)
	}
	if calls.Load() != 0 || len(*waits) != 0 {
		t.Errorf("requests = %d, waits = %v; want none for a cancelled caller", calls.Load(), *waits)
	}
}

// A caller whose context ends during the wait before a retry does not retry.
func TestGetBunkAssignments_StopsRetryingWhenTheContextEnds(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	orig := sleepCtxFn
	sleepCtxFn = func(ctx context.Context, _ time.Duration) error {
		cancel()
		return ctx.Err()
	}
	t.Cleanup(func() { sleepCtxFn = orig })

	var calls atomic.Int32
	srv := slowThenOK(&calls, 100, `{"Results":[]}`)
	defer srv.Close()

	_, err := shortTimeoutClient(srv).GetBunkAssignments(ctx, []int{1}, []int{2}, 1, 500)
	if err == nil {
		t.Fatal("GetBunkAssignments returned nil error")
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("error = %v, want one wrapping context.Canceled", err)
	}
	if calls.Load() != 1 {
		t.Errorf("requests = %d, want 1 (no retry once the context ended)", calls.Load())
	}
}

// The endpoint-and-params path (sessions, persons pages, attendees ...) retries a timed-out GET
// the same way.
func TestMakeRequest_RetriesATimedOutGet(t *testing.T) {
	waits := recordCtxSleeps(t)
	var calls atomic.Int32
	srv := slowThenOK(&calls, 2, `{"ok":true}`)
	defer srv.Close()

	body, err := shortTimeoutClient(srv).makeRequest("GET", "persons", map[string]string{"a": "b"})
	if err != nil {
		t.Fatalf("makeRequest: %v", err)
	}
	if string(body) != `{"ok":true}` {
		t.Errorf("body = %s", body)
	}
	if calls.Load() != 3 {
		t.Errorf("requests = %d, want 3", calls.Load())
	}
	if want := []time.Duration{2 * time.Second, 6 * time.Second}; !slices.Equal(*waits, want) {
		t.Errorf("waits = %v, want %v", *waits, want)
	}
}

// A write is not idempotent, so a failed POST is never re-sent.
func TestMakeRequest_DoesNotRetryAFailedPost(t *testing.T) {
	waits := recordCtxSleeps(t)
	var calls atomic.Int32
	srv := slowThenOK(&calls, 100, `{}`)
	defer srv.Close()

	if _, err := shortTimeoutClient(srv).makeRequest("POST", "x", map[string]string{"a": "b"}); err == nil {
		t.Fatal("makeRequest returned nil error")
	}
	if calls.Load() != 1 || len(*waits) != 0 {
		t.Errorf("requests = %d, waits = %v; want 1 and none", calls.Load(), *waits)
	}
}

// The season transaction report keeps its single 5-minute try: it is sized at twice the worst
// season observed, and two more tries would add up to 10 minutes per season to the daily run.
func TestGetTransactionDetails_IsNotRetried(t *testing.T) {
	waits := recordCtxSleeps(t)
	orig := transactionDetailsTimeout
	transactionDetailsTimeout = 100 * time.Millisecond
	t.Cleanup(func() { transactionDetailsTimeout = orig })

	var calls atomic.Int32
	srv := slowThenOK(&calls, 100, `[]`)
	defer srv.Close()

	if _, err := newTestAPIClient(srv).GetTransactionDetails(2026, true); err == nil {
		t.Fatal("GetTransactionDetails returned nil error")
	}
	if calls.Load() != 1 || len(*waits) != 0 {
		t.Errorf("requests = %d, waits = %v; want 1 and none", calls.Load(), *waits)
	}
}

// An HTTP error status is an answer, not a transport failure, and is not retried here.
func TestGetPersons_DoesNotRetryAServerError(t *testing.T) {
	waits := recordCtxSleeps(t)
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	if _, err := newTestAPIClient(srv).GetPersons(context.Background(), []int{5001}); err == nil {
		t.Fatal("GetPersons returned nil error on a 500")
	}
	if calls.Load() != 1 || len(*waits) != 0 {
		t.Errorf("requests = %d, waits = %v; want 1 and none", calls.Load(), *waits)
	}
}
