package harness

import (
	"path/filepath"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

// 后台标签跑完一轮要留一个「已完成」的点（侧栏行尾），点进这个标签就消失；
// 失败 / 取消不留（失败有自己的红点）。
func TestFinishLeavesDoneDotUntilOpened(t *testing.T) {
	tmp := t.TempDir()
	o := New(Deps{Root: filepath.Join(tmp, "h"), Home: tmp, DefaultCwd: filepath.Join(tmp, "docs", "nomi"),
		LegacyDefaultCwd: filepath.Join(tmp, "docs"), Logger: nopLogger{}, Ports: nopPorts{}})
	defer o.Dispose()

	tab := o.CreateTab(util.NewObj("backend", "claude", "activate", false))
	id := util.Str(tab.Get("id"))
	// 模拟已开启会话的标签，切走时不会被空标签回收删掉
	o.mu.Lock()
	o.tabLocked(id).Set("cliSessionId", "sess-bg")
	o.mu.Unlock()
	// 激活标签切到 MainTabID，使 id 处于后台状态
	o.SetActiveTab(MainTabID)

	o.finish(o.tab(id), true, "done", nil)
	if !truthy(o.tab(id).Get("finished")) {
		t.Fatal("后台标签成功跑完一轮应该留一个完成点")
	}

	// 点开即看过：清掉完成点、未读计数与手动未读时间
	o.SetActiveTab(id)
	if truthy(o.tab(id).Get("finished")) {
		t.Fatal("进过会话后完成点应该消失")
	}
	if jsToNumber(o.tab(id).Get("unread")) != 0 {
		t.Fatal("进过会话后未读也应该清零")
	}
	if o.tab(id).Get("unreadAt") != nil {
		t.Fatal("进过会话后 unreadAt 应该消失")
	}

	// 后台标签失败不留完成点：上一次的标记要被清掉，不能挂着骗人
	o.SetActiveTab(MainTabID)
	o.finish(o.tab(id), true, "done", nil)
	if !truthy(o.tab(id).Get("finished")) {
		t.Fatal("后台标签成功跑完应该先打上完成点")
	}
	e := "error_during_execution"
	o.finish(o.tab(id), false, "", &e)
	if truthy(o.tab(id).Get("finished")) {
		t.Fatal("失败不该留完成点")
	}
}

// 用户此刻正处于激活标签并看着它完成，切到其他会话后也不该再显示已完成圆点提示。
func TestFinishActiveTabDoesNotLeaveDoneDotAfterSwitching(t *testing.T) {
	tmp := t.TempDir()
	o := New(Deps{Root: filepath.Join(tmp, "h"), Home: tmp, DefaultCwd: filepath.Join(tmp, "docs", "nomi"),
		LegacyDefaultCwd: filepath.Join(tmp, "docs"), Logger: nopLogger{}, Ports: focusedPorts{}})
	defer o.Dispose()

	tabA := o.CreateTab(util.NewObj("backend", "codex", "activate", true))
	idA := util.Str(tabA.Get("id"))
	tabB := o.CreateTab(util.NewObj("backend", "claude", "activate", false))
	idB := util.Str(tabB.Get("id"))
	o.mu.Lock()
	o.tabLocked(idA).Set("cliSessionId", "sess-a")
	o.tabLocked(idB).Set("cliSessionId", "sess-b")
	o.mu.Unlock()

	o.SetActiveTab(idA)
	o.finish(o.tab(idA), true, "done in current tab", nil)
	if truthy(o.tab(idA).Get("finished")) {
		t.Fatal("当前激活标签跑完不该打上完成点")
	}

	// 切换到其他会话（或主对话）：原会话 idA 不应冒出完成点或未读计数
	o.SetActiveTab(idB)
	if truthy(o.tab(idA).Get("finished")) {
		t.Fatal("在当前会话完成后切换到其他会话，原会话不应显示完成点")
	}
	if jsToNumber(o.tab(idA).Get("unread")) != 0 {
		t.Fatalf("在当前会话完成后切换到其他会话，原会话 unread = %v, want 0", o.tab(idA).Get("unread"))
	}

	o.SetActiveTab(MainTabID)
	if truthy(o.tab(idA).Get("finished")) {
		t.Fatal("切回主对话后，此前正在看的会话也不应显示完成点")
	}
}
