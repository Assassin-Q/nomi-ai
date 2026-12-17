package bgproc

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/coding/agents"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/nodeproc"
)

// Source 标记后台进程的归属来源。
type Source string

const (
	SourceSession   Source = "session"
	SourceTerminal  Source = "terminal"
	SourceWorkspace Source = "workspace"
)

// ChildProcess 描述后台进程树下的某个子孙进程摘要。
type ChildProcess struct {
	Pid  int64  `json:"pid"`
	Name string `json:"name"`
	Cmd  string `json:"cmd"`
}

// Process 描述归属当前会话或工作区的一棵后台进程树。
type Process struct {
	Pid      int64          `json:"pid"`
	Ppid     int64          `json:"ppid"`
	Name     string         `json:"name"`
	Cmd      string         `json:"cmd"`
	Cwd      string         `json:"cwd,omitempty"`
	RssBytes float64        `json:"rssBytes"`
	Ports    []int64        `json:"ports"`
	LogPath  string         `json:"logPath,omitempty"`
	Source   Source         `json:"source"`
	Children []ChildProcess `json:"children"`
}

// ScanInput 描述一次后台进程扫描所需的上下文。
type ScanInput struct {
	Platform     string
	SelfPid      int
	WorkspaceDir string
	TabID        string
	TabPids      []int
	AllTabPids   map[string][]int
	// SideTerminalShells：内置终端当前活跃的 shell 进程 PID → 终端工作目录。
	SideTerminalShells map[int]string
	// MaxTableAge：允许复用的进程表最大年龄；<= 0 表示跳过缓存实时重读。
	MaxTableAge time.Duration
	// ReadTable：测试可注入自定义进程表读取函数。
	ReadTable func(platform string, maxAge time.Duration) *agents.ProcTable
	// ReadMeta / ReadExtras / StatFile：测试可注入自定义原生进程元信息与文件存在性探测函数。
	ReadMeta   func(pids []int) map[int]procBasicMeta
	ReadExtras func(pid int) (ports []int, logPath string)
	StatFile   func(path string) (os.FileInfo, error)
}

// StopInput 描述停止指定后台进程树所需的上下文。
type StopInput struct {
	ScanInput
	Pid       int
	KillFn    func(pid int, signal string) error
	KillGrace time.Duration
}

// StopResult 描述停止后台进程树的结果。
type StopResult struct {
	OK      bool   `json:"ok"`
	Message string `json:"message,omitempty"`
}

type procBasicMeta struct {
	cwd             string
	envTabID        string
	envWorkspaceCwd string
	envSideTermID   string
}

const (
	maxProcessesReturned = 64
	maxChildrenPerProc   = 16
	defaultKillGrace     = 2 * time.Second
)

var reTransientHelper = regexp.MustCompile(`(?i)^(ps|lsof|tasklist|grep|rg|git|tail|head|cat|less|more|sort|wc|awk|sed)(\.exe)?$`)

// 外部桌面应用辅助进程（避免把用户在外部 IDE 里开的 LSP/插件算进来）
var reExternalDesktopApp = regexp.MustCompile(`(?i)(Visual Studio Code|Code Helper|Cursor\.app|Zed\.app|JetBrains|IntelliJ|GoLand|WebStorm|PyCharm|RustRover|Xcode\.app|iTerm\.app|Terminal\.app)`)

// 交互式空 shell 命令（顶层内置终端或用户空置终端的登录 shell 本身不作为后台任务展示）
var reBareInteractiveShell = regexp.MustCompile(`(?i)^(-)?(zsh|bash|sh|fish|pwsh|powershell|cmd)(\.exe)?(\s+(-l|--login|-i))?$`)

// Scan 扫描当前归属工作区 / 会话的后台进程树（已去重、聚合子进程并过滤噪音）。
func Scan(in ScanInput) ([]Process, *agents.ProcTable) {
	procs, _, table := ScanAndCollectStale(in)
	return procs, table
}

