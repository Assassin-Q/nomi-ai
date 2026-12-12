package bootstrap

import (
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/workspace/computer/mcpserve"
	"os"
	"testing"
)

func TestMainchatContextBackendIsolation(t *testing.T) {
	srv := mcpserve.New(mcpserve.Options{Dir: t.TempDir()})
	if err := srv.Start(); err != nil {
		t.Fatal(err)
	}
	prev := contextMcpSrv
	contextMcpSrv = srv
	defer func() { contextMcpSrv = prev; srv.Close() }()
	launch := mainchatContextMcp(nil)
	first := launch("c", "claude", "Claude Code", false)
	next := launch("c", "codex", "Codex", true)
	other := launch("c2", "codex", "Codex", false)
	if first == nil || next == nil || other == nil {
		t.Fatal("missing MCP launch")
	}
	if _, err := os.Stat(first.Args[1]); err != nil {
		t.Fatal("preparing new backend revoked source")
	}
	first.OnRelease()
	if _, err := os.Stat(next.Args[1]); err != nil {
		t.Fatal("release revoked replacement")
	}
	revokeMainchatContext("c")
	if _, err := os.Stat(next.Args[1]); !os.IsNotExist(err) {
		t.Fatal("conversation credential survived deletion")
	}
	if _, err := os.Stat(other.Args[1]); err != nil {
		t.Fatal("unrelated credential lost")
	}
}
