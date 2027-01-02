package rbac

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

// These tests drive PocketBase's real router over a real HTTP server, so the
// realtime event stream, the subscribe request and the OAuth2 redirect are the
// same code paths a browser reaches. Every client here connects from
// 127.0.0.1, so PocketBase's own "same IP address" check always passes: that
// is the point. The only thing telling two clients apart is the sign-in
// cookie.

const (
	testDashboardHTTP  = "http://10.0.0.5:3000"
	testDashboardHTTPS = "https://dashboard.example.org"
	// Caddy rewrites a Location containing these to /oauth2-complete.html,
	// the page that closes the popup (docker/Caddyfile, frontend/Caddyfile).
	caddySuccessNeedle = "oauth2-redirect-success"
	caddyFailureNeedle = "oauth2-redirect-failure"
)

// signInServer serves app's real router. bind false leaves the binding off,
// which is how PocketBase behaves without Kindred's hooks.
func signInServer(t *testing.T, cfg SignInBindingConfig, bind bool) *httptest.Server {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("test app: %v", err)
	}
	t.Cleanup(app.Cleanup)
	if bind {
		RegisterSignInBinding(app, cfg)
	}
	srv := httptest.NewServer(bootedMux(t, app))
	t.Cleanup(srv.Close)
	return srv
}

type sseEvent struct {
	name string
	data string
}

// realtimeConn is one open /api/realtime event stream.
type realtimeConn struct {
	clientID string
	events   chan sseEvent
}

// openRealtime connects the way the JS SDK's EventSource does. headers are
// sent on the connect request (X-Real-IP for the booted test).
func openRealtime(t *testing.T, base string, headers map[string]string) *realtimeConn {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/realtime", http.NoBody)
	if err != nil {
		cancel()
		t.Fatalf("realtime request: %v", err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := (&http.Client{Transport: insecureTransport()}).Do(req)
	if err != nil {
		cancel()
		t.Fatalf("realtime connect: %v", err)
	}
	t.Cleanup(func() {
		cancel()
		_ = resp.Body.Close()
	})
	events := make(chan sseEvent, 16)
	go func() {
		defer close(events)
		sc := bufio.NewScanner(resp.Body)
		var ev sseEvent
		for sc.Scan() {
			line := sc.Text()
			switch {
			case strings.HasPrefix(line, "event:"):
				ev.name = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			case strings.HasPrefix(line, "data:"):
				ev.data += strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			case line == "":
				if ev.name != "" {
					events <- ev
				}
				ev = sseEvent{}
			}
		}
	}()
	select {
	case ev, ok := <-events:
		if !ok || ev.name != "PB_CONNECT" {
			t.Fatalf("first realtime event = %+v (open %v), want PB_CONNECT", ev, ok)
		}
		var connect struct {
			ClientID string `json:"clientId"`
		}
		if err := json.Unmarshal([]byte(ev.data), &connect); err != nil || connect.ClientID == "" {
			t.Fatalf("PB_CONNECT data %q: %v", ev.data, err)
		}
		return &realtimeConn{clientID: connect.ClientID, events: events}
	case <-time.After(5 * time.Second):
		t.Fatal("no PB_CONNECT within 5s")
	}
	return nil
}

// oauth2Message waits for the next @oauth2 message. ok is false when none
// arrived within wait.
func (c *realtimeConn) oauth2Message(wait time.Duration) (msg struct {
	State string `json:"state"`
	Code  string `json:"code"`
	Error string `json:"error"`
}, ok bool) {
	deadline := time.After(wait)
	for {
		select {
		case ev, open := <-c.events:
			if !open {
				return msg, false
			}
			if ev.name != "@oauth2" {
				continue
			}
			_ = json.Unmarshal([]byte(ev.data), &msg)
			return msg, true
		case <-deadline:
			return msg, false
		}
	}
}

// browserHeaders is what a browser sends on the SDK's same-origin fetch.
func browserHeaders(origin string) map[string]string {
	return map[string]string{"Origin": origin, "Sec-Fetch-Site": "same-origin"}
}

// reply is what a helper keeps of a response once it has closed the body.
type reply struct {
	StatusCode int
	Header     http.Header
	cookies    []*http.Cookie
}

func (r *reply) Cookies() []*http.Cookie { return r.cookies }

// done closes resp's body and keeps its status, headers and cookies.
func done(resp *http.Response) *reply {
	_ = resp.Body.Close()
	return &reply{StatusCode: resp.StatusCode, Header: resp.Header, cookies: resp.Cookies()}
}

func insecureTransport() *http.Transport {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true} //nolint:gosec // test server's self-signed cert
	return tr
}

// subscribe sends the SDK's POST /api/realtime for clientID.
func subscribe(
	t *testing.T, client *http.Client, base, clientID string, topics []string, headers map[string]string,
) *reply {
	t.Helper()
	body, _ := json.Marshal(map[string]any{"clientId": clientID, "subscriptions": topics})
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, base+"/api/realtime",
		strings.NewReader(string(body)))
	if err != nil {
		t.Fatalf("subscribe request: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if client == nil {
		client = &http.Client{Transport: insecureTransport()}
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}
	return done(resp)
}

// signInCookie returns the sign-in cookie a response set, or nil.
func signInCookie(resp *reply) *http.Cookie {
	for _, c := range resp.Cookies() {
		if strings.HasPrefix(c.Name, signInCookieName) || strings.HasPrefix(c.Name, signInCookieNameHTTPS) {
			return c
		}
	}
	return nil
}

// arrive is the popup landing on the redirect: a top-level GET carrying
// whatever cookies are given, never following the redirect.
func arrive(t *testing.T, client *http.Client, base, state, code string, cookies ...*http.Cookie) *reply {
	t.Helper()
	q := url.Values{"state": {state}, "code": {code}}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet,
		base+"/api/oauth2-redirect?"+q.Encode(), http.NoBody)
	if err != nil {
		t.Fatalf("redirect request: %v", err)
	}
	for _, c := range cookies {
		req.AddCookie(&http.Cookie{Name: c.Name, Value: c.Value})
	}
	if client == nil {
		client = &http.Client{Transport: insecureTransport()}
	}
	noFollow := *client
	noFollow.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := noFollow.Do(req)
	if err != nil {
		t.Fatalf("redirect: %v", err)
	}
	return done(resp)
}