// ScanAndCollectStale 扫描当前归属工作区 / 会话的后台进程树，同时收集可安全回收的残留内部辅助进程。
func ScanAndCollectStale(in ScanInput) ([]Process, []StaleHelper, *agents.ProcTable) {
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
		return nil, nil, nil
	}

	selfPid := in.SelfPid
	if selfPid <= 0 {
		selfPid = os.Getpid()
	}

	aliases := workspaceAliases(in.WorkspaceDir)

	allProcs := make([]agents.RawProc, 0, table.Len())
	allPids := make([]int, 0, table.Len())
	table.Each(func(rp agents.RawProc) {
		allProcs = append(allProcs, rp)
		if pid := int(rp.Pid); pid > 1 {
			allPids = append(allPids, pid)
		}
	})

	// 已知 CLI Agent 进程集合：根 CLI 进程本身不作为用户后台脚本/服务显示，但它们的子孙非 Agent 进程需要保留。
	classifiedAgents := map[float64]bool{}
	for _, ap := range agents.Classify(allProcs, float64(selfPid)) {
		classifiedAgents[ap.Pid] = true
	}

	allCliRoots := map[float64]string{}
	sessionCliRoots := map[float64]bool{}
	for _, p := range in.TabPids {
		if p > 1 {
			sessionCliRoots[float64(p)] = true
			if in.TabID != "" {
				allCliRoots[float64(p)] = in.TabID
			}
		}
	}
	for tid, pids := range in.AllTabPids {
		for _, p := range pids {
			if p > 1 {
				allCliRoots[float64(p)] = tid
			}
		}
	}

	// 若未提供工作区且没有任何活跃 CLI / 终端进程，直接返回空结果，避免读取全机进程的元信息。
	if len(aliases) == 0 && len(sessionCliRoots) == 0 && len(in.SideTerminalShells) == 0 {
		return nil, nil, table
	}

	// 读取元信息（macOS libproc/sysctl 每次全扫描约 <5ms；测试可注入 ReadMeta）
	readMeta := in.ReadMeta
	if readMeta == nil {
		readMeta = readProcBasicMeta
	}
	metaMap := readMeta(allPids)

	statFile := in.StatFile
	if statFile == nil {
		statFile = os.Stat
	}

	type candidate struct {
		raw    agents.RawProc
		meta   procBasicMeta
		source Source
	}
	candidates := map[float64]candidate{}
	var stale []StaleHelper

	for _, rp := range allProcs {
		pid := int(rp.Pid)
		if pid <= 1 || pid == selfPid {
			continue
		}
		meta := metaMap[pid]
		// Nomi MCP 桥接进程与 CLI 内部 node_repl 属于运行时内部组件：不展示给用户，若已残留为孤儿/失效则交由上层自动清理。
		if helperKind, tokenFile := classifyInternalHelper(rp); helperKind != helperNone {
			if isStaleInternalHelper(
				rp,
				helperKind,
				tokenFile,
				meta,
				in,
				table,
				selfPid,
				aliases,
				classifiedAgents,
				allCliRoots,
				statFile,
				false,
			) {
				stale = append(stale, StaleHelper{
					Pid:       pid,
					Cmd:       rp.Cmd,
					Kind:      helperKind.String(),
					StartTime: rp.StartTime,
				})
			}
			continue
		}
		if shouldExcludeBase(rp, selfPid, table, allCliRoots, classifiedAgents, in.SideTerminalShells, meta) {
			continue
		}

		src, ok := classifyOwnership(rp, meta, in, table, aliases, sessionCliRoots, allCliRoots)
		if !ok {
			continue
		}
		// 跳过顶层裸登录 shell（但如果是 CLI 明确用 `sh -c` / `sh script.sh` 跑的脚本，命令行不匹配 reBareInteractiveShell 会保留）
		if reBareInteractiveShell.MatchString(strings.TrimSpace(rp.Cmd)) && meta.envSideTermID == "" {
			// 只靠工作区目录匹配到的空交互式 zsh/bash（如用户自己在系统 Terminal 里开的窗口）不展示
			if src == SourceWorkspace {
				continue
			}
		}
		candidates[rp.Pid] = candidate{raw: rp, meta: meta, source: src}
	}

	if len(candidates) == 0 {
		return nil, stale, table
	}

	// 按进程树归并：若候选进程 C 的某个祖先 A 也在候选集合中，则将 C 归并到最高层候选祖先 A 下
	topRootOf := func(pid float64) float64 {
		cur := pid
		best := pid
		seen := map[float64]bool{pid: true}
		for {
			rp, ok := table.Get(cur)
			if !ok || rp.Ppid <= 1 || seen[rp.Ppid] {
				break
			}
			seen[rp.Ppid] = true
			if _, hit := candidates[rp.Ppid]; hit {
				best = rp.Ppid
			}
			cur = rp.Ppid
		}
		return best
	}

	grouped := map[float64][]candidate{}
	rootOrder := make([]float64, 0, len(candidates))
	for pid, c := range candidates {
		root := topRootOf(pid)
		if root == pid {
			rootOrder = append(rootOrder, pid)
		} else {
			grouped[root] = append(grouped[root], c)
		}
	}

	readExtras := in.ReadExtras
	if readExtras == nil {
		readExtras = readProcRuntimeExtras
	}

	out := make([]Process, 0, len(rootOrder))
	for _, rootPid := range rootOrder {
		root := candidates[rootPid]
		children := grouped[rootPid]
		sort.Slice(children, func(i, j int) bool { return children[i].raw.Pid < children[j].raw.Pid })

		rss := root.raw.RSS
		portSet := map[int64]struct{}{}
		logPath := ""

		collectExtras := func(p int) {
			ports, lp := readExtras(p)
			for _, port := range ports {
				if port > 0 && port <= 65535 {
					portSet[int64(port)] = struct{}{}
				}
			}
			if logPath == "" && lp != "" {
				logPath = lp
			}
		}

		collectExtras(int(root.raw.Pid))
		childItems := make([]ChildProcess, 0, min(len(children), maxChildrenPerProc))
		src := root.source
		for _, ch := range children {
			rss += ch.raw.RSS
			if ch.source == SourceSession {
				src = SourceSession
			}
			collectExtras(int(ch.raw.Pid))
			if len(childItems) < maxChildrenPerProc {
				childItems = append(childItems, ChildProcess{
					Pid:  int64(ch.raw.Pid),
					Name: ch.raw.Name,
					Cmd:  ch.raw.Cmd,
				})
			}
		}

		ports := make([]int64, 0, len(portSet))
		for p := range portSet {
			ports = append(ports, p)
		}
		sort.Slice(ports, func(i, j int) bool { return ports[i] < ports[j] })

		cwd := root.meta.cwd
		if cwd == "" {
			cwd = root.meta.envWorkspaceCwd
		}

		out = append(out, Process{
			Pid:      int64(root.raw.Pid),
			Ppid:     int64(root.raw.Ppid),
			Name:     root.raw.Name,
			Cmd:      root.raw.Cmd,
			Cwd:      cwd,
			RssBytes: rss,
			Ports:    ports,
			LogPath:  logPath,
			Source:   src,
			Children: childItems,
		})
	}

	sort.Slice(out, func(i, j int) bool {
		if si, sj := sourceRank(out[i].Source), sourceRank(out[j].Source); si != sj {
			return si < sj
		}
		if (len(out[i].Ports) > 0) != (len(out[j].Ports) > 0) {
			return len(out[i].Ports) > len(out[j].Ports)
		}
		return out[i].Pid < out[j].Pid
	})
	if len(out) > maxProcessesReturned {
		out = out[:maxProcessesReturned]
	}
	return out, stale, table
}

