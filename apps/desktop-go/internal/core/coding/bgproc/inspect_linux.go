//go:build linux

package bgproc

import (
	"bytes"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

func readProcBasicMeta(pids []int) map[int]procBasicMeta {
	out := make(map[int]procBasicMeta, len(pids))
	for _, pid := range pids {
		if pid <= 1 {
			continue
		}
		var meta procBasicMeta
		pidStr := strconv.Itoa(pid)
		if cwd, err := os.Readlink(filepath.Join("/proc", pidStr, "cwd")); err == nil {
			meta.cwd = cwd
		}
		if rawEnv, err := os.ReadFile(filepath.Join("/proc", pidStr, "environ")); err == nil {
			for _, kv := range bytes.Split(rawEnv, []byte{0}) {
				switch {
				case bytes.HasPrefix(kv, []byte("NOMI_TAB_ID=")):
					meta.envTabID = string(kv[len("NOMI_TAB_ID="):])
				case bytes.HasPrefix(kv, []byte("NOMI_WORKSPACE_CWD=")):
					meta.envWorkspaceCwd = string(kv[len("NOMI_WORKSPACE_CWD="):])
				case bytes.HasPrefix(kv, []byte("NOMI_SIDE_TERMINAL_ID=")):
					meta.envSideTermID = string(kv[len("NOMI_SIDE_TERMINAL_ID="):])
				}
			}
		}
		if meta.cwd != "" || meta.envTabID != "" || meta.envWorkspaceCwd != "" || meta.envSideTermID != "" {
			out[pid] = meta
		}
	}
	return out
}

func readProcRuntimeExtras(pid int) (ports []int, logPath string) {
	if pid <= 1 {
		return nil, ""
	}
	pidStr := strconv.Itoa(pid)
	for _, fd := range []string{"1", "2"} {
		target, err := os.Readlink(filepath.Join("/proc", pidStr, "fd", fd))
		if err == nil && isLikelyLogFile(target) {
			logPath = target
			break
		}
	}

	fdDir := filepath.Join("/proc", pidStr, "fd")
	entries, err := os.ReadDir(fdDir)
	if err != nil {
		return nil, logPath
	}
	socketInodes := map[string]struct{}{}
	for _, entry := range entries {
		target, err := os.Readlink(filepath.Join(fdDir, entry.Name()))
		if err != nil {
			continue
		}
		if strings.HasPrefix(target, "socket:[") && strings.HasSuffix(target, "]") {
			inode := strings.TrimSuffix(strings.TrimPrefix(target, "socket:["), "]")
			if inode != "" {
				socketInodes[inode] = struct{}{}
			}
		}
	}
	if len(socketInodes) == 0 {
		return nil, logPath
	}
	portSet := map[int]struct{}{}
	for _, tcpPath := range []string{"/proc/net/tcp", "/proc/net/tcp6"} {
		data, err := os.ReadFile(tcpPath)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			fields := strings.Fields(line)
			if len(fields) < 10 {
				continue
			}
			// st == 0A 表示 TCP_LISTEN
			if fields[3] != "0A" {
				continue
			}
			if _, ok := socketInodes[fields[9]]; !ok {
				continue
			}
			if _, hexPort, ok := strings.Cut(fields[1], ":"); ok {
				if p, err := strconv.ParseInt(hexPort, 16, 32); err == nil && p > 0 && p <= 65535 {
					portSet[int(p)] = struct{}{}
				}
			}
		}
	}
	if len(portSet) > 0 {
		ports = make([]int, 0, len(portSet))
		for p := range portSet {
			ports = append(ports, p)
		}
		sort.Ints(ports)
	}
	return ports, logPath
}

func isLikelyLogFile(p string) bool {
	if p == "" || strings.HasPrefix(p, "/dev/") || strings.HasPrefix(p, "pipe:") || strings.HasPrefix(p, "socket:") {
		return false
	}
	st, err := os.Stat(p)
	return err == nil && st.Mode().IsRegular()
}
