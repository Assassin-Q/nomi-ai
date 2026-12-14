package request

import (
	"strings"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/gateway/ir"
	u "github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func str(s string) *string { return &s }

func assistantWithCall(thinking string, callID string) ir.Message {
	parts := []ir.Part{}
	if thinking != "" {
		parts = append(parts, ir.Part{Kind: "thinking", Text: str(thinking)})
	}
	parts = append(parts, ir.Part{Kind: "tool_call", CallID: str(callID), Name: str("look"), Args: str("{}")})
	return ir.Message{Role: "assistant", Parts: parts}
}

// thinking 系上游（DeepSeek / Kimi / GLM）在请求回传时对 reasoning_content 做存在性校验：
// 带 tool_calls 的 assistant 即使这一步没有思考内容，也必须回传空串，否则整轮 400。
func TestEncodeChatReasoningPassbackFillsEmpty(t *testing.T) {
	r := &ir.Request{
		Model: "m",
		Messages: []ir.Message{
			{Role: "user", Parts: []ir.Part{{Kind: "text", Text: str("q")}}},
			assistantWithCall("thought", "call_1"),
			{Role: "user", Parts: []ir.Part{{Kind: "text", Text: str("q2")}}},
			assistantWithCall("", "call_2"),
		},
	}
	body := u.Stringify(EncodeChat(r, nil, EncodeOptions{ReasoningPassback: true}))

	if !strings.Contains(body, `"reasoning_content":"thought"`) {
		t.Fatalf("有思考内容时应原样回传：%s", body)
	}
	if !strings.Contains(body, `"reasoning_content":""`) {
		t.Fatalf("没有思考内容的 assistant(tool_calls) 必须补空串：%s", body)
	}
}

// 不需要回传的模型（OpenAI 官方等）不能被塞进未知字段
func TestEncodeChatReasoningPassbackOff(t *testing.T) {
	r := &ir.Request{
		Model: "m",
		Messages: []ir.Message{
			{Role: "user", Parts: []ir.Part{{Kind: "text", Text: str("q")}}},
			assistantWithCall("", "call_1"),
		},
	}
	body := u.Stringify(EncodeChat(r, nil, EncodeOptions{}))
	if strings.Contains(body, "reasoning_content") {
		t.Fatalf("未开启回传时不应出现 reasoning_content：%s", body)
	}
}

func TestGeminiAndChatFunctionCallThoughtSignatureRoundTrip(t *testing.T) {
	gemReq := u.NewObj("contents", []any{
		u.NewObj("role", "user", "parts", []any{u.NewObj("text", "run ls")}),
		u.NewObj("role", "model", "parts", []any{
			u.NewObj("functionCall", u.NewObj("id", "c1", "name", "run_shell_command", "args", u.NewObj("cmd", "ls")), "thoughtSignature", "sig_abc_123"),
		}),
		u.NewObj("role", "user", "parts", []any{
			u.NewObj("functionResponse", u.NewObj("id", "c1", "name", "run_shell_command", "response", u.NewObj("content", "ok"))),
		}),
	})
	irReq := DecodeGemini(gemReq, GeminiOpts{})
	chatBody := EncodeChat(irReq, nil, EncodeOptions{})
	msgs, _ := chatBody.Get("messages").([]any)
	if len(msgs) < 2 {
		t.Fatalf("expected >=2 chat messages, got %s", u.Stringify(chatBody))
	}
	assistant := u.AsObj(msgs[1])
	tcs, _ := assistant.Get("tool_calls").([]any)
	if len(tcs) != 1 {
		t.Fatalf("expected 1 tool_call, got %s", u.Stringify(assistant))
	}
	gotSig := u.Str(u.AsObj(u.AsObj(u.AsObj(tcs[0]).Get("extra_content")).Get("google")).Get("thought_signature"))
	if gotSig != "sig_abc_123" {
		t.Fatalf("EncodeChat extra_content.google.thought_signature = %q, want sig_abc_123", gotSig)
	}

	// 反向：OpenAI Chat -> IR -> Gemini generateContent
	roundReq := DecodeChat(chatBody)
	gemOut := EncodeGemini(roundReq)
	contents, _ := gemOut.Get("contents").([]any)
	if len(contents) < 2 {
		t.Fatalf("expected >=2 gemini contents, got %s", u.Stringify(gemOut))
	}
	modelParts, _ := u.AsObj(contents[1]).Get("parts").([]any)
	if len(modelParts) != 1 || u.Str(u.AsObj(modelParts[0]).Get("thoughtSignature")) != "sig_abc_123" {
		t.Fatalf("EncodeGemini did not restore thoughtSignature: %s", u.Stringify(gemOut))
	}
}
