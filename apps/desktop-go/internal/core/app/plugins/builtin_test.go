package plugins

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

func writeSampleBuiltinCanvasPlugin(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(dir, "ui"), 0o700); err != nil {
		t.Fatal(err)
	}
	manifest := `{
  "schemaVersion": 1,
  "id": "nomi.studio.canvas",
  "version": "1.0.0",
  "name": {"zh": "空间画板", "en": "Spatial Canvas"},
  "permissions": ["bridge:studio.read", "bridge:studio.write"],
  "contributes": {
    "studios": [{
      "studioType": "ui-canvas",
      "id": "main-canvas",
      "title": {"zh": "空间画板", "en": "Spatial Canvas"},
      "icon": "icon.svg",
      "entry": "ui/index.html"
    }]
  }
}`
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "icon.svg"), []byte(`<svg viewBox="0 0 24 24"></svg>`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "ui", "index.html"), []byte(`<!doctype html><html><body>ok</body></html>`), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestBuiltinPluginUnderMarketplaceOnly(t *testing.T) {
	root := t.TempDir()
	builtinDir := filepath.Join(t.TempDir(), "nomi.studio.canvas")
	writeSampleBuiltinCanvasPlugin(t, builtinDir)

	svc := NewMarketplaceOnly(root, nil)
	got, err := svc.RegisterBuiltinDir(builtinDir)
	if err != nil {
		t.Fatalf("RegisterBuiltinDir failed: %v", err)
	}
	if !got.Enabled || got.RequiresMarketplaceInstall {
		t.Fatalf("expected builtin plugin enabled without marketplace block: %+v", got)
	}
	if len(got.ResolvedStudios) != 1 || got.ResolvedStudios[0].URL != "plugin://nomi.studio.canvas/ui/index.html" {
		t.Fatalf("unexpected resolved studios: %+v", got.ResolvedStudios)
	}
	if svc.ResolveRoot("nomi.studio.canvas") == "" {
		t.Fatalf("expected ResolveRoot to return builtin dir")
	}

	// Safe Mode blocks asset resolution immediately.
	svc.SetSafeMode(true)
	if svc.ResolveRoot("nomi.studio.canvas") != "" {
		t.Fatalf("expected empty ResolveRoot under safe mode")
	}
	svc.SetSafeMode(false)

	// Builtin plugins cannot be uninstalled, but can be disabled and stay disabled across restart.
	if err := svc.Uninstall("nomi.studio.canvas"); err == nil {
		t.Fatalf("expected Uninstall to reject builtin plugin")
	}
	if _, err := svc.SetEnabled("nomi.studio.canvas", false); err != nil {
		t.Fatalf("SetEnabled(false) failed: %v", err)
	}

	// Restarting without calling RegisterBuiltinDir keeps unclaimed entries locked down in marketplaceOnly mode.
	svcUnclaimed := NewMarketplaceOnly(root, nil)
	listed := svcUnclaimed.List()
	if len(listed) != 1 || listed[0].Enabled || !listed[0].RequiresMarketplaceInstall {
		t.Fatalf("expected unclaimed entry disabled with RequiresMarketplaceInstall: %+v", listed)
	}
	if svcUnclaimed.ResolveRoot("nomi.studio.canvas") != "" {
		t.Fatalf("expected empty ResolveRoot when entry is unclaimed after restart")
	}

	// Re-enabling restores builtinDisabled=false across subsequent restarts.
	svc2 := NewMarketplaceOnly(root, nil)
	got2, err := svc2.RegisterBuiltinDir(builtinDir)
	if err != nil {
		t.Fatalf("RegisterBuiltinDir after restart failed: %v", err)
	}
	if got2.Enabled {
		t.Fatalf("expected disabled preference to persist across restart")
	}
	if _, err := svc2.SetEnabled("nomi.studio.canvas", true); err != nil {
		t.Fatalf("SetEnabled(true) failed: %v", err)
	}
	svc3 := NewMarketplaceOnly(root, nil)
	got3, err := svc3.RegisterBuiltinDir(builtinDir)
	if err != nil {
		t.Fatalf("RegisterBuiltinDir after re-enable failed: %v", err)
	}
	if !got3.Enabled {
		t.Fatalf("expected re-enabled builtin plugin to stay enabled across restart")
	}

	// Tampered registry.json with enabled:true for an unclaimed non-marketplace entry must stay blocked.
	regPath := filepath.Join(root, "registry.json")
	if raw, err := os.ReadFile(regPath); err == nil {
		tampered := strings.ReplaceAll(string(raw), `"enabled":false`, `"enabled":true`)
		if err := os.WriteFile(regPath, []byte(tampered), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	svcTampered := NewMarketplaceOnly(root, nil)
	for _, p := range svcTampered.List() {
		if p.Enabled || !p.RequiresMarketplaceInstall {
			t.Fatalf("expected tampered unclaimed entry disabled: %+v", p)
		}
	}
	if svcTampered.ResolveRoot("nomi.studio.canvas") != "" {
		t.Fatalf("expected empty ResolveRoot for tampered unclaimed entry")
	}

	// Unverified non-marketplace directory mount must still be rejected.
	if _, err := svc3.MountDevDir(builtinDir); err == nil {
		t.Fatalf("expected MountDevDir to stay rejected under marketplaceOnly")
	}
}

func TestRegisterBuiltinFSAndDevDirPrecedence(t *testing.T) {
	root := t.TempDir()
	svc := NewMarketplaceOnly(root, nil)
	memFS := fstest.MapFS{
		"manifest.json": {Data: []byte(`{
  "schemaVersion": 1,
  "id": "nomi.studio.canvas",
  "version": "1.0.0",
  "name": {"zh": "空间画板", "en": "Spatial Canvas"},
  "permissions": ["bridge:studio.read"],
  "contributes": {
    "studios": [{
      "studioType": "ui-canvas",
      "id": "main-canvas",
      "title": {"zh": "空间画板", "en": "Spatial Canvas"},
      "entry": "ui/index.html"
    }]
  }
}`)},
		"ui/index.html": {Data: []byte(`<!doctype html><html><body>fs</body></html>`)},
	}
	got, err := svc.RegisterBuiltinFS(memFS)
	if err != nil {
		t.Fatalf("RegisterBuiltinFS failed: %v", err)
	}
	if !got.Enabled || svc.ResolveRoot("nomi.studio.canvas") == "" {
		t.Fatalf("expected embedded builtin plugin active: %+v", got)
	}

	// Mounting an official workspace dir after embedded FS overrides the resolved root.
	devDir := filepath.Join(t.TempDir(), "nomi.studio.canvas")
	writeSampleBuiltinCanvasPlugin(t, devDir)
	realDevDir, err := filepath.EvalSymlinks(devDir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RegisterBuiltinDir(devDir); err != nil {
		t.Fatalf("RegisterBuiltinDir override failed: %v", err)
	}
	if gotRoot := svc.ResolveRoot("nomi.studio.canvas"); gotRoot != realDevDir {
		t.Fatalf("expected dev dir %q to override embedded FS, got %q", realDevDir, gotRoot)
	}
}
func TestLibraryOptIn(t *testing.T) {
	root := t.TempDir()
	for _, want := range []bool{false, true, false} {
		s := NewMarketplaceOnly(root, nil)
		if err := s.RegisterLibrary(); err != nil {
			t.Fatal(err)
		}
		if enabled, auto := s.LibraryState(); enabled != want || auto != want {
			t.Fatalf("want enabled=%v, got %v/%v", want, enabled, auto)
		}
		s.SetSafeMode(true)
		if enabled, _ := s.LibraryState(); enabled {
			t.Fatal("enabled in safe mode")
		}
		s.SetSafeMode(false)
		if _, err := s.SetEnabled(LibraryID, !want); err != nil {
			t.Fatal(err)
		}
	}
}
