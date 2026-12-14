package desktop

import (
	"path/filepath"
	"runtime"
	"strings"
)

// BrokerView：view()
type BrokerView struct {
	Scopes       []Scope  `json:"scopes"`
	Policies     *OMap    `json:"policies"`
	LocalOnly    bool     `json:"localOnly"`
	CloudAcked   []string `json:"cloudAcked"`
	CommandRules []string `json:"commandRules"`
	// ProtectedPaths：用户加的受保护文件夹
	ProtectedPaths []string `json:"protectedPaths"`
	// CliEnvAllow：放行给 agent 的环境变量名
	CliEnvAllow []string `json:"cliEnvAllow"`
	// CliSandbox：agent 的系统沙箱开关；CliSandboxAllow：沙箱里「始终允许」的授权
	CliSandbox      bool           `json:"cliSandbox"`
	CliSandboxAllow []SandboxAllow `json:"cliSandboxAllow"`
}

func (b *PermissionBroker) View() BrokerView {
	b.mu.Lock()
	defer b.mu.Unlock()
	pol := NewOMap()
	for _, k := range b.settings.Policies.Keys {
		pol.Set(k, b.settings.Policies.Vals[k])
	}
	return BrokerView{Scopes: b.scopesLocked(), Policies: pol, LocalOnly: b.settings.LocalOnly, CloudAcked: append([]string{}, b.settings.CloudAcked...),
		CommandRules: append([]string{}, b.settings.CommandRules...), ProtectedPaths: append([]string{}, b.settings.ProtectedPaths...),
		CliEnvAllow: append([]string{}, b.settings.CliEnvAllow...), CliSandbox: !b.settings.CliSandboxOff,
		CliSandboxAllow: append([]SandboxAllow{}, b.settings.CliSandboxAllow...)}
}

func (b *PermissionBroker) ResetAll() {
	b.mu.Lock()
	b.persisted = nil
	b.settings = DesktopSettings{Policies: NewOMap(), CloudAcked: []string{}}
	b.sessionScopes = nil
	b.sessionAllowed = map[string]bool{}
	b.convGrants = map[string]map[string]bool{}
	b.convCommandCwds = map[string]map[string]bool{}
	b.convRulesSuspended = map[string]float64{}
	b.saveLocked()
	b.mu.Unlock()
	b.notify()
}

// computerAlwaysTools：「始终允许」写入的工具策略。坐标点击是 destructive，不进这张表
// （破坏性工具的默认策略不能改成始终允许）；对话授权和这个开关仍然覆盖它，见 Authorize。
func computerAlwaysTools() []string {
	out := []string{}
	for _, k := range ToolDangerKeys {
		if ToolGroup(k) == "computer" && ToolDanger[k] != "destructive" {
			out = append(out, k)
		}
	}
	return out
}

// computerAlwaysLocked：桌面操作是不是都设成了「始终允许」（调用方持锁）
func (b *PermissionBroker) computerAlwaysLocked() bool {
	for _, k := range computerAlwaysTools() {
		v, ok := b.settings.Policies.Get(k)
		if !ok || string(v) != `"always"` {
			return false
		}
	}
	return true
}

// ComputerAlways：桌面操作是否「始终允许」（设置页的开关）
func (b *PermissionBroker) ComputerAlways() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.computerAlwaysLocked()
}

// SetComputerAlways：桌面操作都设成「始终允许」/ 恢复默认（每次运行第一次询问）
func (b *PermissionBroker) SetComputerAlways(on bool) {
	b.mu.Lock()
	for _, k := range computerAlwaysTools() {
		if on {
			b.settings.Policies.Set(k, "always")
		} else {
			b.settings.Policies.Delete(k)
		}
		delete(b.sessionAllowed, k)
	}
	b.saveLocked()
	b.mu.Unlock()
	b.notify()
}

// normalizeCommandCwd：Windows 下同一工作目录可能从不同调用路径以
// D:\\work、D:/work 或带尾部斜杠的形式传入；会话级命令授权应把它们视为同一目录。
func normalizeCommandCwd(cwd string) string {
	cwd = strings.TrimSpace(cwd)
	if cwd == "" {
		return ""
	}
	cwd = filepath.Clean(cwd)
	if runtime.GOOS == "windows" {
		cwd = strings.ToLower(cwd)
	}
	return cwd
}

// convCommandAllowed：这个对话里「本会话始终执行」过当前工作目录中的普通命令
func (b *PermissionBroker) convCommandAllowed(conv string, i AuthorizeInput) bool {
	if !ReviewedTools[i.Tool] {
		return false
	}
	cmd, cwd, ok := parseCommandArgs(i.Args)
	if !ok || normalizeCommandCwd(cwd) == "" {
		return false
	}
	// 即使用户允许了当前目录，凭据、发布、推送和其他明确的对外 / 不可逆命令仍要逐次确认。
	if cls := ClassifyCommand(cmd); cls == "credential" || cls == "never" || cls == "external" {
		return false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.convCommandCwds[conv][normalizeCommandCwd(cwd)]
}

func (b *PermissionBroker) allowConvCommand(conv string, i AuthorizeInput) {
	cmd, cwd, ok := parseCommandArgs(i.Args)
	if !ok || conv == "" || normalizeCommandCwd(cwd) == "" {
		return
	}
	if cls := ClassifyCommand(cmd); cls == "credential" || cls == "never" || cls == "external" {
		return
	}
	b.mu.Lock()
	if b.convCommandCwds[conv] == nil {
		b.convCommandCwds[conv] = map[string]bool{}
	}
	b.convCommandCwds[conv][normalizeCommandCwd(cwd)] = true
	b.mu.Unlock()
}
