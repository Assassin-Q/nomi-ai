package drivers

import (
	"testing"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func TestFailureHintOnlyOnceForMatchingTurn(t *testing.T) {
	child := newFakeChild()
	steers := make(chan Json, 4)
	child.setOnLine(func(msg *util.Obj) {
		if msg.Get("method") == "turn/steer" {
			steers <- util.AsObj(msg.Get("params"))
			child.send(O("jsonrpc", "2.0", "id", msg.Get("id"), "result", O()))
		}
	})
	notices, diagnostics := 0, 0
	d := NewAppServerDriver(AppServerDriverOptions{
		Child:           child,
		FailureFeedback: func(item Json) (string, string) { return "runtime hint", "localized warning" },
		MapItem: func(phase string, item Json) []Json {
			return []Json{O("type", "tool", "id", item.Get("id"))}
		},
	})
	d.On(func(e SessionEvent) {
		if e.Get("kind") != "harness" {
			return
		}
		ev := util.AsObj(e.Get("event"))
		if ev.Get("type") == "notice" && ev.Get("text") == "localized warning" {
			notices++
		}
		if ev.Get("type") == "tool" && ev.Get("output") == "localized warning" {
			diagnostics++
		}
	})
	thread := "thread"
	d.ThreadID = &thread
	for i, id := range []string{"one", "two"} {
		started := util.ResolvedFuture(struct{}{})
		d.mu.Lock()
		d.turn = &appTurn{started: started, serverID: &id}
		d.mu.Unlock()
		notify := func(threadID, turnID, status string) {
			d.onNotification("item/completed", O("threadId", threadID, "turnId", turnID,
				"item", O("type", "mcpToolCall", "id", "tool-1", "status", status)))
		}
		notify("child", id, "failed")
		notify(thread, "stale", "failed")
		notify(thread, id, "completed")
		if notices != i || diagnostics != i*2 {
			t.Fatal("unexpected hint for another turn or successful call")
		}
		notify(thread, id, "failed")
		notify(thread, id, "failed")
		if notices != i+1 || diagnostics != (i+1)*2 {
			t.Fatalf("expected one notice and two diagnostics per turn, got %d and %d", notices, diagnostics)
		}
		select {
		case p := <-steers:
			if p.Get("threadId") != thread || p.Get("expectedTurnId") != id {
				t.Fatal(util.Stringify(p))
			}
		case <-time.After(time.Second):
			t.Fatal("no steer request")
		}
	}
}
