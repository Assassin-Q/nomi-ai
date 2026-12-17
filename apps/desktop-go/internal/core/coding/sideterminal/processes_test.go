package sideterminal

import (
	"testing"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/coding/bgproc"
)

func TestFilterReapTargetsCooldown(t *testing.T) {
	mgr := New(Deps{})
	base := time.Date(2026, 12, 16, 16, 0, 0, 0, time.UTC)
	stale := []bgproc.StaleHelper{
		{Pid: 79169, Cmd: "Nomi --context-mcp /tmp/a.json", Kind: "nomi-mcp-bridge"},
		{Pid: 79171, Cmd: "node_repl", Kind: "cli-node-repl"},
	}

	first := mgr.filterReapTargets(stale, base)
	if len(first) != 2 {
		t.Fatalf("expected 2 targets on first pass, got %d", len(first))
	}

	second := mgr.filterReapTargets(stale, base.Add(4*time.Second))
	if len(second) != 0 {
		t.Fatalf("expected 0 targets within cooldown, got %+v", second)
	}

	third := mgr.filterReapTargets(stale, base.Add(reapCooldown+time.Second))
	if len(third) != 2 {
		t.Fatalf("expected 2 targets after cooldown expires, got %d", len(third))
	}
}