// Stop 验证目标 pid 归属当前合法作用域后安全终止其整棵进程树（先子后父 SIGTERM，未退出再延迟 SIGKILL）。
func Stop(in StopInput) StopResult {
	if in.Pid <= 1 {
		return StopResult{OK: false, Message: "invalid process id"}
	}
	scanIn := in.ScanInput
	scanIn.MaxTableAge = 0
	procs, table := Scan(scanIn)
	if table == nil {
		return StopResult{OK: false, Message: "failed to read process table"}
	}

	selfPid := in.SelfPid
	if selfPid <= 0 {
		selfPid = os.Getpid()
	}
	if in.Pid == selfPid {
		return StopResult{OK: false, Message: "refused to stop self process"}
	}

	allowed := false
	for _, p := range procs {
		if int(p.Pid) == in.Pid {
			allowed = true
			break
		}
		for _, ch := range p.Children {
			if int(ch.Pid) == in.Pid {
				allowed = true
				break
			}
		}
		if allowed {
			break
		}
	}
	if !allowed {
		return StopResult{OK: false, Message: "process not found in current workspace"}
	}

	tree := table.Subtree(float64(in.Pid))
	if len(tree) == 0 {
		return StopResult{OK: false, Message: "process already exited"}
	}
	cmds := make(map[float64]string, len(tree))
	for _, p := range tree {
		if rp, ok := table.Get(p); ok {
			cmds[p] = rp.Cmd
		}
	}

	killFn := in.KillFn
	if killFn == nil {
		killFn = nodeproc.KillPid
	}

	var rootErr error
	for i := len(tree) - 1; i >= 0; i-- {
		if err := killFn(int(tree[i]), "SIGTERM"); err != nil && int(tree[i]) == in.Pid {
			rootErr = err
		}
	}
	if rootErr != nil {
		return StopResult{OK: false, Message: rootErr.Error()}
	}

	readTable := in.ReadTable
	if readTable == nil {
		readTable = agents.ReadProcTableMaxAge
	}
	platform := in.Platform
	if platform == "" {
		platform = osPlatform()
	}

	// 短暂等待（最多 250ms）确认快速退出的脚本已在返回前离表，避免前端紧接着刷新出现残影
	deadline := time.Now().Add(250 * time.Millisecond)
	aliveAfterSignal := true
	for time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
		now := readTable(platform, 0)
		if now == nil {
			continue
		}
		stillThere := false
		for _, p := range tree {
			if rp, ok := now.Get(p); ok && rp.Cmd == cmds[p] && now.IsUnder(p, float64(in.Pid)) {
				stillThere = true
				break
			}
		}
		if !stillThere {
			aliveAfterSignal = false
			break
		}
	}

	if aliveAfterSignal {
		grace := in.KillGrace
		if grace <= 0 {
			grace = defaultKillGrace
		}
		targetPid := float64(in.Pid)
		time.AfterFunc(grace, func() {
			now := readTable(platform, 0)
			if now == nil {
				return
			}
			for i := len(tree) - 1; i >= 0; i-- {
				p := tree[i]
				if rp, ok := now.Get(p); ok && rp.Cmd == cmds[p] && now.IsUnder(p, targetPid) {
					_ = killFn(int(p), "SIGKILL")
				}
			}
		})
	}

	return StopResult{OK: true}
}

