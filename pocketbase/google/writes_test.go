package google

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
)

// pinWriteEnv sets every variable the write guard reads. The key file points nowhere, so no
// test here can reach Google whatever the ambient environment holds.
func pinWriteEnv(t *testing.T, enabled, isDocker, optIn string) {
	t.Helper()
	t.Setenv("GOOGLE_SHEETS_ENABLED", enabled)
	t.Setenv("IS_DOCKER", isDocker)
	t.Setenv("GOOGLE_SHEETS_ALLOW_DEV_EXPORT", optIn)
	t.Setenv("GOOGLE_SERVICE_ACCOUNT_KEY_FILE", filepath.Join(t.TempDir(), "absent.json"))
	t.Setenv("GOOGLE_DRIVE_FOLDER_ID", "test-folder-id")
}

func TestWritesAllowed(t *testing.T) {
	tests := []struct {
		name                     string
		enabled, isDocker, optIn string
		want                     bool
	}{
		{"live container", "true", "true", "", true},
		{"dev checkout with Sheets on", "true", "", "", false},
		{"IS_DOCKER is not exactly true", "true", "1", "", false},
		{"dev checkout opted in", "true", "", "true", true},
		{"dev checkout opted in with 1", "true", "", "1", true},
		{"opt-in set to something else", "true", "", "no", false},
		{"live container with Sheets off", "false", "true", "", false},
		{"opted in with Sheets off", "", "", "true", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			pinWriteEnv(t, tt.enabled, tt.isDocker, tt.optIn)
			if got := WritesAllowed(); got != tt.want {
				t.Errorf("WritesAllowed() = %v, want %v", got, tt.want)
			}
		})
	}
}

// The export runs by itself only when the switch is on, and only where it may write at all.
func TestAutoExportAllowed(t *testing.T) {
	tests := []struct {
		name                          string
		enabled, isDocker, autoExport string
		want                          bool
	}{
		{"live container, switch unset", "true", "true", "", false},
		{"live container, switch off", "true", "true", "false", false},
		{"live container, switch set to something else", "true", "true", "nightly", false},
		{"live container, switch on", "true", "true", "true", true},
		{"dev checkout, switch on", "true", "", "true", false},
		{"Sheets off, switch on", "false", "true", "true", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			pinWriteEnv(t, tt.enabled, tt.isDocker, "")
			t.Setenv("GOOGLE_SHEETS_AUTO_EXPORT", tt.autoExport)
			if got := AutoExportAllowed(); got != tt.want {
				t.Errorf("AutoExportAllowed() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestDriveCreateHelpersRefuseOnADevCheckout(t *testing.T) {
	pinWriteEnv(t, "true", "", "")
	ctx := context.Background()
	helpers := map[string]func() (string, error){
		"CreateSpreadsheet":         func() (string, error) { return CreateSpreadsheet(ctx, "Title") },
		"CreateSpreadsheetInFolder": func() (string, error) { return CreateSpreadsheetInFolder(ctx, "parent", "Title") },
		"FindOrCreateFolder":        func() (string, error) { return FindOrCreateFolder(ctx, "parent", "2026") },
	}
	for name, call := range helpers {
		if _, err := call(); !errors.Is(err, ErrWritesRefused) {
			t.Errorf("%s: err = %v, want ErrWritesRefused", name, err)
		}
	}
}

// Reads stay on IsEnabled: a dev checkout with Sheets on still searches Drive (here it gets as
// far as the missing key file).
func TestDriveSearchIsNotGuardedByTheWriteRule(t *testing.T) {
	pinWriteEnv(t, "true", "", "")
	_, err := FindSpreadsheetInFolder(context.Background(), "parent", "Title")
	if err == nil || errors.Is(err, ErrWritesRefused) {
		t.Errorf("err = %v, want the credentials error a read reaches", err)
	}
}
