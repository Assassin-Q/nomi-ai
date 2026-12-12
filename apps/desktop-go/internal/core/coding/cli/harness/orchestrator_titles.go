package harness

import (
	"strings"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/cliplugins/shared"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/clisdk"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

// RepairTabTitles：启动时修一遍已有标签的标题。以前从本机历史打开的会话可能拿 Nomi 注入的沙箱说明 /
// 带入的前文当了标题；还叫默认名（「Claude Code 11」）但已经说过话的标签也补上。都按第一句提问起标题
// （与 armHeuristicTitle 一样截 30 字）；取不到时，坏标题退回默认名，默认名保持不动。空标签不动
func (o *Orchestrator) RepairTabTitles() {
	sbxStatus := o.SandboxStatus()
	o.mu.Lock()
	var needDisk []string
	for _, k := range o.tabs.Keys() {
		tab := o.tabLocked(k)
		if k == MainTabID || tab == nil || str(tab, "backend") == "nomi" {
			continue
		}
		title := str(tab, "title")
		head := clisdk.JSTrimStart(title)
		leaked := strings.HasPrefix(head, clisdk.SandboxNoteStart) || strings.HasPrefix(head, "[Nomi]")
		if !leaked && !isGeneratedTabTitle(title, str(tab, "backend")) {
			continue
		}
		if o.messages[k] == nil {
			needDisk = append(needDisk, k)
		}
	}
	o.mu.Unlock()

	diskMsgs := map[string][]*util.Obj{}
	for _, k := range needDisk {
		diskMsgs[k] = o.readMessagesFile(k)
	}

	o.mu.Lock()
	n := 0
	for _, k := range o.tabs.Keys() {
		tab := o.tabLocked(k)
		if k == MainTabID || tab == nil {
			continue
		}
		backend := str(tab, "backend")
		if backend == "nomi" {
			continue
		}
		title := str(tab, "title")
		head := clisdk.JSTrimStart(title)
		leaked := strings.HasPrefix(head, clisdk.SandboxNoteStart) || strings.HasPrefix(head, "[Nomi]")
		if !leaked && !isGeneratedTabTitle(title, backend) {
			continue
		}
		msgs := o.messages[k]
		if msgs == nil {
			msgs = diskMsgs[k]
		}
		var next *string
		for _, m := range msgs {
			if m.Get("role") == "user" {
				if c, _ := m.Get("content").(string); c != "" {
					next = shared.CleanTitle(c, 30)
				}
				break
			}
		}
		switch {
		case next != nil && *next != title:
			tab.Set("title", *next)
		case next == nil && leaked:
			tab.Set("title", backendTitle(backend))
		default:
			continue
		}
		n++
	}
	var eff *changedEffect
	if n > 0 {
		ce := o.prepareChangedLocked(sbxStatus)
		eff = &ce
	}
	o.mu.Unlock()
	if eff != nil {
		o.flushChanged(*eff)
	}
}

// armHeuristicTitleLocked = armHeuristicTitle：首条启发式标题；仅默认生成名时改写并挂起 pending（须持 o.mu）。
func (o *Orchestrator) armHeuristicTitleLocked(tab *util.Obj, prompt string) {
	backend := str(tab, "backend")
	if backend == "nomi" {
		return
	}
	id := str(tab, "id")
	title := str(tab, "title")
	if !isGeneratedTabTitle(title, backend) {
		if _, ok := o.autoTitlePending[id]; !ok {
			return
		}
	}
	cleaned := shared.CleanTitle(prompt, 30)
	if cleaned == nil {
		return
	}
	if isGeneratedTabTitle(title, backend) {
		o.autoTitlePending[id] = struct{}{}
		tab.Set("title", *cleaned)
	}
}
