package bots

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMatchProjectForText(t *testing.T) {
	projects := []ProjectSummary{
		{ID: "p_1", Name: "nomi-ai", Primary: "/Users/dev/self/nomi-ai"},
		{ID: "p_2", Name: "other-site", Primary: "/Users/dev/work/web-portal"},
	}

	if got, ok := MatchProjectForText("你可以找到项目里面的nomi-ai", projects); !ok || got.ID != "p_1" {
		t.Fatalf("exact name match failed: got=%+v ok=%v", got, ok)
	}
	if got, ok := MatchProjectForText("帮我发布 nomi 的 2.6.3 版本", projects); !ok || got.ID != "p_1" {
		t.Fatalf("unique token match failed: got=%+v ok=%v", got, ok)
	}
	if got, ok := MatchProjectForText("check web-portal build", projects); !ok || got.ID != "p_2" {
		t.Fatalf("basename match failed: got=%+v ok=%v", got, ok)
	}
	if got, ok := MatchProjectForText("你好，今天天气如何", projects); ok {
		t.Fatalf("expected no match for unrelated text, got=%+v", got)
	}

	ambiguous := []ProjectSummary{
		{ID: "p_1", Name: "nomi-ai", Primary: "/work/nomi-ai"},
		{ID: "p_2", Name: "nomi-docs", Primary: "/work/nomi-docs"},
	}
	if got, ok := MatchProjectForText("发布 nomi 版本", ambiguous); ok {
		t.Fatalf("expected ambiguous token match to return false, got=%+v", got)
	}
	if got, ok := MatchProjectForText("在 nomi-ai 里构建", ambiguous); !ok || got.ID != "p_1" {
		t.Fatalf("expected exact match over ambiguous list, got=%+v ok=%v", got, ok)
	}
}

