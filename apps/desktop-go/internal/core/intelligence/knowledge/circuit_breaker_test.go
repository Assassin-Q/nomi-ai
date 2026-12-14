package knowledge

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/foundation/deps"
)

type stubBroker struct{}

func (stubBroker) Guard(_ context.Context, path, _ string) deps.GuardResult {
	return deps.GuardResult{OK: true, Real: path}
}
func (stubBroker) Grant(string)                                       {}
func (stubBroker) LocalOnly() bool                                    { return false }
func (stubBroker) CheckSend(context.Context, *deps.SendTarget) string { return "ok" }
func (stubBroker) OnChange(func()) func()                             { return func() {} }

type stubDesktop struct{}

func (stubDesktop) Append(deps.AuditEntry)            {}
func (stubDesktop) Notify(deps.Notice)                {}
func (stubDesktop) SetNotifyPolicy(deps.NotifyPolicy) {}
func (stubDesktop) FlushDeferred()                    {}
func (stubDesktop) DeferredCount() int                { return 0 }
func (stubDesktop) RemindersToday() []deps.Reminder   { return nil }
func (stubDesktop) Broker() deps.Broker               { return stubBroker{} }

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func jsonHTTPResp(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(body)),
	}
}

func newTestKBService(t *testing.T, rt roundTripFunc) (*Service, string) {
	t.Helper()
	root := t.TempDir()
	svc := New(Deps{
		Root:       root,
		Desktop:    stubDesktop{},
		HTTPClient: &http.Client{Transport: rt},
		T: func(key string, args ...any) string {
			if len(args) == 0 {
				return key
			}
			parts := make([]string, len(args))
			for i, a := range args {
				parts[i] = fmt.Sprint(a)
			}
			return key + ": " + strings.Join(parts, " | ")
		},
		ListProviders: func() []Provider {
			return []Provider{{ID: "amux", Name: "Amux AI", BaseURL: "https://api.example.com/v1"}}
		},
		Credentials: func(id string) *Credentials {
			if id != "amux" {
				return nil
			}
			return &Credentials{
				Provider: Provider{ID: "amux", Name: "Amux AI", BaseURL: "https://api.example.com/v1"},
				APIKey:   "sk-test",
			}
		},
		Parse: func(_ context.Context, path string) ParseResult {
			b, err := os.ReadFile(path)
			if err != nil {
				return ParseResult{OK: false, Message: err.Error()}
			}
			return ParseResult{OK: true, Text: string(b)}
		},
	})
	t.Cleanup(svc.Dispose)
	if !svc.ConsentCloud("amux") {
		t.Fatalf("ConsentCloud failed")
	}
	return svc, root
}

func addTestSourceDir(t *testing.T, svc *Service, docsDir string) {
	t.Helper()
	svc.mu.Lock()
	svc.settings.Sources = append(svc.settings.Sources, KbSource{
		ID:      "src1",
		Kind:    "folder",
		Path:    docsDir,
		AddedAt: 1,
		Enabled: true,
	})
	svc.saveLocked()
	svc.mu.Unlock()
}