// startSignIn is the dashboard tab's half: connect, subscribe to @oauth2 with
// browser headers, and keep the cookie the response set.
func startSignIn(t *testing.T, base, origin string) (*realtimeConn, *http.Cookie) {
	t.Helper()
	conn := openRealtime(t, base, nil)
	resp := subscribe(t, nil, base, conn.clientID, []string{"@oauth2"}, browserHeaders(origin))
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("browser subscribe = %d, want 204", resp.StatusCode)
	}
	cookie := signInCookie(resp)
	if cookie == nil {
		t.Fatal("browser subscribe set no sign-in cookie")
	}
	return conn, cookie
}

func requireLocationHas(t *testing.T, resp *reply, needle string) {
	t.Helper()
	if resp.StatusCode != http.StatusTemporaryRedirect && resp.StatusCode != http.StatusSeeOther {
		t.Fatalf("redirect status = %d, want 307/303", resp.StatusCode)
	}
	if loc := resp.Header.Get("Location"); !strings.Contains(loc, needle) {
		t.Fatalf("Location = %q, want it to contain %q", loc, needle)
	}
}

// requireNoCode fails if conn was handed a code; a code-less error message is
// fine (it is what stops the waiting tab from hanging).
func requireNoCode(t *testing.T, conn *realtimeConn) {
	t.Helper()
	if msg, ok := conn.oauth2Message(time.Second); ok && msg.Code != "" {
		t.Fatalf("the code reached the connection named in state: %+v", msg)
	}
}

