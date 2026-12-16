package bgproc

import (
	"os"
	"sync"
	"testing"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/coding/agents"
)

type fakeFileInfo struct{}

func (fakeFileInfo) Name() string       { return "token.json" }
func (fakeFileInfo) Size() int64        { return 10 }
func (fakeFileInfo) Mode() os.FileMode  { return 0o600 }
func (fakeFileInfo) ModTime() time.Time { return time.Time{} }
func (fakeFileInfo) IsDir() bool        { return false }
func (fakeFileInfo) Sys() any           { return nil }

func TestExtractMcpTokenPathWithSpacesAndQuotes(t *testing.T) {
	cases := []struct {
		name string
		cmd  string
		want string
	}{
		{
			name: "macos application support with spaces",
			cmd:  `/Applications/Nomi.app/Contents/MacOS/Nomi --context-mcp /Users/botycookie/Library/Application Support/Nomi/harness/context-mcp/deadbeef.json`,
			want: `/Users/botycookie/Library/Application Support/Nomi/harness/context-mcp/deadbeef.json`,
		},
		{
			name: "quoted token path",
			cmd:  `/Applications/Nomi.app/Contents/MacOS/Nomi --computer-mcp "/Users/dev/Application Support/Nomi/computer-mcp/1234.json" --extra`,
			want: `/Users/dev/Application Support/Nomi/computer-mcp/1234.json`,
		},
		{
			name: "equals flag syntax",
			cmd:  `Nomi --swarm-mcp=/tmp/nomi/swarm-mcp/abcd.json`,
			want: `/tmp/nomi/swarm-mcp/abcd.json`,
		},
		{
			name: "non token json ignored",
			cmd:  `Nomi --context-mcp /tmp/other/config.json`,
			want: ``,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			kind, path := classifyInternalHelper(agents.RawProc{Pid: 10, Cmd: tc.cmd})
			if kind != helperNomiMcpBridge {
				t.Fatalf("expected helperNomiMcpBridge, got %v", kind)
			}
			if path != tc.want {
				t.Fatalf("expected %q, got %q", tc.want, path)
			}
		})
	}
}

func TestScanAndCollectStaleScreenshotScenario(t *testing.T) {
	ws := "/Users/botycookie/ai/xy-token-api"
	liveToken := "/Users/botycookie/Library/Application Support/Nomi/harness/context-mcp/live.json"
	staleToken := "/Users/botycookie/Library/Application Support/Nomi/harness/context-mcp/stale.json"

	procs := []agents.RawProc{
		{Pid: 100, Ppid: 1, RSS: 10 << 20, Name: "Nomi", Cmd: "/Applications/Nomi.app/Contents/MacOS/Nomi"},
		// 真实工作区后台服务：应保留展示
		{Pid: 48009, Ppid: 1, RSS: 16 << 20, Name: "sh", Cmd: "sh dev.sh"},
		{Pid: 48010, Ppid: 48009, RSS: 147 << 20, Name: "air", Cmd: "air -c /Users/botycookie/ai/xy-token-api/.air.toml"},
		// 活跃标签的 codex 及其活着的辅助进程：不展示也不清理
		{Pid: 50000, Ppid: 100, RSS: 40 << 20, Name: "codex", Cmd: "codex app-server"},
		{Pid: 50001, Ppid: 50000, RSS: 15 << 20, Name: "Nomi", Cmd: "Nomi --context-mcp " + liveToken},
		{Pid: 50002, Ppid: 50000, RSS: 7 << 20, Name: "node_repl", Cmd: "node_repl"},
		// 外部终端里活跃 codex 下的 node_repl（不在 AllTabPids 但有 classifiedAgent 祖先）：不展示也不清理
		{Pid: 60000, Ppid: 1, RSS: 35 << 20, Name: "codex", Cmd: "codex"},
		{Pid: 60001, Ppid: 60000, RSS: 7 << 20, Name: "node_repl", Cmd: "node_repl"},
		// 截图中对应的 3 个已残留孤儿辅助进程（ppid=1 或 token 失效）：不展示且必须进入 stale
		{Pid: 79169, Ppid: 1, RSS: 15 << 20, Name: "Nomi", Cmd: "Nomi --context-mcp " + staleToken},
		{Pid: 79171, Ppid: 1, RSS: 7 << 20, Name: "node_repl", Cmd: "node_repl"},
		{Pid: 79172, Ppid: 1, RSS: 7 << 20, Name: "node_repl", Cmd: "node_repl --require-browser-access"},
	}

	meta := map[int]procBasicMeta{
		48009: {cwd: ws, envTabID: "tab-1", envWorkspaceCwd: ws},
		48010: {cwd: ws, envTabID: "tab-1", envWorkspaceCwd: ws},
		50001: {cwd: ws, envTabID: "tab-1", envWorkspaceCwd: ws},
		50002: {cwd: ws, envTabID: "tab-1", envWorkspaceCwd: ws},
		60001: {cwd: ws},
		79169: {cwd: ws, envTabID: "tab-old", envWorkspaceCwd: ws},
		79171: {cwd: ws, envTabID: "tab-old", envWorkspaceCwd: ws},
		79172: {cwd: ws},
	}

	got, stale, _ := ScanAndCollectStale(ScanInput{
		Platform:     "darwin",
		SelfPid:      100,
		WorkspaceDir: ws,
		TabID:        "tab-1",
		TabPids:      []int{50000},
		AllTabPids:   map[string][]int{"tab-1": {50000}},
		ReadTable: func(string, time.Duration) *agents.ProcTable {
			return agents.NewProcTable(procs)
		},
		ReadMeta: func([]int) map[int]procBasicMeta { return meta },
		ReadExtras: func(pid int) ([]int, string) {
			if pid == 48010 {
				return []int{3000, 5173}, ""
			}
			return nil, ""
		},
		StatFile: func(path string) (os.FileInfo, error) {
			if path == liveToken {
				return fakeFileInfo{}, nil
			}
			return nil, os.ErrNotExist
		},
	})

	if len(got) != 1 || got[0].Pid != 48009 {
		t.Fatalf("expected only sh dev.sh (pid 48009), got %+v", got)
	}

	gotStale := map[int]bool{}
	for _, s := range stale {
		gotStale[s.Pid] = true
	}
	for _, wantPid := range []int{79169, 79171, 79172} {
		if !gotStale[wantPid] {
			t.Fatalf("expected pid %d in stale list, got %+v", wantPid, stale)
		}
	}
	if len(stale) != 3 {
		t.Fatalf("expected exactly 3 stale helpers, got %+v", stale)
	}
}

