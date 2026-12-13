package shared

import "testing"

func TestTranscriptCacheWrites(t *testing.T) {
	first := UsageOf(o("input_tokens", 10.0, "cache_read_input_tokens", 20.0, "cache_creation_input_tokens", 30.0, "output_tokens", 2.0))
	usage := AddUsage(nil, first)
	if usage.Get("cacheWriteTokens") != 30.0 || usage.Get("contextTokens") != 62.0 {
		t.Fatal("missing cache creation on import")
	}
	usage = AddUsage(usage, UsageOf(o("input_tokens", 20.0, "output_tokens", 1.0)))
	if usage.Has("cacheWriteTokens") || usage.Has("cacheReadTokens") || usage.Get("contextTokens") != 21.0 {
		t.Fatal("stale cached input from previous request")
	}
	dsh := AddUsage(nil, UsageOf(o("inputTokens", 10.0, "cacheWriteTokens", 21.0)))
	if dsh.Get("cacheWriteTokens") != 21.0 {
		t.Fatal("missing camel-case cache writes")
	}
}
