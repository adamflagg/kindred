package rbac

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/internal/testapp"
)

func realtimeGuardServer(t *testing.T) (*httptest.Server, core.App) {
	t.Helper()
	app, err := testapp.NewTestApp()
	if err != nil {
		t.Fatalf("test app: %v", err)
	}
	t.Cleanup(app.Cleanup)
	registerRealtimeSubscribeGuard(app)
	srv := httptest.NewServer(bootedMux(t, app))
	t.Cleanup(srv.Close)
	return srv, app
}

// An anonymous client may open the stream and subscribe only to the sign-in topic.
// Every other topic is a rule check run on each record save, and the app uses none.
func TestRealtimeGuardRefusesAnonymousRecordTopics(t *testing.T) {
	srv, _ := realtimeGuardServer(t)
	for _, topics := range [][]string{
		{"persons"},
		{"persons/*"},
		{"persons/abc123"},
		{"@oauth2", "persons"},
		{"@oauth2x"},
	} {
		conn := openRealtime(t, srv.URL, nil)
		resp := subscribe(t, nil, srv.URL, conn.clientID, topics, nil)
		if resp.StatusCode != http.StatusForbidden {
			t.Errorf("anonymous subscribe %v = %d, want 403", topics, resp.StatusCode)
		}
	}
}

func TestRealtimeGuardKeepsSignInAndUnsubscribe(t *testing.T) {
	srv, _ := realtimeGuardServer(t)
	for _, topics := range [][]string{{"@oauth2"}, {}} {
		conn := openRealtime(t, srv.URL, nil)
		resp := subscribe(t, nil, srv.URL, conn.clientID, topics, nil)
		if resp.StatusCode != http.StatusNoContent {
			t.Errorf("anonymous subscribe %v = %d, want 204", topics, resp.StatusCode)
		}
	}
}

func TestRealtimeGuardLetsASuperuserSubscribe(t *testing.T) {
	srv, app := realtimeGuardServer(t)
	headers := map[string]string{}
	authAs(t, headers, createSuperuser(t, app))
	conn := openRealtime(t, srv.URL, nil)
	resp := subscribe(t, nil, srv.URL, conn.clientID, []string{"persons"}, headers)
	if resp.StatusCode != http.StatusNoContent {
		t.Errorf("superuser subscribe = %d, want 204", resp.StatusCode)
	}
}
