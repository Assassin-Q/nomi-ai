package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/gateway/upstream"
	u "github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

func TestGatewayTracePolicy(t *testing.T) {
	for _, tc := range []struct {
		name, mode string
		status     int
		stream     bool
		wantFile   bool
	}{
		{"success", "", 200, false, false},
		{"stream success", "", 200, true, false},
		{"full debug", "1", 200, false, true},
		{"tracing disabled", "0", 400, false, false},
		{"rejected", "", 400, false, true},
		{"retry succeeds", "", 500, false, true},
		{"broken stream", "", 200, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("NOMI_DIAG_BODY", tc.mode)
			cfg := sessionHeaderTestConfig()
			dir := t.TempDir()
			if tc.mode != "0" {
				cfg.TraceDir = dir
			}
			var event *u.Obj
			retryBase := 0.0
			calls := 0
			g := CreateGateway(cfg, GatewayHooks{
				TimeoutHooks: upstream.TimeoutHooks{RetryBaseDelayMs: &retryBase},
				OnUsage:      func(e *u.Obj) { event = e },
				FetchImpl: func(req *http.Request) (*http.Response, error) {
					calls++
					status, mime := 200, "application/json"
					body := `{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`
					if tc.status != 200 && calls == 1 {
						status = tc.status
						body = `{"error":{"message":"diagnostic key-oc"}}`
					} else if tc.stream {
						mime = "text/event-stream"
						body = `data: {"choices":[{"index":0,"delta":{"content":"hi"}}]}` + "\n\n"
						if tc.name != "broken stream" {
							body += "data: [DONE]\n\n"
						}
					}
					return &http.Response{StatusCode: status, Request: req,
						Header: http.Header{"Content-Type": []string{mime}}, Body: io.NopCloser(strings.NewReader(body))}, nil
				},
			})
			defer g.Stop()
			body := u.NewObj("model", "oc/m1", "stream", tc.stream, "messages", []any{u.NewObj("role", "user", "content", "hi")})
			req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(u.Stringify(body)))
			req.Host = "127.0.0.1:18722"
			req.Header.Set("Authorization", "Bearer tok-dsh")
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			g.ServeHTTP(rec, req)
			if event == nil || !event.Has("usage") || calls == 0 {
				t.Fatalf("missing usage or upstream call: %d %s", rec.Code, rec.Body.String())
			}
			if tc.status == 500 && (calls != 2 || event.Get("outcome") != "ok") {
				t.Fatalf("expected recovery, got %s", u.Stringify(event))
			}
			if tc.stream && tc.wantFile && (rec.Code != 200 || event.Get("outcome") != "stream-break") {
				t.Fatalf("expected broken HTTP 200 stream, got %s", u.Stringify(event))
			}
			if tc.status == 400 && !event.Has("error") {
				t.Fatalf("missing error summary: %s", u.Stringify(event))
			}
			files, err := os.ReadDir(dir)
			if err != nil || (len(files) == 1) != tc.wantFile || len(files) > 1 || event.Has("traceId") != tc.wantFile {
				t.Fatalf("files=%d err=%v event=%s", len(files), err, u.Stringify(event))
			}
			if !tc.wantFile {
				return
			}
			raw, err := os.ReadFile(filepath.Join(dir, files[0].Name()))
			var doc map[string]any
			if err != nil || json.Unmarshal(raw, &doc) != nil || doc["traceId"] != event.Get("traceId") ||
				doc["outcome"] != event.Get("outcome") || doc["request"] == nil || doc["upstream"] == nil ||
				strings.Contains(string(raw), "key-oc") || strings.Contains(string(raw), "tok-dsh") {
				t.Fatalf("missing or unsafe diagnostics: %s", raw)
			}
			if tc.status >= 400 && !strings.Contains(string(raw), "diagnostic") {
				t.Fatal("lost upstream error details")
			}
			if tc.stream && doc["errorKind"] != "no-terminal" {
				t.Fatalf("lost stream error classification: %v", doc["errorKind"])
			}
		})
	}
}
