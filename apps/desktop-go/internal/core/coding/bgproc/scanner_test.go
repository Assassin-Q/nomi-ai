package bgproc

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/coding/agents"
)

func TestScanAggregatesAndFiltersNoise(t *testing.T) {
	ws := "/Users/dev/project-a"
	otherWs := "/Users/dev/project-b"

	procs := []agents.RawProc{
		{Pid: 100, Ppid: 1, RSS: 10 << 20, Name: "nomi", Cmd: "/Applications/Nomi.app/Contents/MacOS/nomi"},
		{Pid: 101, Ppid: 100, RSS: 2 << 20, Name: "git", Cmd: "git status"},
		{Pid: 102, Ppid: 100, RSS: 30 << 20, Name: "codex", Cmd: "codex app-server"},
		// 当前会话派生的 .sh 脚本与子服务 node（带港口和日志）
		{Pid: 200, Ppid: 1, RSS: 4 << 20, Name: "sh", Cmd: "sh /Users/dev/project-a/scripts/preview.sh"},
		{Pid: 201, Ppid: 200, RSS: 40 << 20, Name: "node", Cmd: "node server.js --port 4173"},
		// 内置终端 shell 自身应排除，但其中运行的 vite 服务应保留
		{Pid: 300, Ppid: 100, RSS: 5 << 20, Name: "zsh", Cmd: "-zsh"},
		{Pid: 301, Ppid: 300, RSS: 25 << 20, Name: "node", Cmd: "vite --port 5173"},
		// 用户点「在终端跟踪日志」时运行的 tail -f 不应作为新的后台进程出现
		{Pid: 302, Ppid: 300, RSS: 1 << 20, Name: "tail", Cmd: "tail -n 80 -f -- /tmp/preview.log"},
		// 外部 VS Code 扩展进程不应误收
		{Pid: 400, Ppid: 1, RSS: 50 << 20, Name: "Code Helper", Cmd: "/Applications/Visual Studio Code.app/Contents/MacOS/Code Helper"},
		{Pid: 401, Ppid: 400, RSS: 20 << 20, Name: "node", Cmd: "typescript-language-server --stdio"},
		// 属于另一个 CLI 标签的后台进程不应串入当前 tabId
		{Pid: 500, Ppid: 1, RSS: 12 << 20, Name: "sh", Cmd: "sh other.sh"},
	}

	meta := map[int]procBasicMeta{
		200: {cwd: ws, envTabID: "tab-1"},
		201: {cwd: ws, envTabID: "tab-1"},
		300: {cwd: ws, envSideTermID: "term-1"},
		301: {cwd: ws, envSideTermID: "term-1"},
		302: {cwd: ws, envSideTermID: "term-1"},
		401: {cwd: ws},
		500: {cwd: otherWs, envTabID: "tab-2"},
	}

	got, _ := Scan(ScanInput{
		Platform:           "darwin",
		SelfPid:            100,
		WorkspaceDir:       ws,
		TabID:              "tab-1",
		TabPids:            []int{102},
		AllTabPids:         map[string][]int{"tab-1": {102}},
		SideTerminalShells: map[int]string{300: ws},
		ReadTable: func(string, time.Duration) *agents.ProcTable {
			return agents.NewProcTable(procs)
		},
		ReadMeta: func([]int) map[int]procBasicMeta {
			return meta
		},
		ReadExtras: func(pid int) ([]int, string) {
			switch pid {
			case 200:
				return nil, "/tmp/preview.log"
			case 201:
				return []int{4173}, ""
			case 301:
				return []int{5173}, ""
			default:
				return nil, ""
			}
		},
	})

	if len(got) != 2 {
		t.Fatalf("expected 2 background root processes, got %d: %+v", len(got), got)
	}

	// session 优先级最高
	p0 := got[0]
	if p0.Pid != 200 || p0.Source != SourceSession {
		t.Fatalf("expected first process pid=200 source=session, got %+v", p0)
	}
	if p0.RssBytes != float64(44<<20) {
		t.Fatalf("expected aggregated rss %v, got %v", float64(44<<20), p0.RssBytes)
	}
	if len(p0.Ports) != 1 || p0.Ports[0] != 4173 {
		t.Fatalf("expected aggregated port [4173], got %v", p0.Ports)
	}
	if p0.LogPath != "/tmp/preview.log" {
		t.Fatalf("expected logPath /tmp/preview.log, got %q", p0.LogPath)
	}
	if len(p0.Children) != 1 || p0.Children[0].Pid != 201 {
		t.Fatalf("expected 1 child pid=201, got %+v", p0.Children)
	}

	p1 := got[1]
	if p1.Pid != 301 || p1.Source != SourceTerminal {
		t.Fatalf("expected second process pid=301 source=terminal, got %+v", p1)
	}
}

