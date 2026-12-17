package cli

import (
	"context"
	"errors"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/nodeproc"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/procbox"
	"golang.org/x/sys/windows"
)

// Some test hosts already run in a Job that rejects nested Jobs with UI limits.
// Probe separately: nodeproc maps multiple unrelated start failures to ENOENT.
func fixtureNeedsExec(t *testing.T) bool {
	t.Helper()
	box := procbox.New(procbox.Config{Profile: procbox.ProfileCLI, JobMemoryBytes: procbox.DefaultCLIMemoryBytes()})
	defer box.Close()
	cmd := exec.Command("cmd.exe", "/d", "/c", "exit 0")
	hideWindow(cmd)
	if err := box.Start(cmd); err != nil {
		if errors.Is(err, windows.ERROR_NOT_SUPPORTED) && strings.HasPrefix(err.Error(), "procbox: assign process ") {
			_ = cmd.Wait() // procbox killed the suspended process before returning
			t.Log("host rejected nested Job; using os/exec for the test fixture")
			return true
		}
		t.Fatal(err)
	}
	if err := box.Wait(); err != nil {
		t.Fatal(err)
	}
	return false
}

func fixtureRunner(t *testing.T, script string) probeRunner {
	t.Helper()
	if !fixtureNeedsExec(t) {
		return nodeproc.RunSync
	}
	return func(file string, args []string, opts nodeproc.Options, timeout time.Duration) ([]byte, error) {
		ctx, cancel := context.WithTimeout(t.Context(), timeout)
		defer cancel()
		cmd := exec.CommandContext(ctx, file, args...)
		cmd.Dir, cmd.Env = opts.Cwd, nodeproc.LibuvEnv(opts.Env)
		hideWindow(cmd)
		if opts.Verbatim {
			want := []string{"/d", "/s", "/c", `""` + script + `" view @minimax-ai/code version --json"`}
			if !strings.EqualFold(filepath.Base(file), "cmd.exe") || !slices.Equal(args, want) {
				t.Fatalf("unexpected npm invocation: %q %q", file, args)
			}
			cmd.SysProcAttr.CmdLine = strings.Join(cmd.Args, " ")
		} else if file != ResolveNodeBin() || !slices.Equal(args, []string{script, "cli", "--version"}) {
			t.Fatalf("unexpected launcher invocation: %q %q", file, args)
		}
		return cmd.Output()
	}
}
