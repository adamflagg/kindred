package testapp

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"sort"
	"testing"
)

// TemplateFingerprint hashes every file of key's template dir, so a test can
// prove a clone's writes never reach the template.
func TemplateFingerprint(tb testing.TB, key string) string {
	tb.Helper()
	tplMu.Lock()
	tpl := tpls[key]
	tplMu.Unlock()
	if tpl == nil || tpl.dir == "" {
		tb.Fatalf("no template built for %q", key)
	}
	var names []string
	if err := filepath.WalkDir(tpl.dir, func(path string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			names = append(names, path)
		}
		return err
	}); err != nil {
		tb.Fatalf("walk template: %v", err)
	}
	sort.Strings(names)
	h := sha256.New()
	for _, name := range names {
		b, err := os.ReadFile(name)
		if err != nil {
			tb.Fatalf("read %s: %v", name, err)
		}
		h.Write([]byte(name))
		h.Write(b)
	}
	return hex.EncodeToString(h.Sum(nil))
}
