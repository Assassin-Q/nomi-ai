package mascot

import "testing"

type testWin struct {
	bounds    IRect
	visible   bool
	minimized bool
	destroyed bool
	resizable bool
}

func (w *testWin) IsDestroyed() bool         { return w.destroyed }
func (w *testWin) GetPosition() (int, int)   { return w.bounds.X, w.bounds.Y }
func (w *testWin) GetSize() (int, int)       { return w.bounds.Width, w.bounds.Height }
func (w *testWin) GetBounds() IRect          { return w.bounds }
func (w *testWin) SetBounds(r IRect)         { w.bounds = r }
func (w *testWin) SetPosition(x, y int)      { w.bounds.X, w.bounds.Y = x, y }
func (w *testWin) IsResizable() bool         { return w.resizable }
func (w *testWin) SetResizable(b bool)       { w.resizable = b }
func (w *testWin) IsVisible() bool           { return w.visible }
func (w *testWin) IsMinimized() bool         { return w.minimized }
func (w *testWin) SetIgnoreMouseEvents(bool) {}
func (w *testWin) SetShape([]IRect)          {}

type published struct {
	ch      string
	payload any
}

type testHost struct {
	now      float64
	cursor   pt
	displays []Rect
	afters   []float64
	nextFn   func()
	events   []published
}

func (h *testHost) Now() float64 { return h.now }
func (h *testHost) After(ms float64, f func()) func() {
	h.afters = append(h.afters, ms)
	h.nextFn = f
	return func() { h.nextFn = nil }
}
func (h *testHost) Cursor() (float64, float64) { return h.cursor.X, h.cursor.Y }
func (h *testHost) Displays() []Rect           { return h.displays }
func (h *testHost) Publish(ch string, p any)   { h.events = append(h.events, published{ch, p}) }
func (h *testHost) Info(string, any)           {}
func (h *testHost) Warn(string, any)           {}

func (h *testHost) step(ms float64) {
	h.now += ms
	if fn := h.nextFn; fn != nil {
		h.nextFn = nil
		fn()
	}
}

func TestControllerTickIdleOutsideCursorAndImmediateLeave(t *testing.T) {
	sz := MascotWindowSize(DefaultMascotScale)
	win := &testWin{
		bounds:  IRect{X: 100, Y: 100, Width: int(sz.Width), Height: int(sz.Height)},
		visible: true,
	}
	host := &testHost{
		displays: []Rect{{X: 0, Y: 0, Width: 1920, Height: 1080}},
		cursor:   pt{X: 900, Y: 900}, // 窗外
	}
	ctl := NewController(win, host, func() float64 { return 0.5 }, nil, "darwin")
	ctl.Start()

	// 推进超过 activeHoldMS，同时持续在窗外移动鼠标：不得锁定在 60Hz (tickMS)
	for i := 0; i < 6; i++ {
		host.cursor.X += 15
		host.step(100)
	}
	lastDelay := host.afters[len(host.afters)-1]
	if lastDelay != idleTickMS {
		t.Fatalf("expected idleTickMS (%v) when cursor moves outside window, got %v", idleTickMS, lastDelay)
	}

	// 静止期间不应每 30 帧重复发送 mascot.body
	host.events = nil
	for i := 0; i < 35; i++ {
		host.step(idleTickMS)
	}
	for _, ev := range host.events {
		if ev.ch == "mascot.body" {
			t.Fatalf("unexpected mascot.body broadcast while idle: %+v", ev.payload)
		}
	}

	// 鼠标先进入窗内，然后在极短时间内（< cursorMS）移出窗外：必须立即发送 Inside: false
	host.cursor = pt{X: 200, Y: 200}
	host.step(50)
	host.events = nil
	host.cursor = pt{X: 900, Y: 900}
	host.step(5) // 小于 cursorMS (33.3ms)
	var gotLeave bool
	for _, ev := range host.events {
		if ev.ch == "mascot.cursor" {
			ce := ev.payload.(CursorEvent)
			if !ce.Inside {
				gotLeave = true
			}
		}
	}
	if !gotLeave {
		t.Fatal("expected immediate mascot.cursor with Inside=false when leaving window")
	}
}