// TestSignInSameAddressControlDeliversWithoutTheBinding is the control that
// keeps the binding tests honest: with PocketBase alone, a second client at the
// same address that started its own sign-in DOES receive the code a different
// browser brings back. If this stops reproducing, the tests below prove nothing.
func TestSignInSameAddressControlDeliversWithoutTheBinding(t *testing.T) {
	srv := signInServer(t, SignInBindingConfig{}, false)
	stranger := openRealtime(t, srv.URL, nil)
	resp := subscribe(t, nil, srv.URL, stranger.clientID, []string{"@oauth2"}, nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("stranger subscribe = %d, want 204", resp.StatusCode)
	}
	resp = arrive(t, nil, srv.URL, stranger.clientID, "staff-code")
	requireLocationHas(t, resp, caddySuccessNeedle)
	msg, ok := stranger.oauth2Message(2 * time.Second)
	if !ok || msg.Code != "staff-code" {
		t.Fatalf("without the binding the stranger got %+v (ok %v), want the code", msg, ok)
	}
}

// TestSignInBindingTheStartingBrowserGetsTheCode: the real flow still works,
// the popup is sent to the page that closes it, and the cookie is cleared.
func TestSignInBindingTheStartingBrowserGetsTheCode(t *testing.T) {
	srv := signInServer(t, SignInBindingConfig{}, true)
	conn, cookie := startSignIn(t, srv.URL, testDashboardHTTP)

	resp := arrive(t, nil, srv.URL, conn.clientID, "staff-code", cookie)
	requireLocationHas(t, resp, caddySuccessNeedle)
	msg, ok := conn.oauth2Message(2 * time.Second)
	if !ok || msg.Code != "staff-code" || msg.State != conn.clientID {
		t.Fatalf("the starting browser got %+v (ok %v), want the code for its own state", msg, ok)
	}
	cleared := signInCookie(resp)
	if cleared == nil || cleared.Name != cookie.Name || cleared.MaxAge >= 0 {
		t.Errorf("redirect response cookie = %+v, want %s cleared (Max-Age=0)", cleared, cookie.Name)
	}
}

// TestSignInBindingTwoSignInsAtOnceBothFinish: one browser with two sign-ins
// open finishes both, in either order. A browser keys cookies by host and
// ignores the port, so previews on two ports of one address share them, as do
// two signed-out tabs of one dashboard. cookiejar keys them the same way.
func TestSignInBindingTwoSignInsAtOnceBothFinish(t *testing.T) {
	for _, tc := range []struct {
		name       string
		twoPorts   bool
		firstFirst bool
	}{
		{"two ports, second popup back first", true, false},
		{"two ports, first popup back first", true, true},
		{"two tabs of one dashboard, second popup back first", false, false},
		{"two tabs of one dashboard, first popup back first", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			firstBase := signInServer(t, SignInBindingConfig{}, true).URL
			secondBase := firstBase
			if tc.twoPorts {
				secondBase = signInServer(t, SignInBindingConfig{}, true).URL
			}
			jar, _ := cookiejar.New(nil)
			browser := &http.Client{Transport: insecureTransport(), Jar: jar}
			start := func(base string) *realtimeConn {
				conn := openRealtime(t, base, nil)
				resp := subscribe(t, browser, base, conn.clientID, []string{"@oauth2"}, browserHeaders(base))
				if resp.StatusCode != http.StatusNoContent {
					t.Fatalf("subscribe = %d, want 204", resp.StatusCode)
				}
				return conn
			}
			finish := func(which, base string, conn *realtimeConn) {
				resp := arrive(t, browser, base, conn.clientID, which+"-code")
				requireLocationHas(t, resp, caddySuccessNeedle)
				if msg, ok := conn.oauth2Message(2 * time.Second); !ok || msg.Code != which+"-code" {
					t.Fatalf("%s sign-in got %+v (ok %v), want its code", which, msg, ok)
				}
			}

			first, second := start(firstBase), start(secondBase)
			if tc.firstFirst {
				finish("first", firstBase, first)
				finish("second", secondBase, second)
				return
			}
			finish("second", secondBase, second)
			finish("first", firstBase, first)
		})
	}
}

// TestSignInBindingReconnectKeepsOneCookie: the SDK subscribes again when its
// connection is re-established. The same sign-in replaces its own cookie
// rather than leaving one behind per attempt.
func TestSignInBindingReconnectKeepsOneCookie(t *testing.T) {
	srv := signInServer(t, SignInBindingConfig{}, true)
	conn, before := startSignIn(t, srv.URL, testDashboardHTTP)
	resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"@oauth2"}, browserHeaders(testDashboardHTTP))
	after := signInCookie(resp)
	if after == nil || after.Name != before.Name || after.Value == before.Value {
		t.Fatalf("re-subscribe cookie = %+v, want %s with a fresh value", after, before.Name)
	}
}

