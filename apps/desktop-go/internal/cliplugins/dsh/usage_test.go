package dsh

import (
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func TestStepCacheWrites(t *testing.T) {
	parse := NewParser()
	parse(`{"type":"status","phase":"step_end","usage":{"inputTokens":10,"cacheWriteTokens":30}}`)
	parse(`{"type":"status","phase":"step_end","usage":{"inputTokens":20,"cacheReadTokens":5,"cacheWriteTokens":40}}`)
	events := parse(`{"type":"final","text":"ok"}`)
	if len(events) != 1 {
		t.Fatal("expected final usage")
	}
	u := util.AsObj(events[0].Get("usage"))
	if u.Get("cacheWriteTokens") != 70.0 || u.Get("contextTokens") != 65.0 {
		t.Fatal(util.Stringify(u))
	}
}
