package bgproc

import (
	"os"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/coding/agents"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/nodeproc"
)

const defaultReapGrace = 1500 * time.Millisecond

var (
	mcpBridgeFlags = []string{"--context-mcp", "--computer-mcp", "--swarm-mcp"}
	reNodeReplBin  = regexp.MustCompile(`(?i)^node_repl(\.exe)?$`)
)

type internalHelperKind int

const (
	helperNone internalHelperKind = iota
	helperNomiMcpBridge
	helperCliNodeRepl
)

func (k internalHelperKind) String() string {
	switch k {
	case helperNomiMcpBridge:
		return "nomi-mcp-bridge"
	case helperCliNodeRepl:
		return "cli-node-repl"
	default:
		return ""
	}
}

// StaleHelper 描述被识别为已失去宿主或失效的残留内部辅助进程。
type StaleHelper struct {
	Pid       int
	Cmd       string
	Kind      string
	StartTime uint64
}

// ReapOptions 描述自动清理残留辅助进程树的行为参数与测试注入点。
type ReapOptions struct {
	SelfPid   int
	Platform  string
	KillFn    func(pid int, signal string) error
	ReadTable func(platform string, maxAge time.Duration) *agents.ProcTable
	// KillGrace 为 0 时使用默认宽限；小于 0 时仅发 SIGTERM 不安排延迟 SIGKILL。
	KillGrace time.Duration
}

func isSpaceByte(b byte) bool {
	return b == ' ' || b == '\t' || b == '\r' || b == '\n'
}

func leadingExecutableToken(cmd string) string {
	s := strings.TrimSpace(cmd)
	if s == "" {
		return ""
	}
	if q := s[0]; q == '"' || q == '\'' {
		if end := strings.IndexByte(s[1:], q); end >= 0 {
			return s[1 : 1+end]
		}
		return s[1:]
	}
	for i := 0; i < len(s); i++ {
		if isSpaceByte(s[i]) {
			return s[:i]
		}
	}
	return s
}

func executableBasename(tok string) string {
	if tok == "" {
		return ""
	}
	if idx := strings.LastIndexAny(tok, "/\\"); idx >= 0 {
		return tok[idx+1:]
	}
	return tok
}

func isValidMcpTokenPath(candidate string) bool {
	if candidate == "" {
		return false
	}
	low := strings.ReplaceAll(strings.ToLower(candidate), "\\", "/")
	if !strings.HasSuffix(low, ".json") {
		return false
	}
	for _, dir := range []string{"context-mcp/", "computer-mcp/", "swarm-mcp/"} {
		if strings.HasPrefix(low, dir) || strings.Contains(low, "/"+dir) {
			return true
		}
	}
	return false
}

func extractMcpTokenPath(cmd string, afterFlag int) string {
	if afterFlag < 0 || afterFlag >= len(cmd) {
		return ""
	}
	rest := cmd[afterFlag:]
	if strings.HasPrefix(rest, "=") {
		rest = rest[1:]
	}
	rest = strings.TrimSpace(rest)
	if rest == "" {
		return ""
	}
	var candidate string
	if q := rest[0]; q == '"' || q == '\'' {
		end := strings.IndexByte(rest[1:], q)
		if end < 0 {
			return ""
		}
		candidate = strings.TrimSpace(rest[1 : 1+end])
	} else {
		low := strings.ToLower(rest)
		searchFrom := 0
		for {
			pos := strings.Index(low[searchFrom:], ".json")
			if pos < 0 {
				break
			}
			end := searchFrom + pos + len(".json")
			if end == len(rest) || isSpaceByte(rest[end]) {
				candidate = strings.TrimSpace(rest[:end])
				break
			}
			searchFrom = end
		}
	}
	if !isValidMcpTokenPath(candidate) {
		return ""
	}
	return candidate
}

func classifyInternalHelper(rp agents.RawProc) (internalHelperKind, string) {
	cmd := rp.Cmd
	for _, flag := range mcpBridgeFlags {
		offset := 0
		for {
			idx := strings.Index(cmd[offset:], flag)
			if idx < 0 {
				break
			}
			abs := offset + idx
			end := abs + len(flag)
			leftOK := abs > 0 && isSpaceByte(cmd[abs-1])
			rightOK := end == len(cmd) || isSpaceByte(cmd[end]) || cmd[end] == '='
			if leftOK && rightOK {
				return helperNomiMcpBridge, extractMcpTokenPath(cmd, end)
			}
			offset = end
		}
	}

	if reNodeReplBin.MatchString(strings.TrimSpace(rp.Name)) {
		return helperCliNodeRepl, ""
	}
	if reNodeReplBin.MatchString(executableBasename(leadingExecutableToken(cmd))) {
		return helperCliNodeRepl, ""
	}
	return helperNone, ""
}

func isUnderClassifiedAgent(pid float64, table *agents.ProcTable, classified map[float64]bool) bool {
	if len(classified) == 0 {
		return false
	}
	cur := pid
	seen := map[float64]bool{}
	for cur > 1 && !seen[cur] {
		seen[cur] = true
		rp, ok := table.Get(cur)
		if !ok {
			break
		}
		if rp.Ppid <= 1 {
			break
		}
		if classified[rp.Ppid] {
			return true
		}
		cur = rp.Ppid
	}
	return false
}

