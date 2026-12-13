package drivers

import (
	"errors"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/clisdk"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/clisdk/rpc"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func (d *AppServerDriver) Send(input TurnInput) *util.Future[TurnResult] {
	d.mu.Lock()
	if d.ThreadID == nil || *d.ThreadID == "" {
		d.mu.Unlock()
		return util.RejectedFuture[TurnResult](errors.New("app-server thread not started"))
	}
	tid := *d.ThreadID
	d.mu.Unlock()
	var in any
	if input.Blocks != nil {
		in = input.Blocks
	} else {
		in = []any{O("type", "text", "text", input.Text, "text_elements", []any{})}
	}
	params := O("threadId", tid, "input", in)
	if input.Params != nil {
		params.Assign(input.Params)
	}
	return d.startTurn("turn/start", params)
}

// Compact：手动压缩上下文（thread/compact/start，应答为空对象）。服务端把它当作一轮
// （turn/started → contextCompaction 条目 → turn/completed），结束方式与 Send 相同；轮次 id 从 turn/started 取。
func (d *AppServerDriver) Compact() *util.Future[TurnResult] {
	d.mu.Lock()
	if d.ThreadID == nil || *d.ThreadID == "" {
		d.mu.Unlock()
		return util.RejectedFuture[TurnResult](errors.New("app-server thread not started"))
	}
	tid := *d.ThreadID
	d.mu.Unlock()
	return d.startTurn("thread/compact/start", O("threadId", tid))
}

func (d *AppServerDriver) startTurn(method string, params Json) *util.Future[TurnResult] {
	d.mu.Lock()
	if d.turn != nil {
		d.mu.Unlock()
		return util.RejectedFuture[TurnResult](errors.New("previous turn still running"))
	}
	turn := &appTurn{localID: pick(d.o.NewID)(), started: util.NewFuture[struct{}](), totalsBefore: d.Totals, p: util.NewFuture[TurnResult]()}
	d.turn = turn
	d.mu.Unlock()

	req := d.Conn.Request(method, params, rpc.RequestOptions{})
	go func() {
		r, err := req.Wait()
		if err == nil {
			d.mu.Lock()
			if v := getp(getp(r, "turn"), "id"); v != nil {
				s := util.JSString(v)
				turn.serverID = &s
			}
			d.mu.Unlock()
			turn.started.Resolve(struct{}{})
			return
		}
		d.mu.Lock()
		if d.turn == turn {
			d.turn = nil
		}
		shouldReject := !turn.settled
		turn.settled = true
		d.mu.Unlock()
		turn.started.Resolve(struct{}{})
		if shouldReject {
			turn.p.Reject(errors.New(rpc.InnermostMessage(err.Error())))
		}
	}()
	return turn.p
}

func (d *AppServerDriver) Interrupt() *util.Future[struct{}] {
	return util.AsyncFuture(func() (struct{}, error) {
		d.cancelPermissions()
		d.mu.Lock()
		turn := d.turn
		d.mu.Unlock()
		if turn == nil {
			return struct{}{}, nil
		}
		turn.started.Wait()
		d.mu.Lock()
		if turn.settled || d.turn != turn || turn.serverID == nil || *turn.serverID == "" || d.ThreadID == nil || *d.ThreadID == "" {
			d.mu.Unlock()
			return struct{}{}, nil
		}
		tid := *d.ThreadID
		sid := *turn.serverID
		d.mu.Unlock()
		_, err := d.Conn.Request("turn/interrupt", O("threadId", tid, "turnId", sid), rpc.RequestOptions{}).Wait()
		return struct{}{}, err
	})
}

// Steer：turn/steer 把用户消息追加进正在进行的这一轮（expectedTurnId 不匹配时服务端拒绝，返回 false）。
// 实测 0.164：立刻应答，模型取走时发出一个 userMessage 条目，同一轮继续。turn/start 的应答没回来时先等它。
func (d *AppServerDriver) Steer(text string) *util.Future[bool] {
	d.mu.Lock()
	turn := d.turn
	if turn == nil || turn.settled || d.ThreadID == nil || *d.ThreadID == "" {
		d.mu.Unlock()
		return util.ResolvedFuture(false)
	}
	d.mu.Unlock()
	return d.steerTurn(turn, text)
}

func (d *AppServerDriver) steerTurn(turn *appTurn, text string) *util.Future[bool] {
	return util.AsyncFuture(func() (bool, error) {
		turn.started.Wait()
		d.mu.Lock()
		if turn.settled || d.turn != turn || turn.serverID == nil || *turn.serverID == "" || d.ThreadID == nil || *d.ThreadID == "" {
			d.mu.Unlock()
			return false, nil
		}
		tid := *d.ThreadID
		sid := *turn.serverID
		d.mu.Unlock()
		_, err := d.Conn.Request("turn/steer", O(
			"threadId", tid,
			"expectedTurnId", sid,
			"input", []any{O("type", "text", "text", text, "text_elements", []any{})},
		), rpc.RequestOptions{}).Wait()
		return err == nil, nil
	})
}

func (d *AppServerDriver) Close() *util.Future[struct{}] {
	d.cancelPermissions()
	clisdk.EndChild(d.o.Child, d.o.Kill)
	return util.ResolvedFuture(struct{}{})
}