// TestSignInBindingSameAddressStrangerGetsNoCode is the acceptance test: a
// second client at the same address, which subscribed itself (so it holds its
// own cookie, which never reaches the staff browser), receives no code when a
// staff browser lands on the redirect with the stranger's state.
func TestSignInBindingSameAddressStrangerGetsNoCode(t *testing.T) {
	for _, tc := range []struct {
		name          string
		staffHasOwnSI bool
	}{
		{"staff browser has no sign-in cookie", false},
		{"staff browser has its own sign-in cookie", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := signInServer(t, SignInBindingConfig{}, true)
			stranger := openRealtime(t, srv.URL, nil)
			// A script can claim any header; the cookie still lands in the script.
			resp := subscribe(t, nil, srv.URL, stranger.clientID, []string{"@oauth2"}, browserHeaders(testDashboardHTTP))
			if resp.StatusCode != http.StatusNoContent || signInCookie(resp) == nil {
				t.Fatalf("stranger subscribe = %d cookie %v, want 204 and a cookie (kept by the stranger)",
					resp.StatusCode, signInCookie(resp))
			}
			var staffCookies []*http.Cookie
			if tc.staffHasOwnSI {
				_, own := startSignIn(t, srv.URL, testDashboardHTTP)
				staffCookies = append(staffCookies, own)
			}

			resp = arrive(t, nil, srv.URL, stranger.clientID, "staff-code", staffCookies...)
			requireLocationHas(t, resp, caddyFailureNeedle)
			requireNoCode(t, stranger)
		})
	}
}

// TestSignInBindingMissingOrWrongCookieFailsClosed: the popup gets the failure
// page (which still closes it), and the waiting tab is told at once, so its
// sign-in fails instead of hanging until the connection idles out.
func TestSignInBindingMissingOrWrongCookieFailsClosed(t *testing.T) {
	for _, tc := range []struct {
		name   string
		cookie func(own *http.Cookie, stale *http.Cookie) []*http.Cookie
	}{
		{"missing", func(_, _ *http.Cookie) []*http.Cookie { return nil }},
		{"wrong value", func(own, _ *http.Cookie) []*http.Cookie {
			return []*http.Cookie{{Name: own.Name, Value: own.Value + "x"}}
		}},
		{"empty value", func(own, _ *http.Cookie) []*http.Cookie {
			return []*http.Cookie{{Name: own.Name, Value: ""}}
		}},
		{"stale value from an earlier subscribe", func(_, stale *http.Cookie) []*http.Cookie {
			return []*http.Cookie{stale}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			srv := signInServer(t, SignInBindingConfig{}, true)
			conn, stale := startSignIn(t, srv.URL, testDashboardHTTP)
			// Subscribing again (as a reconnecting SDK does) replaces the value.
			resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"@oauth2"}, browserHeaders(testDashboardHTTP))
			own := signInCookie(resp)
			if own == nil || own.Value == stale.Value {
				t.Fatalf("re-subscribe cookie = %+v, want a fresh value", own)
			}

			resp = arrive(t, nil, srv.URL, conn.clientID, "staff-code", tc.cookie(own, stale)...)
			requireLocationHas(t, resp, caddyFailureNeedle)
			msg, ok := conn.oauth2Message(2 * time.Second)
			if !ok {
				t.Fatal("the waiting tab was told nothing: its sign-in would hang")
			}
			if msg.Code != "" || msg.Error == "" || msg.State != conn.clientID {
				t.Fatalf("the waiting tab got %+v, want its state, an error and no code", msg)
			}
			// The refused attempt is over: the right cookie cannot now replay it.
			resp = arrive(t, nil, srv.URL, conn.clientID, "staff-code", own)
			requireLocationHas(t, resp, caddyFailureNeedle)
			requireNoCode(t, conn)
		})
	}
}