func isStaleInternalHelper(
	rp agents.RawProc,
	kind internalHelperKind,
	tokenFile string,
	meta procBasicMeta,
	in ScanInput,
	table *agents.ProcTable,
	selfPid int,
	aliases []string,
	classifiedAgents map[float64]bool,
	allCliRoots map[float64]string,
	statFile func(string) (os.FileInfo, error),
	global bool,
) bool {
	if kind == helperNone {
		return false
	}
	pid := int(rp.Pid)
	if pid <= 1 || pid == selfPid {
		return false
	}
	if isUnderAnyCLI(rp.Pid, table, allCliRoots) {
		return false
	}
	if isUnderClassifiedAgent(rp.Pid, table, classifiedAgents) {
		return false
	}
	if isUnderAnyShell(rp.Pid, table, in.SideTerminalShells) {
		return false
	}
	if meta.envTabID != "" && len(in.AllTabPids[meta.envTabID]) > 0 {
		return false
	}

	_, parentExists := table.Get(rp.Ppid)
	isOrphaned := rp.Ppid <= 1 || !parentExists

	switch kind {
	case helperNomiMcpBridge:
		if tokenFile != "" && statFile != nil {
			if _, err := statFile(tokenFile); os.IsNotExist(err) {
				return true
			}
		}
		return isOrphaned
	case helperCliNodeRepl:
		if !isOrphaned {
			return false
		}
		if global {
			return meta.envTabID != "" || meta.envWorkspaceCwd != ""
		}
		return meta.envTabID != "" || meta.envWorkspaceCwd != "" || pathInAliases(meta.cwd, aliases)
	default:
		return false
	}
}

// FindGlobalStaleHelpers 扫描全机进程表，仅筛选确凿已脱离宿主或 token 失效的 Nomi 残留辅助进程。
func FindGlobalStaleHelpers(in ScanInput) []StaleHelper {
	platform := in.Platform
	if platform == "" {
		platform = osPlatform()
	}
	readTable := in.ReadTable
	if readTable == nil {
		readTable = agents.ReadProcTableMaxAge
	}
	table := readTable(platform, in.MaxTableAge)
	if table == nil {
		return nil
	}

	selfPid := in.SelfPid
	if selfPid <= 0 {
		selfPid = os.Getpid()
	}

	allProcs := make([]agents.RawProc, 0, table.Len())
	table.Each(func(rp agents.RawProc) {
		allProcs = append(allProcs, rp)
	})

	classifiedAgents := map[float64]bool{}
	for _, ap := range agents.Classify(allProcs, float64(selfPid)) {
		classifiedAgents[ap.Pid] = true
	}

	allCliRoots := map[float64]string{}
	for tid, pids := range in.AllTabPids {
		for _, p := range pids {
			if p > 1 {
				allCliRoots[float64(p)] = tid
			}
		}
	}

	type helperHit struct {
		raw       agents.RawProc
		kind      internalHelperKind
		tokenFile string
	}
	var hits []helperHit
	var hitPids []int
	for _, rp := range allProcs {
		pid := int(rp.Pid)
		if pid <= 1 || pid == selfPid {
			continue
		}
		kind, tokenFile := classifyInternalHelper(rp)
		if kind == helperNone {
			continue
		}
		hits = append(hits, helperHit{raw: rp, kind: kind, tokenFile: tokenFile})
		hitPids = append(hitPids, pid)
	}
	if len(hits) == 0 {
		return nil
	}

	readMeta := in.ReadMeta
	if readMeta == nil {
		readMeta = readProcBasicMeta
	}
	metaMap := readMeta(hitPids)

	statFile := in.StatFile
	if statFile == nil {
		statFile = os.Stat
	}

	var stale []StaleHelper
	for _, h := range hits {
		meta := metaMap[int(h.raw.Pid)]
		if isStaleInternalHelper(
			h.raw,
			h.kind,
			h.tokenFile,
			meta,
			in,
			table,
			selfPid,
			nil,
			classifiedAgents,
			allCliRoots,
			statFile,
			true,
		) {
			stale = append(stale, StaleHelper{
				Pid:       int(h.raw.Pid),
				Cmd:       h.raw.Cmd,
				Kind:      h.kind.String(),
				StartTime: h.raw.StartTime,
			})
		}
	}
	sort.Slice(stale, func(i, j int) bool { return stale[i].Pid < stale[j].Pid })
	return stale
}

func (item StaleHelper) matches(table *agents.ProcTable) bool {
	if table == nil || item.StartTime == 0 {
		return false
	}
	rp, ok := table.Get(float64(item.Pid))
	return ok && rp.StartTime == item.StartTime && rp.Cmd == item.Cmd
}

// ReapStale 两次发信号前均重读进程表；身份不确定时放弃回收。
func ReapStale(stale []StaleHelper, opts ReapOptions) []int {
	if len(stale) == 0 {
		return nil
	}
	selfPid := opts.SelfPid
	if selfPid <= 0 {
		selfPid = os.Getpid()
	}
	killFn := opts.KillFn
	if killFn == nil {
		killFn = nodeproc.KillPid
	}

	readTable := opts.ReadTable
	if readTable == nil {
		readTable = agents.ReadProcTableMaxAge
	}
	platform := opts.Platform
	if platform == "" {
		platform = osPlatform()
	}
	before := readTable(platform, 0)
	seen := make(map[int]bool, len(stale))
	var targets []StaleHelper
	var killed []int
	for _, item := range stale {
		if item.Pid <= 1 || item.Pid == selfPid || seen[item.Pid] || !item.matches(before) {
			continue
		}
		seen[item.Pid] = true
		if err := killFn(item.Pid, "SIGTERM"); err == nil {
			targets = append(targets, item)
			killed = append(killed, item.Pid)
		}
	}

	if len(targets) == 0 || opts.KillGrace < 0 {
		return killed
	}

	grace := opts.KillGrace
	if grace == 0 {
		grace = defaultReapGrace
	}
	time.AfterFunc(grace, func() {
		now := readTable(platform, 0)
		for _, item := range targets {
			if item.matches(now) {
				_ = killFn(item.Pid, "SIGKILL")
			}
		}
	})

	return killed
}
