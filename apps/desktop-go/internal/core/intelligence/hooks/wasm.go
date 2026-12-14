package hooks

import (
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

// WASM ABI (sandboxed, no host filesystem/network imports):
//
//   - Module must export memory and function `hook(in_ptr i32, in_len i32) -> i64`
//   - Optional export `alloc(size i32) -> i32` used by the host to place the input JSON
//     into guest memory. When alloc is missing, the host writes at offset 64.
//   - The i64 result packs (out_ptr << 32) | out_len (little-endian pointer/length).
//   - Input JSON: {"event":"<name>","payload":{...string map...}}
//   - Output: plain text (treated as payload text replacement) or JSON object
//     {"text":"...","blocked":true,"reason":"..."}.
const (
	wasmHookExport       = "hook"
	wasmAllocExport      = "alloc"
	wasmDefaultBase      = 64
	wasmMaxIOBytes       = 64 * 1024
	wasmMaxFileBytes     = 32 << 20
	wasmCompiledCacheCap = 32
	wasmStatCacheCap     = 128
	wasmMemoryLimitPage  = 256 // 256 * 64KiB = 16 MiB
)

type wasmCacheKey struct {
	path    string
	mtimeNs int64
	size    int64
	sha256  string
}

type wasmStatKey struct {
	path    string
	mtimeNs int64
	size    int64
}

type wasmCacheEntry struct {
	key     wasmCacheKey
	mod     wazero.CompiledModule
	refs    int
	retired bool
	elem    *list.Element
}

type wasmEngine struct {
	mu      sync.Mutex
	rt      wazero.Runtime
	cache   map[wasmCacheKey]*wasmCacheEntry
	lru     *list.List
	statLRU *list.List
	statMap map[string]*list.Element
	seq     atomic.Uint64
	closed  bool
}

type wasmStatEntry struct {
	key wasmStatKey
	sha string
}

func newWasmEngine() *wasmEngine {
	return &wasmEngine{
		cache:   make(map[wasmCacheKey]*wasmCacheEntry),
		lru:     list.New(),
		statLRU: list.New(),
		statMap: make(map[string]*list.Element),
	}
}

func (e *wasmEngine) runtimeLocked() wazero.Runtime {
	if e.rt == nil {
		// Interpreter keeps the sandbox portable; CloseOnContextDone enforces timeouts,
		// and MemoryLimitPages caps guest linear memory at 16 MiB.
		cfg := wazero.NewRuntimeConfigInterpreter().
			WithCloseOnContextDone(true).
			WithMemoryLimitPages(wasmMemoryLimitPage)
		e.rt = wazero.NewRuntimeWithConfig(context.Background(), cfg)
	}
	return e.rt
}

func (e *wasmEngine) releaseEntry(ent *wasmCacheEntry) {
	if ent == nil {
		return
	}
	e.mu.Lock()
	ent.refs--
	shouldClose := ent.retired && ent.refs <= 0 && !e.closed
	e.mu.Unlock()
	if shouldClose {
		_ = ent.mod.Close(context.Background())
	}
}

func (e *wasmEngine) lookupStatLocked(path string, mtimeNs, size int64) (string, bool) {
	if el, ok := e.statMap[path]; ok {
		ent := el.Value.(*wasmStatEntry)
		if ent.key.mtimeNs == mtimeNs && ent.key.size == size {
			e.statLRU.MoveToFront(el)
			return ent.sha, true
		}
	}
	return "", false
}

func (e *wasmEngine) putStatLocked(path string, mtimeNs, size int64, sha string) {
	ent := &wasmStatEntry{key: wasmStatKey{path: path, mtimeNs: mtimeNs, size: size}, sha: sha}
	if el, ok := e.statMap[path]; ok {
		el.Value = ent
		e.statLRU.MoveToFront(el)
		return
	}
	el := e.statLRU.PushFront(ent)
	e.statMap[path] = el
	for len(e.statMap) > wasmStatCacheCap {
		back := e.statLRU.Back()
		if back == nil {
			break
		}
		old := e.statLRU.Remove(back).(*wasmStatEntry)
		delete(e.statMap, old.key.path)
	}
}

func (e *wasmEngine) acquireCached(ctx context.Context, path string, mtimeNs, size int64) (wazero.Runtime, wazero.CompiledModule, func(), error) {
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return nil, nil, nil, errors.New("wasm engine closed")
	}
	if sha, ok := e.lookupStatLocked(path, mtimeNs, size); ok {
		key := wasmCacheKey{path: path, mtimeNs: mtimeNs, size: size, sha256: sha}
		if ent, ok := e.cache[key]; ok {
			ent.refs++
			e.lru.MoveToFront(ent.elem)
			rt := e.runtimeLocked()
			e.mu.Unlock()
			return rt, ent.mod, func() { e.releaseEntry(ent) }, nil
		}
	}
	e.mu.Unlock()

	raw, err := readWasmBounded(path)
	if err != nil {
		return nil, nil, nil, err
	}
	sum := sha256.Sum256(raw)
	sha := hex.EncodeToString(sum[:])
	key := wasmCacheKey{
		path:    path,
		mtimeNs: mtimeNs,
		size:    size,
		sha256:  sha,
	}

	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return nil, nil, nil, errors.New("wasm engine closed")
	}
	rt := e.runtimeLocked()
	if ent, ok := e.cache[key]; ok {
		ent.refs++
		e.lru.MoveToFront(ent.elem)
		e.putStatLocked(path, mtimeNs, size, sha)
		e.mu.Unlock()
		return rt, ent.mod, func() { e.releaseEntry(ent) }, nil
	}
	e.mu.Unlock()

	compiled, err := rt.CompileModule(ctx, raw)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("compile wasm: %w", err)
	}

	var toClose []wazero.CompiledModule
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		_ = compiled.Close(context.Background())
		return nil, nil, nil, errors.New("wasm engine closed")
	}
	if ent, ok := e.cache[key]; ok {
		ent.refs++
		e.lru.MoveToFront(ent.elem)
		e.putStatLocked(path, mtimeNs, size, sha)
		e.mu.Unlock()
		_ = compiled.Close(context.Background())
		return rt, ent.mod, func() { e.releaseEntry(ent) }, nil
	}
	// Evict stale entries for the same file path if the binary changed on disk.
	for oldKey, oldEnt := range e.cache {
		if oldKey.path == path && oldKey != key {
			e.lru.Remove(oldEnt.elem)
			delete(e.cache, oldKey)
			oldEnt.retired = true
			if oldEnt.refs <= 0 {
				toClose = append(toClose, oldEnt.mod)
			}
		}
	}
	ent := &wasmCacheEntry{key: key, mod: compiled, refs: 1}
	ent.elem = e.lru.PushFront(ent)
	e.cache[key] = ent
	e.putStatLocked(path, mtimeNs, size, sha)
	for len(e.cache) > wasmCompiledCacheCap {
		back := e.lru.Back()
		if back == nil {
			break
		}
		ev := e.lru.Remove(back).(*wasmCacheEntry)
		delete(e.cache, ev.key)
		ev.retired = true
		if ev.refs <= 0 {
			toClose = append(toClose, ev.mod)
		}
	}
	e.mu.Unlock()

	for _, mod := range toClose {
		_ = mod.Close(context.Background())
	}
	return rt, compiled, func() { e.releaseEntry(ent) }, nil
}

