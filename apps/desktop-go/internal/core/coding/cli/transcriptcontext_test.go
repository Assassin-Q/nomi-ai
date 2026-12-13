package cli

import (
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func TestLastTranscriptContextUnclassified(t *testing.T) {
	for _, tc := range []struct {
		text        string
		total, rest float64
	}{
		{`{"type":"user","message":{"content":"abcd"}}
{"type":"assistant","message":{"content":[{"type":"text","text":"done"}],"usage":{"input_tokens":100,"cache_read_input_tokens":800,"cache_creation_input_tokens":100,"output_tokens":1}}}`, 1001, 999},
		{`{"type":"system","subtype":"compact_boundary","compactMetadata":{"postTokens":500}}`, 500, 500},
		{`{"type":"assistant","message":{"content":[{"type":"text","text":"abcdefgh"},{"type":"thinking","thinking":"abcdefgh"}],"usage":{"input_tokens":1}}}`, 1, 0},
	} {
		result := LastTranscriptContext(tc.text)
		bd := util.AsObj(result.Get("breakdown"))
		if result.Get("contextTokens") != tc.total || bd.Get("system") != 0.0 || bd.Get("unclassified") != tc.rest {
			t.Fatalf("unexpected result: %s", util.Stringify(result))
		}
		var sum float64
		for _, key := range bd.Keys() {
			sum += bd.Get(key).(float64)
		}
		if sum != tc.total {
			t.Fatalf("sum %v differs: %s", sum, util.Stringify(result))
		}
	}
}