func TestEmbedCircuitBreakerStopsAfterThreeFailuresAcrossFilesAndBackgroundRuns(t *testing.T) {
	var embedCalls atomic.Int32
	svc, root := newTestKBService(t, func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/embeddings") {
			embedCalls.Add(1)
			return jsonHTTPResp(400, `{"error":{"message":"model gpt-6-luna does not support embeddings"}}`), nil
		}
		return jsonHTTPResp(404, `not found`), nil
	})

	docsDir := filepath.Join(root, "docs")
	if err := os.MkdirAll(docsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		p := filepath.Join(docsDir, fmt.Sprintf("doc_%02d.md", i))
		if err := os.WriteFile(p, []byte(fmt.Sprintf("alpha beta document content number %d", i)), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	addTestSourceDir(t, svc, docsDir)

	// 直接修改内存 settings 避免 SetSettings 异步 spawnBg 干扰精确次数统计
	svc.mu.Lock()
	svc.settings.Embed = KbModelRef{Enabled: true, ProviderID: "amux", Model: "gpt-6-luna"}
	svc.saveLocked()
	svc.mu.Unlock()

	prog := svc.Reindex(context.Background(), nil, false)
	if got := embedCalls.Load(); got != MaxEndpointFailures {
		t.Fatalf("expected exactly %d embedding calls before circuit trip, got %d", MaxEndpointFailures, got)
	}
	if prog.Phase != "error" || !strings.Contains(prog.Error, "model gpt-6-luna does not support embeddings") {
		t.Fatalf("unexpected progress after trip: %+v", prog)
	}
	if st := svc.EmbedStatus(); st.Active || st.Reason == "" {
		t.Fatalf("expected EmbedStatus tripped with reason, got %+v", st)
	}

	// 后台定时 Reindex、Search 和记忆 EmbedTexts 均不得再向出错端点发起 HTTP 请求
	bgProg := svc.Reindex(context.Background(), nil, false)
	if bgProg.Phase != "error" || bgProg.Error == "" {
		t.Fatalf("expected background reindex to preserve tripped error, got %+v", bgProg)
	}
	_ = svc.Search(context.Background(), "alpha", 5)
	if vecs := svc.EmbedTexts(context.Background(), []string{"hello"}); vecs != nil {
		t.Fatalf("expected nil from EmbedTexts while tripped, got %v", vecs)
	}
	if got := embedCalls.Load(); got != MaxEndpointFailures {
		t.Fatalf("expected 0 new embedding calls while tripped, total=%d", got)
	}
}

func TestEmbedCircuitBreakerStopsMidLargeDocumentBatches(t *testing.T) {
	var embedCalls atomic.Int32
	svc, root := newTestKBService(t, func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/embeddings") {
			embedCalls.Add(1)
			return jsonHTTPResp(502, `bad gateway`), nil
		}
		return jsonHTTPResp(404, `not found`), nil
	})

	docsDir := filepath.Join(root, "big")
	if err := os.MkdirAll(docsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	// 生成 5 个超过 100 chunk（> 3 个 EmbedBatch）的大文档，验证单文档首批失败即终止后续批次且第 3 个文件触发熔断
	bigText := strings.Repeat("这是一个足够长的段落用于触发多次向量切分批处理。", 3500)
	if len(ChunkText(bigText, 800, 120, 0)) <= EmbedBatch*3 {
		t.Fatalf("test fixture did not produce > %d chunks", EmbedBatch*3)
	}
	for i := 0; i < 5; i++ {
		if err := os.WriteFile(filepath.Join(docsDir, fmt.Sprintf("large_%d.txt", i)), []byte(bigText), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	addTestSourceDir(t, svc, docsDir)

	svc.mu.Lock()
	svc.settings.Embed = KbModelRef{Enabled: true, ProviderID: "amux", Model: "gpt-6-luna"}
	svc.saveLocked()
	svc.mu.Unlock()

	prog := svc.Reindex(context.Background(), nil, false)
	if got := embedCalls.Load(); got != MaxEndpointFailures {
		t.Fatalf("expected %d calls across large documents, got %d", MaxEndpointFailures, got)
	}
	if prog.Phase != "error" {
		t.Fatalf("expected phase=error, got %+v", prog)
	}
}

func TestRerankCircuitBreakerStopsAfterThreeFailuresAndFallsBackToBM25(t *testing.T) {
	var rerankCalls atomic.Int32
	svc, root := newTestKBService(t, func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/rerank") {
			rerankCalls.Add(1)
			return jsonHTTPResp(404, `{"error":"rerank route not found"}`), nil
		}
		return jsonHTTPResp(200, `{}`), nil
	})

	docsDir := filepath.Join(root, "docs")
	if err := os.MkdirAll(docsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		p := filepath.Join(docsDir, fmt.Sprintf("note_%d.md", i))
		if err := os.WriteFile(p, []byte(fmt.Sprintf("alpha keyword note item %d", i)), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	addTestSourceDir(t, svc, docsDir)
	svc.Reindex(context.Background(), nil, false)

	svc.SetSettings(map[string]any{
		"rerank": map[string]any{"enabled": true, "providerId": "amux", "model": "jina-reranker-v3.5"},
	})

	for i := 0; i < 10; i++ {
		res := svc.Search(context.Background(), "alpha", 5)
		if len(res.Hits) == 0 {
			t.Fatalf("search %d expected BM25 hits fallback, got 0", i)
		}
	}
	if got := rerankCalls.Load(); got != MaxEndpointFailures {
		t.Fatalf("expected exactly %d rerank calls, got %d", MaxEndpointFailures, got)
	}
	st := svc.State()
	if st.RerankStatus.Active || !strings.Contains(st.RerankStatus.Reason, "rerank route not found") {
		t.Fatalf("expected tripped RerankStatus in State, got %+v", st.RerankStatus)
	}
}

func TestCircuitBreakerCancellationExemptAndResetsOnTestOrConfigChange(t *testing.T) {
	var healthy atomic.Bool
	var embedCalls atomic.Int32
	svc, root := newTestKBService(t, func(r *http.Request) (*http.Response, error) {
		if r.Context().Err() != nil {
			return nil, r.Context().Err()
		}
		embedCalls.Add(1)
		if !healthy.Load() {
			return jsonHTTPResp(500, `upstream error`), nil
		}
		var req struct {
			Input []string `json:"input"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		type item struct {
			Embedding []float32 `json:"embedding"`
			Index     int       `json:"index"`
		}
		data := make([]item, len(req.Input))
		for i := range req.Input {
			data[i] = item{Embedding: []float32{1, 0, 0}, Index: i}
		}
		b, _ := json.Marshal(map[string]any{"data": data})
		return jsonHTTPResp(200, string(b)), nil
	})

	docsDir := filepath.Join(root, "docs")
	if err := os.MkdirAll(docsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(docsDir, "a.md"), []byte("hello world"), 0o600); err != nil {
		t.Fatal(err)
	}
	addTestSourceDir(t, svc, docsDir)
	svc.mu.Lock()
	svc.settings.Embed = KbModelRef{Enabled: true, ProviderID: "amux", Model: "m1"}
	svc.saveLocked()
	svc.mu.Unlock()

	// 1. 主动取消的请求不计入 3 次熔断配额
	for i := 0; i < 5; i++ {
		cctx, cancel := context.WithCancel(context.Background())
		cancel()
		_ = svc.Search(cctx, "hello", 5)
	}
	if st := svc.EmbedStatus(); !st.Active {
		t.Fatalf("cancelled requests must not trip circuit breaker, got %+v", st)
	}

	// 2. 触发 3 次真实失败后熔断
	for i := 0; i < MaxEndpointFailures+2; i++ {
		_ = svc.Search(context.Background(), "hello", 5)
	}
	if got := embedCalls.Load(); got != MaxEndpointFailures {
		t.Fatalf("expected %d failed requests before trip, got %d", MaxEndpointFailures, got)
	}
	if st := svc.EmbedStatus(); st.Active {
		t.Fatalf("expected breaker tripped")
	}

	// 3. 切换模型名立即重置熔断器
	svc.mu.Lock()
	svc.settings.Embed.Model = "m2"
	svc.saveLocked()
	svc.mu.Unlock()
	svc.resetBreaker("embed")
	if st := svc.EmbedStatus(); !st.Active {
		t.Fatalf("expected breaker reset on model change, got %+v", st)
	}

	// 再次失败 3 次熔断，再由 TestEndpoint 成功探测恢复
	for i := 0; i < MaxEndpointFailures; i++ {
		_ = svc.Search(context.Background(), "hello", 5)
	}
	if st := svc.EmbedStatus(); st.Active {
		t.Fatalf("expected breaker tripped on m2")
	}

	healthy.Store(true)
	res := svc.TestEndpoint(context.Background(), "embed")
	if !res.OK {
		t.Fatalf("expected TestEndpoint recovery, got %+v", res)
	}
	if st := svc.EmbedStatus(); !st.Active {
		t.Fatalf("expected EmbedStatus active after TestEndpoint success, got %+v", st)
	}

	// 等待 TestEndpoint 触发的后台补建索引完成并验证文档获得向量
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if !svc.Progress().Running && svc.Index.Stats().Vectors > 0 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if svc.Index.Stats().Vectors == 0 {
		t.Fatalf("expected TestEndpoint recovery to trigger reindex and populate vectors")
	}
}

func TestEmbedCircuitBreakerPreservesExistingVectorsOnUnchangedDocs(t *testing.T) {
	var healthy atomic.Bool
	healthy.Store(true)
	var embedCalls atomic.Int32
	svc, root := newTestKBService(t, func(r *http.Request) (*http.Response, error) {
		if !strings.HasSuffix(r.URL.Path, "/embeddings") {
			return jsonHTTPResp(404, `not found`), nil
		}
		embedCalls.Add(1)
		if !healthy.Load() {
			return jsonHTTPResp(500, `upstream error`), nil
		}
		var req struct {
			Input []string `json:"input"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		type item struct {
			Embedding []float32 `json:"embedding"`
			Index     int       `json:"index"`
		}
		data := make([]item, len(req.Input))
		for i := range req.Input {
			data[i] = item{Embedding: []float32{1, 0, 0}, Index: i}
		}
		b, _ := json.Marshal(map[string]any{"data": data})
		return jsonHTTPResp(200, string(b)), nil
	})

	docsDir := filepath.Join(root, "docs")
	if err := os.MkdirAll(docsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	docPath := filepath.Join(docsDir, "existing.md")
	if err := os.WriteFile(docPath, []byte("persistent vector content"), 0o600); err != nil {
		t.Fatal(err)
	}
	addTestSourceDir(t, svc, docsDir)

	svc.mu.Lock()
	svc.settings.Embed = KbModelRef{Enabled: true, ProviderID: "amux", Model: "m1"}
	svc.saveLocked()
	svc.mu.Unlock()

	initProg := svc.Reindex(context.Background(), nil, false)
	if initProg.Phase != "done" || initProg.Added != 1 {
		t.Fatalf("expected initial reindex done/added=1, got %+v", initProg)
	}
	beforeVectors := svc.Index.Stats().Vectors
	if beforeVectors == 0 {
		t.Fatalf("expected vectors > 0 after initial index")
	}
	metaBefore, ok := svc.Index.GetMeta(DocIDOf(docPath))
	if !ok || metaBefore.EmbedModel != "amux:m1" {
		t.Fatalf("unexpected meta before trip: ok=%v meta=%+v", ok, metaBefore)
	}

	// 端点随后故障并触发熔断
	healthy.Store(false)
	for i := 0; i < MaxEndpointFailures; i++ {
		_ = svc.Search(context.Background(), "persistent", 5)
	}
	if st := svc.EmbedStatus(); st.Active {
		t.Fatalf("expected embed breaker tripped")
	}
	callsBeforeReindex := embedCalls.Load()

	// 熔断期间增量和强制 Reindex 均不得破坏未改动文档的已有向量
	for _, force := range []bool{false, true} {
		prog := svc.Reindex(context.Background(), nil, force)
		if prog.Phase != "error" || prog.Updated != 0 {
			t.Fatalf("force=%v: expected phase=error updated=0, got %+v", force, prog)
		}
		if gotVecs := svc.Index.Stats().Vectors; gotVecs != beforeVectors {
			t.Fatalf("force=%v: vectors wiped %d -> %d", force, beforeVectors, gotVecs)
		}
		metaAfter, ok := svc.Index.GetMeta(DocIDOf(docPath))
		if !ok || metaAfter.EmbedModel != "amux:m1" {
			t.Fatalf("force=%v: expected EmbedModel preserved, got ok=%v meta=%+v", force, ok, metaAfter)
		}
		if embedCalls.Load() != callsBeforeReindex {
			t.Fatalf("force=%v: expected 0 new embed calls while tripped", force)
		}
	}
}
