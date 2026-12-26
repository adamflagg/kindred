package sync

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testInternalSecret = "test-secret-value"

// headerRecorder answers 200 with body and records the shared-secret header of each call.
func headerRecorder(t *testing.T, body string) (srv *httptest.Server, seen *[]string) {
	t.Helper()
	var calls []string
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls = append(calls, r.Header.Get("X-Kindred-Internal-Secret"))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

func requireSecretSent(t *testing.T, seen *[]string) {
	t.Helper()
	if len(*seen) != 1 || (*seen)[0] != testInternalSecret {
		t.Errorf("secret header on the internal call = %v, want exactly one %q", *seen, testInternalSecret)
	}
}

func TestInternalCallsCarryTheSharedSecret(t *testing.T) {
	t.Setenv("INTERNAL_API_SECRET", testInternalSecret)

	t.Run("process-requests", func(t *testing.T) {
		srv, seen := headerRecorder(t, `{"success":true}`)
		_, _ = callAPIProcessor(context.Background(), srv.URL, &apiProcessorRequest{})
		requireSecretSent(t, seen)
	})
	t.Run("geo-normalize", func(t *testing.T) {
		srv, seen := headerRecorder(t, `{}`)
		_, _ = callGeoNormalizeAPI(context.Background(), srv.URL, "city", nil, nil)
		requireSecretSent(t, seen)
	})
	t.Run("financial-aid season jobs", func(t *testing.T) {
		srv, seen := headerRecorder(t, `{"year":2027}`)
		_, _ = postFinancialAidIntake(context.Background(), srv.URL, 2027)
		requireSecretSent(t, seen)
	})
}

// No file under pocketbase/ that names an /api/internal/ route may build a request with
// http.NewRequest itself (the shared builder in fastapi/ is the one place that does), so a
// fifth caller cannot be added without the header.
func TestEveryInternalRouteCallerUsesTheSharedBuilder(t *testing.T) {
	t.Parallel()
	root := ".."
	var offenders []string
	walkErr := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		src, readErr := os.ReadFile(path) //nolint:gosec // test walks the repo's own tree
		if readErr != nil {
			return fmt.Errorf("reading %s: %w", path, readErr)
		}
		s := string(src)
		if filepath.Base(path) == "fastapi.go" {
			return nil
		}
		if strings.Contains(s, `"/api/internal/`) && strings.Contains(s, "http.NewRequest") {
			offenders = append(offenders, path)
		}
		return nil
	})
	if walkErr != nil {
		t.Fatalf("walking %s: %v", root, walkErr)
	}
	if len(offenders) > 0 {
		t.Errorf("files build an /api/internal/ request with http.NewRequest, not fastapi.NewInternalRequest: %v",
			offenders)
	}
}
