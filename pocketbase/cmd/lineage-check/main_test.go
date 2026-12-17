package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const exampleFile = "../../../config/session_lineages.example.json"

func runCheck(t *testing.T, args ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut bytes.Buffer
	code = run(args, &out, &errOut)
	return code, out.String(), errOut.String()
}

func writeTemp(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "session_lineages.json")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestCheckAcceptsTheExample(t *testing.T) {
	code, stdout, stderr := runCheck(t, exampleFile)
	if code != 0 {
		t.Fatalf("exit %d, want 0\nstdout: %s\nstderr: %s", code, stdout, stderr)
	}
	if !strings.Contains(stdout, "ok: 14 rows\n") || strings.Contains(stdout, "theme") {
		t.Errorf("a clean file should say `ok: 14 rows` and nothing about themes, got %q", stdout)
	}
	if stderr != "" {
		t.Errorf("a clean file prints nothing on stderr, got %q", stderr)
	}
}

func TestCheckPrintsEveryProblemAndExitsOne(t *testing.T) {
	path := writeTemp(t, `{"format_version": 1, "rows": [
		{"year": 1900, "session_cm_id": 9100001, "lineage_key": "MAIN:a"},
		{"year": 2025, "session_cm_id": 9100002, "lineage_key": "bad key", "role": "boss"}
	]}`)
	code, _, stderr := runCheck(t, path)
	if code != 1 {
		t.Fatalf("exit %d, want 1", code)
	}
	for _, want := range []string{"rows[0].year", "rows[1].lineage_key", "rows[1].role"} {
		if !strings.Contains(stderr, want) {
			t.Errorf("stderr must name %s:\n%s", want, stderr)
		}
	}
}

func TestCheckNeverEchoesAValueFromTheFile(t *testing.T) {
	path := writeTemp(t, `{"format_version": 1, "rows": [
		{"year": 2025, "session_cm_id": 987654321, "lineage_key": "zz-secret-key"}]}`)
	code, stdout, stderr := runCheck(t, path)
	if code != 1 {
		t.Fatalf("exit %d, want 1", code)
	}
	for _, secret := range []string{"zz-secret-key", "987654321"} {
		if strings.Contains(stdout+stderr, secret) {
			t.Errorf("output carries a value from the file (%q):\n%s%s", secret, stdout, stderr)
		}
	}
}

func TestCheckReportsUnknownFieldsWithoutFailing(t *testing.T) {
	path := writeTemp(t, `{"format_version": 1, "color": "x", "rows": [
		{"year": 2025, "session_cm_id": 9100001, "lineage_key": "MAIN:a", "shade": "y"}]}`)
	code, stdout, stderr := runCheck(t, path)
	if code != 0 {
		t.Fatalf("an unknown field is a warning, not a failure: exit %d\n%s%s", code, stdout, stderr)
	}
	out := stdout + stderr
	for _, want := range []string{"unknown field: color", "unknown field: rows[0].shade"} {
		if !strings.Contains(out, want) {
			t.Errorf("output must contain %q:\n%s", want, out)
		}
	}
}

func TestCheckFailsOnMalformedJSON(t *testing.T) {
	code, _, stderr := runCheck(t, writeTemp(t, `{"format_version": `))
	if code != 1 || !strings.Contains(stderr, "malformed JSON") {
		t.Errorf("exit %d, stderr %q; want 1 and a malformed JSON message", code, stderr)
	}
}

func TestCheckFailsOnAnUnreadableFile(t *testing.T) {
	code, _, stderr := runCheck(t, filepath.Join(t.TempDir(), "missing.json"))
	if code != 1 || stderr == "" {
		t.Errorf("exit %d, stderr %q; want 1 and a message", code, stderr)
	}
}

func TestCheckUsage(t *testing.T) {
	for _, args := range [][]string{nil, {"a.json", "b.json"}} {
		code, _, stderr := runCheck(t, args...)
		if code != 2 || !strings.Contains(stderr, "usage:") {
			t.Errorf("args %v: exit %d, stderr %q; want 2 and a usage line", args, code, stderr)
		}
	}
}
