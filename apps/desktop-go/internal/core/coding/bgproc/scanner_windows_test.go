//go:build windows

package bgproc

import (
	"bufio"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestHelperBgProcWinChild(t *testing.T) {
	if os.Getenv("NOMI_BGPROC_WIN_HELPER") != "1" {
		return
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()
	port := ln.Addr().(*net.TCPAddr).Port
	fmt.Printf("PORT=%d\n", port)
	_ = os.Stdout.Sync()
	time.Sleep(30 * time.Second)
}

func TestRealProcessScanAndStopWindows(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatalf("os.Executable: %v", err)
	}
	dir := t.TempDir()
	cmd := exec.Command(exe, "-test.run=^TestHelperBgProcWinChild$")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"NOMI_BGPROC_WIN_HELPER=1",
		"NOMI_TAB_ID=win-tab-real",
		"NOMI_WORKSPACE_CWD="+dir,
	)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("StdoutPipe: %v", err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("Start: %v", err)
	}
	t.Cleanup(func() {
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
			_, _ = cmd.Process.Wait()
		}
	})

	portCh := make(chan int, 1)
	go func() {
		sc := bufio.NewScanner(stdout)
		for sc.Scan() {
			line := strings.TrimSpace(sc.Text())
			if v, ok := strings.CutPrefix(line, "PORT="); ok {
				if p, perr := strconv.Atoi(v); perr == nil {
					portCh <- p
					return
				}
			}
		}
	}()

	var port int
	select {
	case port = <-portCh:
	case <-time.After(5 * time.Second):
		t.Fatalf("helper child did not report listening port in time")
	}

	pid := cmd.Process.Pid
	var matched *Process
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		list, _ := Scan(ScanInput{
			SelfPid:      os.Getpid(),
			WorkspaceDir: dir,
			TabID:        "win-tab-real",
			MaxTableAge:  0,
		})
		for i := range list {
			if int(list[i].Pid) == pid {
				cp := list[i]
				matched = &cp
				break
			}
		}
		if matched != nil && len(matched.Ports) > 0 {
			break
		}
		time.Sleep(80 * time.Millisecond)
	}
	if matched == nil {
		t.Fatalf("expected Windows child pid %d to be detected", pid)
	}
	if matched.Source != SourceSession {
		t.Fatalf("expected SourceSession, got %q", matched.Source)
	}
	if !strings.EqualFold(filepath.Clean(matched.Cwd), filepath.Clean(dir)) {
		t.Fatalf("expected cwd %q, got %q", dir, matched.Cwd)
	}
	hasPort := false
	for _, p := range matched.Ports {
		if int(p) == port {
			hasPort = true
			break
		}
	}
	if !hasPort {
		t.Fatalf("expected listening port %d in %v", port, matched.Ports)
	}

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
			TabID:        "win-tab-real",
		},
		Pid: pid,
	})
	if !stopped.OK {
		t.Fatalf("expected Stop to succeed, got %+v", stopped)
	}
	_, _ = cmd.Process.Wait()
}
