package stream

import (
	"strings"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/gateway/stream/sse"
	u "github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func TestChatToGeminiStreamPreservesToolThoughtSignature(t *testing.T) {
	// 1. 首 chunk 带 extra_content.google.thought_signature
	// 2. 尾 chunk 延迟带 extra_content.google.thought_signature
	cases := []struct {
		name   string
		chunks []string
		want   string
	}{
		{
			name: "head-signature",
			chunks: []string{
				`data: {"id":"c1","model":"gemini-3","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"run_shell_command","arguments":"{\"cmd\":"},"extra_content":{"google":{"thought_signature":"sig_head"}}}]}}]}` + "\n\n",
				`data: {"id":"c1","model":"gemini-3","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"ls\"}"}}]},"finish_reason":"tool_calls"}]}` + "\n\n",
				"data: [DONE]\n\n",
			},
			want: "sig_head",
		},
		{
			name: "tail-signature",
			chunks: []string{
				`data: {"id":"c2","model":"gemini-3","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_2","type":"function","function":{"name":"run_shell_command","arguments":"{\"cmd\":\"pwd\"}"}}]}}]}` + "\n\n",
				`data: {"id":"c2","model":"gemini-3","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"extra_content":{"google":{"thought_signature":"sig_tail"}}}]}}]}` + "\n\n",
				`data: {"id":"c2","model":"gemini-3","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}` + "\n\n",
				"data: [DONE]\n\n",
			},
			want: "sig_tail",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			conv := CreateStreamConverter("chat", "gemini", ConvertOptions{})
			var out strings.Builder
			for _, ch := range tc.chunks {
				out.WriteString(conv.Push(ch))
			}
			out.WriteString(conv.End())

			var parser sse.Parser
			evs := append(parser.Push(out.String()), parser.End()...)
			foundSig := ""
			for _, ev := range evs {
				v, err := u.ParseString(ev.Data)
				if err != nil {
					continue
				}
				o := u.AsObj(v)
				for _, cand := range u.AsArr(o.Get("candidates")) {
					for _, p := range u.AsArr(u.AsObj(cand.Get("content")).Get("parts")) {
						if u.Truthy(p.Get("functionCall")) {
							if s := u.Str(p.Get("thoughtSignature")); s != "" {
								foundSig = s
							}
						}
					}
				}
			}
			if foundSig != tc.want {
				t.Fatalf("%s: gemini SSE functionCall thoughtSignature = %q, want %q\nraw:\n%s", tc.name, foundSig, tc.want, out.String())
			}
		})
	}
}

func TestChatToGeminiJsonAndStripSignatures(t *testing.T) {
	chatResp := u.NewObj("id", "c3", "model", "gemini-3", "choices", []any{
		u.NewObj("index", 0.0, "finish_reason", "tool_calls", "message", u.NewObj(
			"role", "assistant",
			"tool_calls", []any{
				u.NewObj("id", "call_3", "type", "function",
					"function", u.NewObj("name", "read_file", "arguments", `{"path":"a.go"}`),
					"extra_content", u.NewObj("google", u.NewObj("thought_signature", "sig_json_99")),
				),
			},
		)),
	})
	evs := JsonToEvents("chat", chatResp, "")
	agg := EventsToJson("gemini", evs, "gemini-3", nil)
	if !agg.OK {
		t.Fatalf("EventsToJson failed: %+v", agg)
	}
	body := u.AsObj(agg.Body)
	cands := u.AsArr(body.Get("candidates"))
	parts := u.AsArr(u.AsObj(cands[0].Get("content")).Get("parts"))
	if len(parts) != 1 || u.Str(parts[0].Get("thoughtSignature")) != "sig_json_99" {
		t.Fatalf("EventsToJson gemini functionCall thoughtSignature = %s", u.Stringify(body))
	}
}