func TestFindGlobalStaleHelpersAndReapStale(t *testing.T) {
	staleToken := "/tmp/nomi/context-mcp/dead.json"
	procs := []agents.RawProc{
		{Pid: 100, Ppid: 1, Name: "Nomi", Cmd: "/Applications/Nomi.app/Contents/MacOS/Nomi"},
		{Pid: 901, Ppid: 1, StartTime: 11, Name: "Nomi", Cmd: "Nomi --context-mcp " + staleToken},
		{Pid: 902, Ppid: 1, StartTime: 22, Name: "node_repl", Cmd: "node_repl"},
		// 无 Nomi 环境标记的外部孤儿 node_repl：全局扫描不应越界清理
		{Pid: 903, Ppid: 1, Name: "node_repl", Cmd: "node_repl"},
	}

	var readMetaPids []int
	stale := FindGlobalStaleHelpers(ScanInput{
		Platform: "darwin",
		SelfPid:  100,
		ReadTable: func(string, time.Duration) *agents.ProcTable {
			return agents.NewProcTable(procs)
		},
		ReadMeta: func(pids []int) map[int]procBasicMeta {
			readMetaPids = append([]int(nil), pids...)
			return map[int]procBasicMeta{
				901: {},
				902: {envTabID: "tab-old"},
				903: {cwd: "/Users/other/project"},
			}
		},
		StatFile: func(string) (os.FileInfo, error) { return nil, os.ErrNotExist },
	})

	if len(readMetaPids) != 3 {
		t.Fatalf("expected ReadMeta called only for 3 helper hits, got %v", readMetaPids)
	}
	if len(stale) != 2 || stale[0].Pid != 901 || stale[1].Pid != 902 {
		t.Fatalf("expected pids 901 and 902, got %+v", stale)
	}

	type killCall struct {
		pid int
		sig string
	}
	var mu sync.Mutex
	var calls []killCall

	reads := 0
	killed := ReapStale(stale, ReapOptions{
		SelfPid:   100,
		Platform:  "darwin",
		KillGrace: 20 * time.Millisecond,
		KillFn: func(pid int, sig string) error {
			mu.Lock()
			calls = append(calls, killCall{pid: pid, sig: sig})
			mu.Unlock()
			return nil
		},
		ReadTable: func(string, time.Duration) *agents.ProcTable {
			reads++
			if reads == 1 {
				return agents.NewProcTable(procs)
			}
			// 902 已被同名、同命令行的另一个进程复用。
			return agents.NewProcTable([]agents.RawProc{
				{Pid: 901, Ppid: 1, StartTime: 11, Name: "Nomi", Cmd: "Nomi --context-mcp " + staleToken},
				{Pid: 902, Ppid: 1, StartTime: 99, Name: "node_repl", Cmd: "node_repl"},
			})
		},
	})
	if len(killed) != 2 {
		t.Fatalf("expected 2 killed pids, got %v", killed)
	}

	time.Sleep(60 * time.Millisecond)

	mu.Lock()
	defer mu.Unlock()
	var sigKill901, sigKill902 bool
	for _, c := range calls {
		if c.sig == "SIGKILL" && c.pid == 901 {
			sigKill901 = true
		}
		if c.sig == "SIGKILL" && c.pid == 902 {
			sigKill902 = true
		}
	}
	if !sigKill901 {
		t.Fatalf("expected SIGKILL for unexited pid 901, got %+v", calls)
	}
	if sigKill902 {
		t.Fatalf("must not SIGKILL reused pid 902, got %+v", calls)
	}
}

func TestReapStaleRejectsReusedOrUnknownIdentityBeforeTerm(t *testing.T) {
	stale := []StaleHelper{{Pid: 41, Cmd: "node_repl", StartTime: 3}, {Pid: 42, Cmd: "node_repl"}, {Pid: 43, Cmd: "node_repl", StartTime: 5}}
	ReapStale(stale, ReapOptions{
		SelfPid: 100, KillGrace: -1,
		ReadTable: func(_ string, age time.Duration) *agents.ProcTable {
			if age != 0 {
				t.Fatal("expected uncached snapshot")
			}
			return agents.NewProcTable([]agents.RawProc{
				{Pid: 41, Cmd: "node_repl", StartTime: 4},
				{Pid: 42, Cmd: "node_repl"},
				{Pid: 43, Cmd: "other", StartTime: 5},
			})
		},
		KillFn: func(pid int, sig string) error {
			t.Fatalf("unexpected %s for %d", sig, pid)
			return nil
		},
	})
}