func (e *wasmEngine) Close() {
	if e == nil {
		return
	}
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return
	}
	e.closed = true
	cache := e.cache
	e.cache = nil
	e.lru = nil
	e.statMap = nil
	e.statLRU = nil
	rt := e.rt
	e.rt = nil
	for _, ent := range cache {
		ent.retired = true
	}
	e.mu.Unlock()

	ctx := context.Background()
	for _, ent := range cache {
		_ = ent.mod.Close(ctx)
	}
	if rt != nil {
		_ = rt.Close(ctx)
	}
}

type wasmHookResult struct {
	Text    string `json:"text"`
	Blocked bool   `json:"blocked"`
	Reason  string `json:"reason"`
}

func readWasmBounded(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, wasmMaxFileBytes+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > wasmMaxFileBytes {
		return nil, errors.New("wasm module exceeds size limit")
	}
	if len(raw) < 4 || string(raw[:4]) != "\x00asm" {
		return nil, errors.New("invalid wasm module magic header")
	}
	return raw, nil
}

func runWasmModule(ctx context.Context, eng *wasmEngine, rule HookRule, payload map[string]string) (string, error) {
	path := strings.TrimSpace(rule.WasmEntry)
	if path == "" {
		return "", errors.New("missing wasmEntry")
	}
	st, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if st.Size() > wasmMaxFileBytes {
		return "", errors.New("wasm module exceeds size limit")
	}

	var rt wazero.Runtime
	var compiled wazero.CompiledModule
	var release func()
	var seq uint64
	if eng != nil {
		rt, compiled, release, err = eng.acquireCached(ctx, path, st.ModTime().UnixNano(), st.Size())
		if err != nil {
			return "", err
		}
		defer release()
		seq = eng.seq.Add(1)
	} else {
		raw, err := readWasmBounded(path)
		if err != nil {
			return "", err
		}
		cfg := wazero.NewRuntimeConfigInterpreter().
			WithCloseOnContextDone(true).
			WithMemoryLimitPages(wasmMemoryLimitPage)
		rt = wazero.NewRuntimeWithConfig(context.Background(), cfg)
		defer func() { _ = rt.Close(context.Background()) }()
		compiled, err = rt.CompileModule(ctx, raw)
		if err != nil {
			return "", fmt.Errorf("compile wasm: %w", err)
		}
		defer func() { _ = compiled.Close(context.Background()) }()
		seq = 1
	}

	modCfg := wazero.NewModuleConfig().WithName(fmt.Sprintf("hook-%s-%d", rule.ID, seq))
	mod, err := rt.InstantiateModule(ctx, compiled, modCfg)
	if err != nil {
		return "", fmt.Errorf("instantiate wasm: %w", err)
	}
	defer func() { _ = mod.Close(context.Background()) }()

	mem := mod.ExportedMemory("memory")
	if mem == nil {
		return "", errors.New("wasm module missing exported memory")
	}
	hookFn := mod.ExportedFunction(wasmHookExport)
	if hookFn == nil {
		return "", errors.New("wasm module missing exported function hook")
	}

	body, _ := json.Marshal(map[string]any{
		"event":   rule.Event,
		"payload": payload,
	})
	if len(body) > wasmMaxIOBytes {
		return "", errors.New("wasm input exceeds size limit")
	}

	inPtr, err := wasmAlloc(ctx, mod, mem, uint32(len(body)))
	if err != nil {
		return "", err
	}
	if !mem.Write(inPtr, body) {
		return "", errors.New("failed to write wasm input")
	}

	results, err := hookFn.Call(ctx, uint64(inPtr), uint64(len(body)))
	if err != nil {
		return "", fmt.Errorf("wasm hook: %w", err)
	}
	if len(results) == 0 {
		return "", errors.New("wasm hook returned no result")
	}
	packed := results[0]
	outPtr := uint32(packed >> 32)
	outLen := uint32(packed)
	if outLen == 0 {
		return "", nil
	}
	if outLen > wasmMaxIOBytes {
		return "", errors.New("wasm output exceeds size limit")
	}
	out, ok := mem.Read(outPtr, outLen)
	if !ok {
		return "", errors.New("failed to read wasm output")
	}
	text := string(out)

	// Apply JSON mutations when the guest returns a structured result.
	var parsed wasmHookResult
	if json.Unmarshal(out, &parsed) == nil && (parsed.Text != "" || parsed.Blocked || parsed.Reason != "") {
		if parsed.Blocked {
			reason := parsed.Reason
			if reason == "" {
				reason = "blocked by wasm hook " + rule.ID
			}
			return reason, errWasmBlocked
		}
		if parsed.Text != "" {
			payload["text"] = parsed.Text
			return parsed.Text, nil
		}
	}
	if text != "" {
		payload["text"] = text
	}
	return text, nil
}

var errWasmBlocked = errors.New("wasm blocked")

func wasmAlloc(ctx context.Context, mod api.Module, mem api.Memory, size uint32) (uint32, error) {
	if alloc := mod.ExportedFunction(wasmAllocExport); alloc != nil {
		res, err := alloc.Call(ctx, uint64(size))
		if err != nil {
			return 0, fmt.Errorf("wasm alloc: %w", err)
		}
		if len(res) == 0 {
			return 0, errors.New("wasm alloc returned no pointer")
		}
		return uint32(res[0]), nil
	}
	base := uint32(wasmDefaultBase)
	need := base + size
	if pages := mem.Size(); need > pages {
		// Grow enough pages (64KiB) for the input.
		delta := (need - pages + 65535) / 65536
		if _, ok := mem.Grow(delta); !ok {
			return 0, errors.New("wasm memory grow failed")
		}
	}
	return base, nil
}