// TestSignInBindingRefusesASubscribeABrowserMarksCrossSite: a page on another
// site could otherwise make the staff browser subscribe to a stranger's
// connection and so receive a valid cookie for it.
func TestSignInBindingRefusesASubscribeABrowserMarksCrossSite(t *testing.T) {
	cfg := SignInBindingConfig{AllowedOrigins: []string{testDashboardHTTPS}}
	for _, tc := range []struct {
		name    string
		headers map[string]string
	}{
		{"cross-site", map[string]string{"Origin": "https://elsewhere.example", "Sec-Fetch-Site": "cross-site"}},
		{"same-site sibling", map[string]string{"Origin": "https://www.example.org", "Sec-Fetch-Site": "same-site"}},
		{"no fetch metadata", map[string]string{"Origin": testDashboardHTTPS}},
		{"no origin", map[string]string{"Sec-Fetch-Site": "same-origin"}},
		{"origin not allowed", browserHeaders("https://elsewhere.example")},
		{"null origin", browserHeaders("null")},
		{"form post shape", map[string]string{
			"Origin": "https://elsewhere.example", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate",
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			srv := signInServer(t, cfg, true)
			conn := openRealtime(t, srv.URL, nil)
			resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"@oauth2"}, tc.headers)
			if resp.StatusCode != http.StatusForbidden {
				t.Fatalf("subscribe = %d, want 403", resp.StatusCode)
			}
			if c := signInCookie(resp); c != nil {
				t.Fatalf("a refused subscribe set %+v", c)
			}
			// Nothing was subscribed, so nothing can be delivered.
			resp = arrive(t, nil, srv.URL, conn.clientID, "staff-code")
			requireLocationHas(t, resp, caddyFailureNeedle)
			requireNoCode(t, conn)
		})
	}

	// Browsers send fetch metadata only to secure origins (https, localhost),
	// so a dashboard served over plain http on a LAN address (dev, worktree
	// ports) never sees Sec-Fetch-Site. There the Origin decides. A present
	// Sec-Fetch-Site still has to say same-origin, and https still needs it.
	httpCfg := SignInBindingConfig{AllowedOrigins: []string{testDashboardHTTP}}
	for _, tc := range []struct {
		name    string
		cfg     SignInBindingConfig
		headers map[string]string
		want    int
	}{
		{"http dashboard without fetch metadata", httpCfg,
			map[string]string{"Origin": testDashboardHTTP}, http.StatusNoContent},
		{"http dashboard, no list configured", SignInBindingConfig{},
			map[string]string{"Origin": testDashboardHTTP}, http.StatusNoContent},
		{"http origin not allowed", httpCfg,
			map[string]string{"Origin": "http://elsewhere.example"}, http.StatusForbidden},
		{"http origin marked cross-site", httpCfg,
			map[string]string{"Origin": testDashboardHTTP, "Sec-Fetch-Site": "cross-site"}, http.StatusForbidden},
		{"https origin without fetch metadata, no list configured", SignInBindingConfig{},
			map[string]string{"Origin": testDashboardHTTPS}, http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			srv := signInServer(t, tc.cfg, true)
			conn := openRealtime(t, srv.URL, nil)
			resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"@oauth2"}, tc.headers)
			if resp.StatusCode != tc.want {
				t.Fatalf("subscribe = %d, want %d", resp.StatusCode, tc.want)
			}
			if got := signInCookie(resp) != nil; got != (tc.want == http.StatusNoContent) {
				t.Fatalf("cookie set = %v, want %v", got, tc.want == http.StatusNoContent)
			}
		})
	}

	t.Run("allowed origin is accepted", func(t *testing.T) {
		srv := signInServer(t, cfg, true)
		startSignIn(t, srv.URL, testDashboardHTTPS)
	})
	t.Run("wildcard origin is matched the way PocketBase's CORS matches it", func(t *testing.T) {
		srv := signInServer(t, SignInBindingConfig{AllowedOrigins: []string{"https://*.example.org"}}, true)
		startSignIn(t, srv.URL, testDashboardHTTPS)
	})
}

