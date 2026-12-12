package host

import (
	"context"
	"errors"
	"os"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/cliplugins/builtin"
	cr "github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/chat/conversationruntime"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/chat/convstore"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/chat/mainchat"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/chat/mainchat/acprt"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/chat/mainchat/claudert"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/chat/mainchat/codexrt"
)

func TestRejectedSwitchPreservesOwner(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range builtin.Ordered {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			s := convstore.New(t.TempDir())
			const id = "switch-test"
			putConv(t, s, map[string]any{"id": id, "backend": "nomi"})
			r := mainchat.New(s, nil)
			defer r.Close()
			var f interface {
				Target(string) (cr.Target, error)
				Release(string)
				Begin(string) func(bool)
				KeepWarm(string) bool
			}
			mode := func() string { return r.ConfigFor(id, name).PermissionMode }
			switch name {
			case "claude":
				f = claudert.New(func(string) (claudert.Config, error) {
					return claudert.Config{Executable: exe, Cwd: dir, ConfigDir: dir, PermissionMode: mode()}, nil
				})
			case "codex":
				f = codexrt.New(func(string) (codexrt.Config, error) {
					return codexrt.Config{Executable: exe, Cwd: dir, ConfigDir: dir, PermissionMode: mode()}, nil
				})
			default:
				f = acprt.New(name, func(string) (acprt.Config, error) {
					return acprt.Config{BackendID: name, Executable: exe, Cwd: dir, ConfigDir: dir, PermissionMode: mode()}, nil
				})
			}
			modes := managedPermissionModesLookup(name)
			if len(modes) < 2 {
				t.Fatal("need two permission modes")
			}
			calls := 0
			r.RegisterStaged(name, func(id string) (cr.Target, error) { calls++; return f.Target(id) }, f.Release, f.Begin, f.KeepWarm)
			if err := r.AdoptWithOptions(id, name, true, mainchat.SwitchOptions{PermissionMode: modes[0]}); err != nil {
				t.Fatal(err)
			}
			first, err := f.Target(id)
			if err != nil {
				t.Fatal(err)
			}
			st, err := r.State(id)
			if err != nil {
				t.Fatal(err)
			}
			bad := st.Generation + 1
			before := calls
			opt := mainchat.SwitchOptions{Backend: name, Confirm: true, ExpectedGeneration: &bad, PermissionMode: modes[1]}
			_, err = r.Switch(context.Background(), id, opt)
			if !errors.Is(err, cr.ErrStaleEvent) || calls != before {
				t.Fatalf("stale selection resolved a target: %v", err)
			}
			opt.ExpectedGeneration = &st.Generation
			opt.PermissionMode = "invalid-mode"
			if _, err = r.Switch(context.Background(), id, opt); err == nil || calls == before {
				t.Fatalf("expected rejection after preparation: %v", err)
			}
			restored, err := f.Target(id)
			if err != nil || restored.Runtime != first.Runtime {
				t.Fatalf("source owner lost after rejection: %v", err)
			}
			opt.PermissionMode = modes[1]
			if _, err = r.Switch(context.Background(), id, opt); err != nil {
				t.Fatal(err)
			}
			selected, err := f.Target(id)
			if err != nil || selected.Runtime == first.Runtime {
				t.Fatalf("replacement not committed: %v", err)
			}
		})
	}
}

func TestStagedGatewayBinding(t *testing.T) {
	gw, model := newTestGatewayForSource(t)
	cache := newManagedLaunchCache(gw)
	const id = "stage"
	defer cache.releaseConv(id)
	get := func(effort string) {
		t.Helper()
		if _, err := cache.acquireThirdParty("codex", id, model, effort, "", nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	get("medium")
	for _, commit := range []bool{false, true, true} {
		old := cache.entries[id+"|codex"]
		finish := cache.begin(id, "codex")
		effort := "high"
		if old.effort == effort {
			effort = "medium"
		}
		get(effort)
		next := *cache.pending[id+"|codex"]
		has := func(e cachedTabLaunch) bool { return gw.Tabs().Has("codex", e.tab) }
		if !has(old) || !has(next) || old.tab == next.tab {
			t.Fatal("candidate invalidated active credential")
		}
		finish(commit)
		if has(old) == commit || has(next) != commit {
			t.Fatalf("wrong binding after commit=%v", commit)
		}
	}
}

func TestGatewayAlternateSlotRestoredAfterRelease(t *testing.T) {
	gw, model := newTestGatewayForSource(t)
	cache := newManagedLaunchCache(gw)
	const id = "restore"
	defer cache.releaseConv(id)
	pref := mainchat.RuntimeConfig{Source: "thirdParty", Model: model, Effort: "medium"}
	launch := func() string {
		t.Helper()
		finish := cache.begin(id, "claude")
		cfg, err := applyManagedSource("claude", id, t.TempDir(), pref, Deps{Gateway: gw}, cache)
		finish(err == nil)
		if err != nil {
			t.Fatal(err)
		}
		return cfg.ConfigDir
	}
	first := launch()
	pref.Effort = "high"
	second := launch()
	if first == second || second == "" {
		t.Fatal("replacement did not isolate its config directory")
	}
	cache.releaseConv(id)
	pref.RestoredConfigDir = second
	if launch() != second {
		t.Fatal("reopened session used a different gateway directory")
	}
}