func shouldExcludeBase(
	rp agents.RawProc,
	selfPid int,
	table *agents.ProcTable,
	allCliRoots map[float64]string,
	classifiedAgents map[float64]bool,
	sideTermShells map[int]string,
	meta procBasicMeta,
) bool {
	if reTransientHelper.MatchString(strings.TrimSpace(rp.Name)) {
		return true
	}
	if kind, _ := classifyInternalHelper(rp); kind != helperNone {
		return true
	}
	if _, isShell := sideTermShells[int(rp.Pid)]; isShell {
		return true
	}
	if _, isRoot := allCliRoots[rp.Pid]; isRoot {
		return true
	}
	// 所有内置 CLI Agent 自身进程已有 Agent 看板管理，不作为后台服务重复展示；
	// 它们派生的非 Agent 子进程（sh/node/python/uvicorn 等）不命中 classifiedAgents，会被保留。
	if classifiedAgents[rp.Pid] {
		return true
	}
	// Nomi 自身直接拉起的短期/宿主进程（如 git status、WebKit 等），除非它隶属已知 CLI / 内置终端或显式带有 Nomi 工作区标记，否则排除
	if int(rp.Ppid) == selfPid &&
		!isUnderAnyCLI(rp.Pid, table, allCliRoots) &&
		!isUnderAnyShell(rp.Pid, table, sideTermShells) &&
		meta.envTabID == "" && meta.envSideTermID == "" && meta.envWorkspaceCwd == "" {
		return true
	}
	// 排除其他桌面应用（外部 IDE 扩展、macOS App 等）的进程，防止误把 VS Code LSP 当作 Nomi 启动的服务
	if !isUnderAnyCLI(rp.Pid, table, allCliRoots) && !isUnderAnyShell(rp.Pid, table, sideTermShells) &&
		meta.envTabID == "" && meta.envSideTermID == "" && meta.envWorkspaceCwd == "" {
		if hasExternalDesktopAncestor(rp.Pid, table) {
			return true
		}
	}
	return false
}

