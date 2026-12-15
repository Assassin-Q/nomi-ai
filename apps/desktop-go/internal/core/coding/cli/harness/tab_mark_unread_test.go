package harness

import (
	"path/filepath"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

// 侧栏手动「标记为未读 / 已读」（#503）：unreadAt 记在标签上，切走、重启都在；进标签（点开）就清掉。
func TestMarkTabUnreadPersistsUntilOpened(t *testing.T) {
	tmp := t.TempDir()
	o := New(Deps{Root: filepath.Join(tmp, "h"), Home: tmp, DefaultCwd: filepath.Join(tmp, "docs", "nomi"),
		LegacyDefaultCwd: filepath.Join(tmp, "docs"), Logger: nopLogger{}, Ports: nopPorts{}})
	defer o.Dispose()

	tab := o.CreateTab(util.NewObj("backend", "claude", "activate", false))
	id := util.Str(tab.Get("id"))
	// 主标签在前：这个标签不在前台，标未读才会写下 unreadAt
	o.SetActiveTab(MainTabID)

	at := int64(1700000000000)
	o.MarkTabUnread(id, &at)
	if v := jsToNumber(o.tab(id).Get("unreadAt")); v != float64(at) {
		t.Fatalf("标记为未读后 unreadAt = %v (%T)", o.tab(id).Get("unreadAt"), o.tab(id).Get("unreadAt"))
	}

	// 切走再切回别的标签：标记还在（不是内存里的临时状态）
	other := o.CreateTab(util.NewObj("backend", "codex", "activate", true))
	o.SetActiveTab(util.Str(other.Get("id")))
	if v := jsToNumber(o.tab(id).Get("unreadAt")); v != float64(at) {
		t.Fatalf("切走后面 unreadAt = %v", o.tab(id).Get("unreadAt"))
	}

	// 点开 = 已读：清掉未读标记与完成点
	o.SetActiveTab(id)
	if o.tab(id).Get("unreadAt") != nil {
		t.Fatal("进过会话后未读标记应该消失")
	}
	if truthy(o.tab(id).Get("finished")) {
		t.Fatal("进过会话后完成点应该消失")
	}
}

func TestMarkTabUnreadReadAndFrontTab(t *testing.T) {
	tmp := t.TempDir()
	o := New(Deps{Root: filepath.Join(tmp, "h"), Home: tmp, DefaultCwd: filepath.Join(tmp, "docs", "nomi"),
		LegacyDefaultCwd: filepath.Join(tmp, "docs"), Logger: nopLogger{}, Ports: nopPorts{}})
	defer o.Dispose()

	tab := o.CreateTab(util.NewObj("backend", "claude", "activate", false))
	id := util.Str(tab.Get("id"))
	o.SetActiveTab(MainTabID)
	at := int64(1700000000000)
	o.MarkTabUnread(id, &at)

	// 手动标为已读：即使不在前台也清掉
	o.MarkTabUnread(id, nil)
	if o.tab(id).Get("unreadAt") != nil {
		t.Fatal("标为已读后未读标记应该消失")
	}

	// 正在看的标签不会被标成未读：点它就是看到了
	o.SetActiveTab(id)
	o.MarkTabUnread(id, &at)
	if o.tab(id).Get("unreadAt") != nil {
		t.Fatal("前台标签不该被标为未读")
	}
}

func TestMarkTabUnreadNilClearsFinishedAndUnreadWithoutChangingActiveTab(t *testing.T) {
	tmp := t.TempDir()
	o := New(Deps{Root: filepath.Join(tmp, "h"), Home: tmp, DefaultCwd: filepath.Join(tmp, "docs", "nomi"),
		LegacyDefaultCwd: filepath.Join(tmp, "docs"), Logger: nopLogger{}, Ports: nopPorts{}})
	defer o.Dispose()

	tabA := o.CreateTab(util.NewObj("backend", "claude", "activate", false))
	idA := util.Str(tabA.Get("id"))
	tabB := o.CreateTab(util.NewObj("backend", "codex", "activate", true))
	idB := util.Str(tabB.Get("id"))
	o.SetActiveTab(idB)

	// 让 idA 在后台跑完，积累 finished 和 unread
	o.finish(o.tab(idA), true, "done in bg", nil)
	if !truthy(o.tab(idA).Get("finished")) || jsToNumber(o.tab(idA).Get("unread")) != 1 {
		t.Fatalf("后台完成应有 finished=true, unread=1; got finished=%v unread=%v",
			o.tab(idA).Get("finished"), o.tab(idA).Get("unread"))
	}

	// 对非焦点但可见的标签（如分屏另一侧）或右键「标记为已读」调 MarkTabUnread(idA, nil)
	o.MarkTabUnread(idA, nil)
	if truthy(o.tab(idA).Get("finished")) || jsToNumber(o.tab(idA).Get("unread")) != 0 || o.tab(idA).Get("unreadAt") != nil {
		t.Fatalf("MarkTabUnread(nil) 应清掉 finished/unread/unreadAt; got finished=%v unread=%v unreadAt=%v",
			o.tab(idA).Get("finished"), o.tab(idA).Get("unread"), o.tab(idA).Get("unreadAt"))
	}
	o.mu.Lock()
	activeID := o.activeTabID
	o.mu.Unlock()
	if activeID != idB {
		t.Fatalf("MarkTabUnread(nil) 不应抢走 activeTabID: got %q want %q", activeID, idB)
	}
}