// TestSignInBindingLeavesOtherSubscriptionsAlone: only @oauth2 is guarded.
func TestSignInBindingLeavesOtherSubscriptionsAlone(t *testing.T) {
	srv := signInServer(t, SignInBindingConfig{AllowedOrigins: []string{testDashboardHTTPS}}, true)
	conn := openRealtime(t, srv.URL, nil)
	resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"users", "@oauth2x", "@oauth2?options={}"}, nil)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("subscribe = %d, want 204", resp.StatusCode)
	}
	if c := signInCookie(resp); c != nil {
		t.Fatalf("a subscribe without @oauth2 set %+v", c)
	}
}

// TestSignInBindingCookieAttributes: HttpOnly so page script never sees it;
// Lax so it rides the identity provider's top-level GET back but no
// cross-site subrequest; Path=/ and no Domain (required by __Host-); ten
// minutes, enough for a passkey prompt. Secure and the __Host- prefix only
// where the dashboard is https: a browser drops a Secure cookie set over http,
// which would break dev sign-in on LAN addresses.
func TestSignInBindingCookieAttributes(t *testing.T) {
	for _, tc := range []struct {
		origin     string
		wantPrefix string
		wantSecure bool
	}{
		{testDashboardHTTPS, "__Host-kindred_signin_", true},
		{testDashboardHTTP, "kindred_signin_", false},
		{"HTTPS://Dashboard.Example.org", "__Host-kindred_signin_", true},
	} {
		t.Run(tc.origin, func(t *testing.T) {
			srv := signInServer(t, SignInBindingConfig{}, true)
			conn := openRealtime(t, srv.URL, nil)
			resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"@oauth2"}, browserHeaders(tc.origin))
			c := signInCookie(resp)
			if c == nil {
				t.Fatalf("subscribe %d set no cookie", resp.StatusCode)
			}
			raw := resp.Header.Get("Set-Cookie")
			if !strings.HasPrefix(c.Name, tc.wantPrefix) || c.Secure != tc.wantSecure || !c.HttpOnly ||
				c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.Domain != "" || c.MaxAge != 600 {
				t.Errorf("Set-Cookie = %q", raw)
			}
			if len(c.Value) < 40 {
				t.Errorf("cookie value %q is too short to be unguessable", c.Value)
			}
		})
	}
}

// TestSignInBindingHTTPSRefusesTheUnprefixedName: on https only the __Host-
// cookie counts. A sibling subdomain can plant a plain cookie for this host;
// it cannot plant a __Host- one.
func TestSignInBindingHTTPSRefusesTheUnprefixedName(t *testing.T) {
	srv := signInServer(t, SignInBindingConfig{}, true)
	conn, cookie := startSignIn(t, srv.URL, testDashboardHTTPS)
	plain := strings.TrimPrefix(cookie.Name, "__Host-")
	if plain == cookie.Name {
		t.Fatalf("https cookie %q has no __Host- prefix", cookie.Name)
	}
	resp := arrive(t, nil, srv.URL, conn.clientID, "staff-code", &http.Cookie{Name: plain, Value: cookie.Value})
	requireLocationHas(t, resp, caddyFailureNeedle)
	requireNoCode(t, conn)
}

// TestSignInBindingRealCookieJarOverHTTPS: a cookie jar (which, like a
// browser, keeps Secure cookies for https only) stores the cookie from the
// subscribe and sends it on the redirect with nothing done by hand.
func TestSignInBindingRealCookieJarOverHTTPS(t *testing.T) {
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("test app: %v", err)
	}
	t.Cleanup(app.Cleanup)
	RegisterSignInBinding(app, SignInBindingConfig{})
	srv := httptest.NewTLSServer(bootedMux(t, app))
	t.Cleanup(srv.Close)
	jar, _ := cookiejar.New(nil)
	browser := &http.Client{Transport: insecureTransport(), Jar: jar}

	conn := openRealtime(t, srv.URL, nil)
	resp := subscribe(t, browser, srv.URL, conn.clientID, []string{"@oauth2"}, browserHeaders(srv.URL))
	if c := signInCookie(resp); c == nil || !strings.HasPrefix(c.Name, signInCookieNameHTTPS) {
		t.Fatalf("subscribe cookie = %+v, want %s", c, signInCookieNameHTTPS)
	}
	resp = arrive(t, browser, srv.URL, conn.clientID, "staff-code")
	requireLocationHas(t, resp, caddySuccessNeedle)
	if msg, ok := conn.oauth2Message(2 * time.Second); !ok || msg.Code != "staff-code" {
		t.Fatalf("got %+v (ok %v), want the code", msg, ok)
	}
}

