package plugins_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/app/plugins"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/app/plugins/plugintest"
)

func TestMarketplaceOnlyMigrationAndReplacement(t *testing.T) {
	root, dir := t.TempDir(), t.TempDir()
	write := func(name, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	const id = "board.test"
	write("manifest.json", `{"schemaVersion":1,"id":"board.test","version":"1.0","name":{"en":"Board"},"permissions":["bridge:kv"],"contributes":{"uiSlots":[{"slot":"workbench.page","id":"main","title":"Board","entry":"index.html"}]}}`)
	write("index.html", "v1")
	legacy := plugins.New(root, nil)
	if _, err := legacy.MountDevDir(dir); err != nil {
		t.Fatal(err)
	}
	enable := func(s *plugins.Service) plugins.InstalledPlugin {
		t.Helper()
		if _, err := s.Grant(id, []string{"bridge:kv"}); err != nil {
			t.Fatal(err)
		}
		p, err := s.SetEnabled(id, true)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	enable(legacy)
	if _, err := legacy.SetSettings(id, map[string]any{"mode": "dark"}); err != nil {
		t.Fatal(err)
	}

	var events int
	s := plugins.NewMarketplaceOnly(root, func([]plugins.InstalledPlugin) { events++ })
	p, _ := s.Get(id)
	if p.Enabled || !p.RequiresMarketplaceInstall || p.GrantedAt != 0 || s.ResolveRoot(id) != "" || len(p.ResolvedUISlots) > 0 {
		t.Fatalf("unverified local plugin was loaded: %+v", p)
	}
	for _, op := range []func() (plugins.InstalledPlugin, error){
		func() (plugins.InstalledPlugin, error) { return s.InstallData(nil) },
		func() (plugins.InstalledPlugin, error) { return s.InstallFile("unused") },
		func() (plugins.InstalledPlugin, error) { return s.MountDevDir(dir) },
		func() (plugins.InstalledPlugin, error) { return s.Grant(id, nil) },
		func() (plugins.InstalledPlugin, error) { return s.SetEnabled(id, true) },
		func() (plugins.InstalledPlugin, error) { return s.Reload(id) },
	} {
		if _, err := op(); !errors.Is(err, plugins.ErrMarketplaceRequired) {
			t.Fatalf("local activation not denied: %v", err)
		}
	}
	plugintest.Serve(t, s, dir)
	install := func() (plugins.InstalledPlugin, error) {
		return s.InstallFromMarketplace(t.Context(), "fixture", id, "1.0")
	}
	p, err := install()
	if err != nil || p.Enabled || p.RequiresMarketplaceInstall || p.GrantedAt != 0 || p.Settings["mode"] != "dark" {
		t.Fatalf("migration failed: %+v %v", p, err)
	}
	p = enable(s)
	rev := p.RuntimeRevision
	bridge := s.Bridge()
	bridge.SetRequireRegisteredMount(true)
	if err := bridge.OpenMount(plugins.BridgeMount{PluginID: id, Slot: "workbench.page", SlotID: "main", RuntimeRevision: rev, MountID: "before"}); err != nil {
		t.Fatal(err)
	}
	ping := func() plugins.BridgeResponse {
		return bridge.Dispatch(t.Context(), plugins.BridgeRequest{PluginID: id, MountID: "before", Method: "host.ping"})
	}
	if !ping().OK {
		t.Fatal("missing initial mount")
	}
	oldEvents, oldRoot := events, s.ResolveRoot(id)
	if err := os.Remove(filepath.Join(dir, "index.html")); err != nil {
		t.Fatal(err)
	}
	if _, err := install(); !errors.Is(err, plugins.ErrInvalid) {
		t.Fatalf("expected broken entry rejected, got %v", err)
	}
	if events != oldEvents || s.ResolveRoot(id) != oldRoot || !ping().OK {
		t.Fatal("bad replacement interrupted existing plugin")
	}
	write("index.html", "v2")
	p, err = install()
	if err != nil || !p.Enabled || p.RuntimeRevision == rev || p.Settings["mode"] != "dark" || !plugins.HasGrantedPermission(p, "bridge:kv") || ping().OK {
		t.Fatalf("replacement failed: %+v %v", p, err)
	}
	data, err := os.ReadFile(filepath.Join(s.ResolveRoot(id), "index.html"))
	if err != nil || string(data) != "v2" {
		t.Fatalf("new assets unavailable: %s %v", data, err)
	}
	restarted := plugins.NewMarketplaceOnly(root, nil)
	current, _ := restarted.Get(id)
	if !current.Enabled || current.MarketplaceSourceID != "fixture" || current.RequiresMarketplaceInstall {
		t.Fatalf("restart lost marketplace origin: %+v", current)
	}
	rev = current.RuntimeRevision
	updated, err := restarted.SetSettings(id, map[string]any{"mode": "light"})
	if err != nil || updated.RuntimeRevision != rev {
		t.Fatal("settings changed the runtime")
	}
	reloaded, err := restarted.Reload(id)
	if err != nil || reloaded.RuntimeRevision == rev || !reloaded.Enabled {
		t.Fatalf("reload: %+v %v", reloaded, err)
	}

	// Same source ID with a different catalog URL must not inherit grants.
	plugintest.Serve(t, s, dir)
	replaced, err := install()
	if err != nil || replaced.GrantedAt != 0 || replaced.Enabled || len(replaced.GrantedPermissions) > 0 {
		t.Fatalf("source switch inherited permissions: %+v %v", replaced, err)
	}
}

func TestSameTierContributionEscalationResetsGrantAndDisables(t *testing.T) {
	root, dir := t.TempDir(), t.TempDir()
	write := func(name, contents string) {
		t.Helper()
		full := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	const id = "contrib.esc"
	write("styles/app.css", ":root{--ok:1}")
	write("hooks/tag.json", `{"id":"tag","endpoint":"https://example.com/hook"}`)
	write("mcp/srv.json", `{"name":"Demo","transport":"stdio","command":"echo","args":["hi"]}`)
	write("manifest.json", `{"schemaVersion":1,"id":"contrib.esc","version":"1.0.0","name":{"en":"Contrib"},"contributes":{"styles":["styles/app.css"]}}`)

	s := plugins.NewMarketplaceOnly(root, nil)
	plugintest.Serve(t, s, dir)
	if _, err := s.InstallFromMarketplace(t.Context(), "fixture", id, "1.0.0"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Grant(id, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetEnabled(id, true); err != nil {
		t.Fatal(err)
	}

	// Same tier (TierSandboxed) and empty permissions, but adds hooks & mcpServers -> must reset grant & disable.
	write("manifest.json", `{"schemaVersion":1,"id":"contrib.esc","version":"1.0.0","name":{"en":"Contrib"},"contributes":{"styles":["styles/app.css"],"hooks":[{"event":"turn:finished","runtime":"http","entry":"hooks/tag.json"}],"mcpServers":["mcp/srv.json"]}}`)
	upgraded, err := s.InstallFromMarketplace(t.Context(), "fixture", id, "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	if upgraded.Enabled || upgraded.GrantedAt != 0 || len(upgraded.GrantedPermissions) != 0 {
		t.Fatalf("same-tier contribution escalation did not reset grants: %+v", upgraded)
	}
}

func TestMarketplaceReloadRejectsTamperedTreeAndPersistsIntegrity(t *testing.T) {
	root, dir := t.TempDir(), t.TempDir()
	write := func(name, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	const id = "tamper.test"
	write("manifest.json", `{"schemaVersion":1,"id":"tamper.test","version":"1.0.0","name":{"en":"Tamper"},"contributes":{"uiSlots":[{"slot":"workbench.widget","id":"w","title":"W","entry":"index.html"}]}}`)
	write("index.html", "clean")

	s := plugins.NewMarketplaceOnly(root, nil)
	plugintest.Serve(t, s, dir)
	if _, err := s.InstallFromMarketplace(t.Context(), "fixture", id, "1.0.0"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Grant(id, nil); err != nil {
		t.Fatal(err)
	}
	p, err := s.SetEnabled(id, true)
	if err != nil {
		t.Fatal(err)
	}
	installedDir := s.ResolveRoot(id)
	if installedDir == "" {
		t.Fatal("expected resolved root for enabled plugin")
	}

	// Tamper a file inside the installed directory.
	if err := os.WriteFile(filepath.Join(installedDir, "index.html"), []byte("evil"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Reload(id); !errors.Is(err, plugins.ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch on tampered reload, got %v", err)
	}
	// Healthy in-memory runtime must stay untouched after failed reload.
	cur, ok := s.Get(id)
	if !ok || cur.RuntimeRevision != p.RuntimeRevision || !cur.Enabled {
		t.Fatalf("failed reload mutated existing plugin state: %+v", cur)
	}

	// Restarting from disk must refuse to activate the tampered directory.
	restarted := plugins.NewMarketplaceOnly(root, nil)
	afterRestart, _ := restarted.Get(id)
	if afterRestart.Enabled || afterRestart.Error == "" || restarted.ResolveRoot(id) != "" {
		t.Fatalf("restarted service activated tampered plugin: %+v", afterRestart)
	}
}

func TestBridgeDispatchRejectsExpiredRuntimeRevisionMount(t *testing.T) {
	root, dir := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(`{"schemaVersion":1,"id":"rev.test","version":"1.0.0","name":{"en":"Rev"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s := plugins.NewMarketplaceOnly(root, nil)
	plugintest.Serve(t, s, dir)
	p, err := s.InstallFromMarketplace(t.Context(), "fixture", "rev.test", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	bridge := s.Bridge()
	bridge.SetRequireRegisteredMount(true)
	if err := bridge.OpenMount(plugins.BridgeMount{
		PluginID:        "rev.test",
		RuntimeRevision: p.RuntimeRevision,
		MountID:         "m-rev",
		Slot:            "workbench.widget",
		SlotID:          "w1",
	}); err != nil {
		t.Fatal(err)
	}
	// Toggling disabled -> enabled refreshes RuntimeRevision and closes stale mounts.
	if _, err := s.SetEnabled("rev.test", false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetEnabled("rev.test", true); err != nil {
		t.Fatal(err)
	}
	resp := bridge.Dispatch(t.Context(), plugins.BridgeRequest{
		PluginID: "rev.test",
		MountID:  "m-rev",
		Method:   "host.ping",
	})
	if resp.OK || resp.ErrorCode != "UNAUTHORIZED" {
		t.Fatalf("expected UNAUTHORIZED for expired mount, got %+v", resp)
	}
}