func classifyOwnership(
	rp agents.RawProc,
	meta procBasicMeta,
	in ScanInput,
	table *agents.ProcTable,
	aliases []string,
	sessionCliRoots map[float64]bool,
	allCliRoots map[float64]string,
) (Source, bool) {
	matchesWorkspace := len(aliases) > 0 &&
		(pathInAliases(meta.cwd, aliases) || pathInAliases(meta.envWorkspaceCwd, aliases) || cmdContainsWorkspace(rp.Cmd, aliases))

	// 1. 若属于另一个激活的 Nomi CLI 标签：仅在同一工作区内共享展示为 workspace 来源；不同工作区严格隔离
	otherTab := (in.TabID != "" && meta.envTabID != "" && meta.envTabID != in.TabID)
	if !otherTab && in.TabID != "" {
		if ownerTab := cliOwnerTab(rp.Pid, table, allCliRoots); ownerTab != "" && ownerTab != in.TabID {
			otherTab = true
		}
	}
	if otherTab {
		if matchesWorkspace {
			return SourceWorkspace, true
		}
		return "", false
	}

	// 2. 当前会话精确命中（环境变量标记或 CLI PID 子树）
	if in.TabID != "" && (meta.envTabID == in.TabID || isUnderSet(rp.Pid, table, sessionCliRoots)) {
		return SourceSession, true
	}

	// 3. 当前工作区内置终端启动的子进程
	if isUnderWorkspaceShell(rp.Pid, table, in.SideTerminalShells, aliases) {
		return SourceTerminal, true
	}
	if meta.envSideTermID != "" && len(aliases) > 0 && (pathInAliases(meta.cwd, aliases) || pathInAliases(meta.envWorkspaceCwd, aliases)) {
		return SourceTerminal, true
	}

	// 4. 按工作区目录匹配（覆盖脱离控制终端成为 PPID==1 的 nohup / & 后台脚本与服务）
	if matchesWorkspace {
		if meta.envTabID != "" {
			return SourceSession, true
		}
		return SourceWorkspace, true
	}

	return "", false
}

func hasExternalDesktopAncestor(pid float64, table *agents.ProcTable) bool {
	cur := pid
	seen := map[float64]bool{}
	for cur > 1 && !seen[cur] {
		seen[cur] = true
		rp, ok := table.Get(cur)
		if !ok {
			break
		}
		if reExternalDesktopApp.MatchString(rp.Cmd) {
			return true
		}
		cur = rp.Ppid
	}
	return false
}

func isUnderAnyCLI(pid float64, table *agents.ProcTable, roots map[float64]string) bool {
	for root := range roots {
		if table.IsUnder(pid, root) {
			return true
		}
	}
	return false
}