// TestSignInBindingFormPostRedirect: PocketBase also accepts the redirect as
// a form POST (response_mode=form_post). The binding reads state from the
// body without consuming it, so PocketBase's handler still can. Sending the
// cookie models a same-site provider: a browser leaves a Lax cookie off a
// cross-site POST, so a cross-site form_post provider is refused, the same
// as the no-cookie case here.
func TestSignInBindingFormPostRedirect(t *testing.T) {
	srv := signInServer(t, SignInBindingConfig{}, true)
	post := func(conn *realtimeConn, cookies ...*http.Cookie) *reply {
		form := url.Values{"state": {conn.clientID}, "code": {"staff-code"}}
		req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, srv.URL+"/api/oauth2-redirect",
			strings.NewReader(form.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		for _, c := range cookies {
			req.AddCookie(&http.Cookie{Name: c.Name, Value: c.Value})
		}
		client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("post: %v", err)
		}
		return done(resp)
	}

	stranger, _ := startSignIn(t, srv.URL, testDashboardHTTP)
	requireLocationHas(t, post(stranger), caddyFailureNeedle)
	requireNoCode(t, stranger)

	conn, cookie := startSignIn(t, srv.URL, testDashboardHTTP)
	requireLocationHas(t, post(conn, cookie), caddySuccessNeedle)
	if msg, ok := conn.oauth2Message(2 * time.Second); !ok || msg.Code != "staff-code" {
		t.Fatalf("form-post delivery got %+v (ok %v), want the code", msg, ok)
	}
}

// TestSignInBindingPinsPocketBaseInternals fails loudly if a PocketBase
// upgrade moves what the binding leans on: the redirect routes, the failure
// redirect the binding imitates (Caddy matches it to close the popup), and the
// realtime subscribe hook firing for POST /api/realtime (the other tests
// would all fail if it stopped).
func TestSignInBindingPinsPocketBaseInternals(t *testing.T) {
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("test app: %v", err)
	}
	t.Cleanup(app.Cleanup)
	r, err := apis.NewRouter(app)
	if err != nil {
		t.Fatalf("router: %v", err)
	}
	if err := app.OnServe().Trigger(&core.ServeEvent{App: app, Router: r}, func(e *core.ServeEvent) error {
		for _, m := range []string{http.MethodGet, http.MethodPost} {
			if !e.Router.HasRoute(m, oauth2RedirectPath) {
				t.Errorf("PocketBase no longer routes %s %s", m, oauth2RedirectPath)
			}
		}
		return nil
	}); err != nil {
		t.Fatalf("serve: %v", err)
	}

	// PocketBase's own refusal (no state) must look exactly like ours.
	srv := signInServer(t, SignInBindingConfig{}, false)
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		req, _ := http.NewRequestWithContext(context.Background(), method, srv.URL+oauth2RedirectPath, http.NoBody)
		client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("%s: %v", method, err)
		}
		_ = resp.Body.Close()
		want := http.StatusTemporaryRedirect
		if method == http.MethodPost {
			want = http.StatusSeeOther
		}
		if resp.StatusCode != want || resp.Header.Get("Location") != oauth2FailureLocation {
			t.Errorf("PocketBase %s failure = %d %q, want %d %q", method,
				resp.StatusCode, resp.Header.Get("Location"), want, oauth2FailureLocation)
		}
	}
	if apis.RealtimeClientIPKey == "" {
		t.Error("apis.RealtimeClientIPKey is gone")
	}
}

// TestParseOrigins is the one parser main.go's --origins flag and the binding
// share, so the two can never disagree about the list.
func TestParseOrigins(t *testing.T) {
	got := ParseOrigins(" https://a.example , ,https://b.example,")
	if strings.Join(got, "|") != "https://a.example|https://b.example" {
		t.Errorf("ParseOrigins = %q", got)
	}
	if got := ParseOrigins("  "); len(got) != 0 {
		t.Errorf("ParseOrigins(blank) = %q, want empty", got)
	}
}
