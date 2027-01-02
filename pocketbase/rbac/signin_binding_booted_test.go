package rbac

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// headerTransport adds fixed headers to every request, as Caddy adds X-Real-IP.
type headerTransport struct {
	base    http.RoundTripper
	headers map[string]string
}

func (h headerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	for k, v := range h.headers {
		req.Header.Set(k, v)
	}
	return h.base.RoundTrip(req) //nolint:wrapcheck // test transport
}

// TestBootedSignInBindingRefusesASameAddressStranger runs in CI's "Booted auth
// rules agreement" step, on the settings the REAL migrations produce: there,
// PocketBase takes the client address from Caddy's X-Real-IP (migration
// 1500000207), so every request below comes from one public address, as a
// shared office or camp network would make them. A second client at that
// address that started its own sign-in receives no code when a staff browser
// arrives with its state; the staff browser's own sign-in still completes.
func TestBootedSignInBindingRefusesASameAddressStranger(t *testing.T) {
	app := newBootedTestApp(t)
	t.Cleanup(app.Cleanup)
	RegisterSignInBinding(app, SignInBindingConfig{AllowedOrigins: []string{testDashboardHTTPS}})
	srv := httptest.NewServer(bootedMux(t, app))
	// t.Cleanup, not defer: the event streams' own cleanups (registered later,
	// so run first) must close them before Close waits on open connections.
	t.Cleanup(srv.Close)

	sameAddress := map[string]string{"X-Real-IP": "203.0.113.7"}
	client := &http.Client{Transport: headerTransport{base: http.DefaultTransport, headers: sameAddress}}
	withAddress := func(h map[string]string) map[string]string {
		out := map[string]string{"X-Real-IP": sameAddress["X-Real-IP"]}
		for k, v := range h {
			out[k] = v
		}
		return out
	}

	stranger := openRealtime(t, srv.URL, sameAddress)
	dashboard := withAddress(browserHeaders(testDashboardHTTPS))
	resp := subscribe(t, client, srv.URL, stranger.clientID, []string{"@oauth2"}, dashboard)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("stranger subscribe = %d, want 204", resp.StatusCode)
	}

	staff := openRealtime(t, srv.URL, sameAddress)
	resp = subscribe(t, client, srv.URL, staff.clientID, []string{"@oauth2"}, dashboard)
	staffCookie := signInCookie(resp)
	if resp.StatusCode != http.StatusNoContent || staffCookie == nil ||
		!strings.HasPrefix(staffCookie.Name, signInCookieNameHTTPS) {
		t.Fatalf("staff subscribe = %d cookie %+v, want 204 and %s", resp.StatusCode, staffCookie, signInCookieNameHTTPS)
	}

	resp = arrive(t, client, srv.URL, stranger.clientID, "staff-code", staffCookie)
	requireLocationHas(t, resp, caddyFailureNeedle)
	requireNoCode(t, stranger)

	resp = arrive(t, client, srv.URL, staff.clientID, "staff-code-2", staffCookie)
	requireLocationHas(t, resp, caddySuccessNeedle)
	if msg, ok := staff.oauth2Message(2 * time.Second); !ok || msg.Code != "staff-code-2" {
		t.Fatalf("staff browser got %+v (ok %v), want its code", msg, ok)
	}
}
