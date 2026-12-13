package grok

import "testing"

func TestUsageCacheWrites(t *testing.T) {
	events := ParseLine(`{"type":"usage","usage":{"input_tokens":10,"cache_read_input_tokens":20,"cache_creation_input_tokens":30,"output_tokens":2}}`)
	if len(events) != 2 || events[0].Get("tokens") != 62.0 {
		t.Fatalf("usage missed cache writes: %+v", events)
	}
}
