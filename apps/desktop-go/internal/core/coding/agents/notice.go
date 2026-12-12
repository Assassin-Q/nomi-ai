package agents

import "github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"

// Notice：桌面通知（"" = undefined）。
type Notice struct {
	Kind, Endpoint, Status, Title, Body, Text string
	// Session：所属的 Nomi 标签（你正看着它时不弹，见 island.ShouldShow）；外部终端里的会话为 ""
	Session string
	// OpenSession：跨会话合并后用于点击通知跳转的优先会话（不影响 Session 与 ShouldShow）
	OpenSession string
	Bubble      *util.Obj
	Passive     bool
}

// Obj：测试 / 日志用的 JSON 形状。
func (n Notice) Obj() *util.Obj {
	o := util.NewObj("kind", n.Kind)
	if n.Endpoint != "" {
		o.Set("endpoint", n.Endpoint)
	}
	o.Set("status", n.Status)
	o.Set("title", n.Title)
	o.Set("body", n.Body)
	o.Set("text", n.Text)
	if n.Bubble != nil {
		o.Set("bubble", n.Bubble)
	}
	if n.Passive {
		o.Set("passive", true)
	}
	return o
}