func TestRealShellScriptScanAndStopDarwinOrLinux(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		t.Skip("unix-specific shell script integration test")
	}

	dir := t.TempDir()
	scriptPath := filepath.Join(dir, "serve-preview.sh")
	logPath := filepath.Join(dir, "preview.log")

	// 绑定一个真实临时监听 socket 以验证端口与重定向日志文件探测
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	// 起一个 python/sh 或 sleep，确保重定向 stdout 到 logPath；若系统存在 python3 则顺便监听端口
	py, pyErr := exec.LookPath("python3")
	var script string
	if pyErr == nil {
		script = fmt.Sprintf(`#!/bin/sh
echo "starting preview server on %d"
exec "%s" -u -c "import socket, time; s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('127.0.0.1', %d)); s.listen(1); time.sleep(30)"
`, port, py, port)
	} else {
		script = `#!/bin/sh
echo "starting preview"
sleep 30
`
	}
	if err := os.WriteFile(scriptPath, []byte(script), 0o755); err != nil {
		t.Fatalf("write script: %v", err)
	}

	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		t.Fatalf("open log: %v", err)
	}
	defer logFile.Close()

	// 通过 /bin/sh 运行且设不同父进程标签测试（同时设 Env 避免被 shouldExcludeBase 按 selfPid 误排除）
	cmd := exec.Command("/bin/sh", scriptPath)
	cmd.Dir = dir
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	cmd.Env = append(os.Environ(), "NOMI_TAB_ID=test-tab-real", "NOMI_WORKSPACE_CWD="+dir)
	if err := cmd.Start(); err != nil {
		t.Fatalf("start script: %v", err)
	}
	t.Cleanup(func() {
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
			_, _ = cmd.Process.Wait()
		}
	})

	// 等子进程完成启动或监听
	pid := cmd.Process.Pid
	var matched *Process
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		list, _ := Scan(ScanInput{
			SelfPid:      os.Getpid(),
			WorkspaceDir: dir,
			TabID:        "test-tab-real",
			MaxTableAge:  0,
		})
		for i := range list {
			if int(list[i].Pid) == pid {
				cp := list[i]
				matched = &cp
				break
			}
		}
		if matched != nil && (pyErr != nil || len(matched.Ports) > 0) {
			break
		}
		time.Sleep(80 * time.Millisecond)
	}
	if matched == nil {
		t.Fatalf("expected real script pid %d to be detected in workspace %s", pid, dir)
	}
	if !strings.Contains(matched.LogPath, "preview.log") {
		t.Fatalf("expected detected logPath containing preview.log, got %q", matched.LogPath)
	}
	if pyErr == nil && len(matched.Ports) == 0 {
		t.Fatalf("expected python preview process to expose listening port %d, got none: %+v", port, matched)
	}

	// 验证 Stop 能跨过错误工作区保护并正确终止当前工作区的真实进程
	denied := Stop(StopInput{
		ScanInput: ScanInput{
			SelfPid:      os.Getpid(),
			WorkspaceDir: t.TempDir(),
			TabID:        "other-tab",
		},
		Pid: pid,
	})
	if denied.OK {
		t.Fatalf("expected Stop from unrelated workspace to be denied")
	}

	stopped := Stop(StopInput{
		ScanInput: ScanInput{
			SelfPid:      os.Getpid(),
			WorkspaceDir: dir,
			TabID:        "test-tab-real",
		},
		Pid: pid,
	})
	if !stopped.OK {
		t.Fatalf("expected Stop to succeed, got %+v", stopped)
	}
	_, _ = cmd.Process.Wait()
}

func TestScanWithoutWorkspaceDoesNotLeakOtherWorkspaceTerminals(t *testing.T) {
	otherWs := "/Users/dev/other-project"
	procs := []agents.RawProc{
		{Pid: 100, Ppid: 1, RSS: 10 << 20, Name: "nomi", Cmd: "/Applications/Nomi.app/Contents/MacOS/nomi"},
		{Pid: 102, Ppid: 100, RSS: 30 << 20, Name: "codex", Cmd: "codex app-server"},
		{Pid: 201, Ppid: 102, RSS: 20 << 20, Name: "node", Cmd: "node worker.js"},
		{Pid: 300, Ppid: 100, RSS: 5 << 20, Name: "zsh", Cmd: "-zsh"},
		{Pid: 301, Ppid: 300, RSS: 25 << 20, Name: "node", Cmd: "vite --port 5173"},
	}
	readTbl := func(string, time.Duration) *agents.ProcTable {
		return agents.NewProcTable(procs)
	}
	readMeta := func([]int) map[int]procBasicMeta {
		return map[int]procBasicMeta{
			201: {envTabID: "tab-1"},
			300: {cwd: otherWs, envSideTermID: "term-other"},
			301: {cwd: otherWs, envSideTermID: "term-other"},
		}
	}
	scanIn := ScanInput{
		Platform:           "darwin",
		SelfPid:            100,
		WorkspaceDir:       "",
		TabID:              "tab-1",
		TabPids:            []int{102},
		AllTabPids:         map[string][]int{"tab-1": {102}},
		SideTerminalShells: map[int]string{300: otherWs},
		ReadTable:          readTbl,
		ReadMeta:           readMeta,
		ReadExtras:         func(int) ([]int, string) { return nil, "" },
	}

	got, _ := Scan(scanIn)
	if len(got) != 1 || got[0].Pid != 201 || got[0].Source != SourceSession {
		t.Fatalf("expected only session child pid=201 without workspace leakage, got %+v", got)
	}

	killed := false
	res := Stop(StopInput{
		ScanInput: scanIn,
		Pid:       301,
		KillFn: func(int, string) error {
			killed = true
			return nil
		},
	})
	if res.OK || killed {
		t.Fatalf("expected Stop on other workspace terminal child 301 to be denied, got %+v killed=%v", res, killed)
	}
}
