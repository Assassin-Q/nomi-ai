package bootstrap

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/ai/bundleigbase/tools"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/projects"
	u "github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func TestRegisterProjectToolsAndManualBotInteractiveRun(t *testing.T) {
	tmp := t.TempDir()
	repoDir := filepath.Join(tmp, "nomi-ai")
	if err := os.MkdirAll(repoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	realRepoDir, err := filepath.EvalSymlinks(repoDir)
	if err != nil {
		realRepoDir = repoDir
	}

	projs := projects.New(projects.Deps{
		File: filepath.Join(tmp, "projects.json"),
		Check: func(dir string) (string, string) {
			abs, aerr := filepath.Abs(dir)
			if aerr != nil {
				return "", aerr.Error()
			}
			if real, rerr := filepath.EvalSymlinks(abs); rerr == nil {
				return real, ""
			}
			return abs, ""
		},
	})
	if _, err := projs.Create("nomi-ai", repoDir, nil); err != nil {
		t.Fatalf("Create project: %v", err)
	}

	summaries := projectSummariesOf(projs)
	if len(summaries) != 1 || summaries[0].Name != "nomi-ai" || summaries[0].Primary != realRepoDir {
		t.Fatalf("unexpected project summaries: %+v", summaries)
	}

	reg := tools.NewInMemory()
	registerProjectTools(reg, projs)
	def, ok := reg.Get("nomi_list_projects")
	if !ok || !def.ReadOnly {
		t.Fatalf("nomi_list_projects not registered as read-only tool")
	}
	if !tools.IsRelevant(def, tools.Turn{ConversationID: "bot:b1", UserText: "你好"}) {
		t.Fatalf("expected nomi_list_projects relevant inside bot conversation")
	}
	if tools.IsRelevant(def, tools.Turn{ConversationID: "chat-1", ConvoText: "你好", UserText: "你好"}) {
		t.Fatalf("expected nomi_list_projects hidden in casual non-project Nomi chat")
	}
	if !tools.IsRelevant(def, tools.Turn{ConversationID: "chat-1", ConvoText: "查看我的项目", UserText: "查看我的项目"}) {
		t.Fatalf("expected nomi_list_projects relevant when user asks about projects")
	}

	resAny, err := def.Execute(context.Background(), map[string]any{}, tools.ExecContext{ConversationID: "bot:b1"})
	if err != nil {
		t.Fatalf("Execute nomi_list_projects: %v", err)
	}
	resObj, ok := resAny.(*u.Obj)
	if !ok || resObj.Get("ok") != true {
		t.Fatalf("unexpected result: %v", resAny)
	}

	bgRun := buildBotManualInteractiveRun(context.Background(), []string{realRepoDir}, nil)
	if bgRun.Level != 3 || bgRun.Trusted || !bgRun.AutoJudge {
		t.Fatalf("unexpected manual interactive run grant: level=%d trusted=%v autoJudge=%v", bgRun.Level, bgRun.Trusted, bgRun.AutoJudge)
	}
	if !slices.Equal(bgRun.Paths, []string{realRepoDir}) {
		t.Fatalf("unexpected confined paths: %v", bgRun.Paths)
	}
	if bgRun.Ask("workspace_run", "run", "$ git status") {
		t.Fatalf("Ask without UI broker must fail closed (false)")
	}
}