func cliOwnerTab(pid float64, table *agents.ProcTable, roots map[float64]string) string {
	for root, tid := range roots {
		if table.IsUnder(pid, root) {
			return tid
		}
	}
	return ""
}

func isUnderSet(pid float64, table *agents.ProcTable, roots map[float64]bool) bool {
	for root := range roots {
		if table.IsUnder(pid, root) {
			return true
		}
	}
	return false
}

func isUnderAnyShell(pid float64, table *agents.ProcTable, shells map[int]string) bool {
	for shPid := range shells {
		if table.IsUnder(pid, float64(shPid)) {
			return true
		}
	}
	return false
}

func isUnderWorkspaceShell(pid float64, table *agents.ProcTable, shells map[int]string, aliases []string) bool {
	if len(aliases) == 0 {
		return false
	}
	for shPid, shCwd := range shells {
		if !table.IsUnder(pid, float64(shPid)) {
			continue
		}
		if pathInAliases(shCwd, aliases) {
			return true
		}
	}
	return false
}

func workspaceAliases(dir string) []string {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return nil
	}
	cleaned := filepath.Clean(dir)
	aliases := []string{cleaned}
	if real, err := filepath.EvalSymlinks(cleaned); err == nil && real != "" {
		realClean := filepath.Clean(real)
		if realClean != cleaned {
			aliases = append(aliases, realClean)
		}
	}
	return aliases
}

func pathInAliases(target string, aliases []string) bool {
	target = strings.TrimSpace(target)
	if target == "" || len(aliases) == 0 {
		return false
	}
	cleaned := filepath.Clean(target)
	for _, base := range aliases {
		if isSameOrSubdir(cleaned, base) {
			return true
		}
	}
	return false
}

func isSameOrSubdir(target, base string) bool {
	if target == "" || base == "" {
		return false
	}
	if runtime.GOOS == "windows" {
		tLow := strings.ToLower(target)
		bLow := strings.ToLower(base)
		if tLow == bLow {
			return true
		}
		sep := string(filepath.Separator)
		if !strings.HasSuffix(bLow, sep) {
			bLow += sep
		}
		return strings.HasPrefix(tLow, bLow)
	}
	if target == base {
		return true
	}
	sep := string(filepath.Separator)
	if !strings.HasSuffix(base, sep) {
		base += sep
	}
	return strings.HasPrefix(target, base)
}

func cmdContainsWorkspace(cmd string, aliases []string) bool {
	if cmd == "" || len(aliases) == 0 {
		return false
	}
	checkCmd := cmd
	if runtime.GOOS == "windows" {
		checkCmd = strings.ToLower(cmd)
	}
	for _, base := range aliases {
		if len(base) < 2 {
			continue
		}
		needle := base
		if runtime.GOOS == "windows" {
			needle = strings.ToLower(base)
		}
		idx := 0
		for {
			pos := strings.Index(checkCmd[idx:], needle)
			if pos < 0 {
				break
			}
			abs := idx + pos
			end := abs + len(needle)
			leftOK := abs == 0 || isCmdLeftBoundary(checkCmd[abs-1])
			rightOK := end == len(checkCmd) || isCmdRightBoundary(checkCmd[end])
			if leftOK && rightOK {
				return true
			}
			idx = end
		}
	}
	return false
}

func isCmdLeftBoundary(b byte) bool {
	return b == ' ' || b == '\t' || b == '"' || b == '\'' || b == '=' || b == ':'
}

func isCmdRightBoundary(b byte) bool {
	return b == ' ' || b == '\t' || b == '"' || b == '\'' || b == '/' || b == '\\' || b == ':'
}

func sourceRank(s Source) int {
	switch s {
	case SourceSession:
		return 0
	case SourceTerminal:
		return 1
	default:
		return 2
	}
}

func osPlatform() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	return runtime.GOOS
}