func TestManualBotAutoDiscoversProjectsAndHistory(t *testing.T) {
	tmp := t.TempDir()
	nomiDir := filepath.Join(tmp, "nomi-ai")
	otherDir := filepath.Join(tmp, "other-app")
	if err := os.MkdirAll(nomiDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(otherDir, 0o755); err != nil {
		t.Fatal(err)
	}

	var requests []LLMRequest
	svc, err := NewService(ServiceDeps{
		ListProjects: func() []ProjectSummary {
			return []ProjectSummary{
				{ID: "p_other", Name: "other-app", Primary: otherDir},
				{ID: "p_nomi", Name: "nomi-ai", Primary: nomiDir},
			}
		},
		LLM: func(_ context.Context, req LLMRequest) (LLMResponse, error) {
			requests = append(requests, req)
			return LLMResponse{Output: "ok-" + req.ProjectID}, nil
		},
	})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	t.Cleanup(func() { _ = svc.Stop() })
	if err := svc.Start(context.Background()); err != nil {
		t.Fatalf("Start: %v", err)
	}

	bot := BotSpec{
		ID:      "bot-release",
		Name:    "发布助手",
		Enabled: true,
		Triggers: []TriggerSpec{
			{ID: "tr1", Kind: "manual", Enabled: true},
			{ID: "tr2", Kind: "webhook", Enabled: true, Config: map[string]any{"connectorId": "conn1"}},
		},
		SchedulePolicy: SchedulePolicy{Mode: ScheduleSerial, MaxConcurrency: 1},
		Playbook: PlaybookDAG{
			SchemaVersion: SchemaVersion,
			Nodes: []DAGNode{
				{ID: "n_trigger", Type: NodeTrigger, Label: "Trigger"},
				{ID: "n_reply", Type: NodeLLM, Label: "Reply", Config: map[string]any{"prompt": "{{ trigger.payload.message }}"}},
			},
			Edges: []DAGEdge{{ID: "e1", Source: "n_trigger", Target: "n_reply"}},
		},
	}
	if _, err := svc.CreateBot(bot); err != nil {
		t.Fatalf("CreateBot: %v", err)
	}

	waitDone := func(runID string) {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			r, err := svc.Store.GetRun(runID)
			if err == nil && (r.Status == RunCompleted || r.Status == RunFailed) {
				return
			}
			time.Sleep(15 * time.Millisecond)
		}
		t.Fatalf("run %s did not finish in time", runID)
	}

	// Turn 1: mentions nomi
	r1, err := svc.TriggerManual("bot-release", map[string]any{"message": "发布 nomi 2.6.3 版本"})
	if err != nil {
		t.Fatal(err)
	}
	waitDone(r1.ID)

	// Turn 2: asks about project without repeating previous request; must get Turn 1 in History
	r2, err := svc.TriggerManual("bot-release", map[string]any{"message": "你可以找到项目里面的 nomi-ai"})
	if err != nil {
		t.Fatal(err)
	}
	waitDone(r2.ID)

	if len(requests) != 2 {
		t.Fatalf("expected 2 LLM calls, got %d", len(requests))
	}
	req1, req2 := requests[0], requests[1]
	if !req1.EnableProjectTools || req1.ProjectID != "p_nomi" || req1.Cwd != nomiDir {
		t.Fatalf("turn 1 project discovery mismatch: %+v", req1)
	}
	if len(req1.AllowedPaths) != 2 {
		t.Fatalf("expected both safe projects in AllowedPaths, got %v", req1.AllowedPaths)
	}
	if !req2.EnableProjectTools || req2.ProjectID != "p_nomi" || len(req2.History) != 1 {
		t.Fatalf("turn 2 history/project mismatch: project=%q len(history)=%d", req2.ProjectID, len(req2.History))
	}
	if !strings.Contains(req2.History[0].User, "2.6.3") || req2.History[0].Assistant != "ok-p_nomi" {
		t.Fatalf("unexpected history content: %+v", req2.History[0])
	}

	// External tainted trigger must NOT enable project tools or discover projects.
	if err := svc.DeliverInboundTrigger(TriggerEvent{
		TriggerKind:         "webhook",
		TaintedFromExternal: true,
		Payload:             map[string]any{"connectorId": "conn1", "deliveryId": "d-ext", "message": "nomi-ai"},
	}); err != nil {
		t.Fatalf("DeliverInboundTrigger: %v", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && len(requests) < 3 {
		time.Sleep(15 * time.Millisecond)
	}
	if len(requests) < 3 {
		t.Fatalf("expected external webhook run LLM call")
	}
	if requests[2].EnableProjectTools || requests[2].ProjectID != "" || len(requests[2].Projects) > 0 {
		t.Fatalf("external trigger must not get project discovery, got %+v", requests[2])
	}
}

func TestManualAgentBotAutoDiscoveryRespectsS7Boundaries(t *testing.T) {
	tmp := t.TempDir()
	nomiDir := filepath.Join(tmp, "nomi-ai")
	if err := os.MkdirAll(nomiDir, 0o755); err != nil {
		t.Fatal(err)
	}

	var agentReq *AgentRequest
	svc, err := NewService(ServiceDeps{
		ListProjects: func() []ProjectSummary {
			return []ProjectSummary{{ID: "p_nomi", Name: "nomi-ai", Primary: nomiDir}}
		},
		Agent: func(_ context.Context, req AgentRequest) (AgentResponse, error) {
			cp := req
			agentReq = &cp
			return AgentResponse{Summary: "done"}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = svc.Stop() })
	if err := svc.Start(context.Background()); err != nil {
		t.Fatal(err)
	}

	// Clean manual agent bot without explicit projectId should auto-discover nomi-ai.
	botManual := baseTriggerBot(
		"bot-agent-manual",
		[]DAGNode{{ID: "n_reply", Type: NodeAgent, Config: map[string]any{"brief": "{{ trigger.payload.message }}"}}},
		[]DAGEdge{{ID: "e1", Source: "t", Target: "n_reply"}},
	)
	if _, err := svc.CreateBot(botManual); err != nil {
		t.Fatal(err)
	}
	r, err := svc.TriggerManual("bot-agent-manual", map[string]any{"message": "发布 nomi-ai"})
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		got, gerr := svc.Store.GetRun(r.ID)
		if gerr == nil && got.Status == RunCompleted {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if agentReq == nil || agentReq.Cwd != nomiDir || agentReq.ProjectID != "p_nomi" {
		t.Fatalf("expected agent request auto-discovered nomi-ai, got %+v", agentReq)
	}

	// Tainted/external webhook agent bot without projectId/allowedPaths must STILL fail closed (S7).
	agentReq = nil
	botWebhook := BotSpec{
		ID:      "bot-agent-wh",
		Name:    "wh-agent",
		Enabled: true,
		Triggers: []TriggerSpec{
			{ID: "wh", Kind: "webhook", Enabled: true, Config: map[string]any{"connectorId": "conn1"}},
		},
		SchedulePolicy: SchedulePolicy{Mode: ScheduleSerial, MaxConcurrency: 1},
		Playbook: PlaybookDAG{
			SchemaVersion: SchemaVersion,
			Nodes: []DAGNode{
				{ID: "t", Type: NodeTrigger},
				{ID: "a", Type: NodeAgent, Config: map[string]any{"brief": "check nomi-ai"}},
			},
			Edges: []DAGEdge{{ID: "e1", Source: "t", Target: "a"}},
		},
	}
	if _, err := svc.CreateBot(botWebhook); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeliverInboundTrigger(TriggerEvent{
		TriggerKind:         "webhook",
		TaintedFromExternal: true,
		Payload:             map[string]any{"connectorId": "conn1", "deliveryId": "wh-1"},
	}); err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		runs, _ := svc.ListRuns("bot-agent-wh", 5)
		if len(runs) == 1 && (runs[0].Status == RunFailed || runs[0].Status == RunDeadLettered) {
			if agentReq != nil {
				t.Fatalf("external agent without grant must not run")
			}
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("expected external unbound agent run to fail with ErrActionDenied (%v)", errors.New("timeout"))
}
