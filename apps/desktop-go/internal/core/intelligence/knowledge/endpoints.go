package knowledge

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"time"
)

// MaxEndpointFailures 连续请求模型端点失败达到该次数后自动熔断，避免批量索引或定时任务打爆用户服务器。
const MaxEndpointFailures = 3

type errEndpointTripped struct {
	msg string
}

func (e *errEndpointTripped) Error() string { return e.msg }

type endpointBreaker struct {
	sig         string
	consecutive int
	tripped     bool
	lastErr     string
}

type endpointX struct {
	Endpoint
	local bool
	name  string
}

type EmbedStatus struct {
	Active bool   `json:"active"`
	Reason string `json:"reason,omitempty"`
}

type OkMsg struct {
	OK      bool   `json:"ok"`
	Message string `json:"message"`
}

func endpointSig(providerID string, ep Endpoint) string {
	sum := sha1.Sum([]byte(ep.APIKey))
	return providerID + "|" + trimBase(ep.BaseURL) + "|" + ep.Model + "|" + hex.EncodeToString(sum[:4])
}

func (s *Service) endpoint(ref KbModelRef) *endpointX {
	if !ref.Enabled || ref.ProviderID == "" || ref.Model == "" {
		return nil
	}
	c := s.d.Credentials(ref.ProviderID)
	if c == nil {
		return nil
	}
	return &endpointX{Endpoint{c.BaseURL, c.APIKey, ref.Model}, IsLocalBaseURL(c.BaseURL), c.Name}
}

func (s *Service) allowRemote(ep *endpointX, providerID string) string {
	if ep.local {
		return ""
	}
	if s.broker().LocalOnly() {
		return s.d.T("electron.common.only-local-models-wont-send-to", ep.name)
	}
	s.mu.Lock()
	consent := append([]string{}, s.settings.CloudConsent...)
	s.mu.Unlock()
	for _, c := range consent {
		if c == providerID {
			return ""
		}
	}
	return s.d.T("electron.common.you-haven-t-agreed-to-send-file-chunks", ep.name)
}

func (s *Service) embedEndpoint() *endpointX {
	st := s.GetSettings()
	ep := s.endpoint(st.Embed)
	if ep == nil || s.allowRemote(ep, st.Embed.ProviderID) != "" {
		return nil
	}
	return ep
}

func (s *Service) rerankEndpoint() *endpointX {
	st := s.GetSettings()
	ep := s.endpoint(st.Rerank)
	if ep == nil || s.allowRemote(ep, st.Rerank.ProviderID) != "" {
		return nil
	}
	return ep
}

func (s *Service) breakerByKindLocked(kind string) *endpointBreaker {
	if kind == "embed" {
		return &s.embedBreaker
	}
	return &s.rerankBreaker
}

func (s *Service) resetBreaker(kind string) {
	s.breakerMu.Lock()
	*s.breakerByKindLocked(kind) = endpointBreaker{}
	s.breakerMu.Unlock()
}

func (s *Service) formatTrippedMsg(kind, lastErr string) string {
	if kind == "embed" {
		return s.d.T("electron.common.embeddings-circuit-tripped", MaxEndpointFailures, lastErr)
	}
	return s.d.T("electron.common.rerank-circuit-tripped", MaxEndpointFailures, lastErr)
}

func (s *Service) breakerTrippedReason(kind, providerID string, ep *endpointX) (bool, string) {
	if ep == nil {
		return false, ""
	}
	sig := endpointSig(providerID, ep.Endpoint)
	s.breakerMu.Lock()
	b := s.breakerByKindLocked(kind)
	if b.sig != sig {
		*b = endpointBreaker{sig: sig}
		s.breakerMu.Unlock()
		return false, ""
	}
	tripped, lastErr := b.tripped, b.lastErr
	s.breakerMu.Unlock()
	if !tripped {
		return false, ""
	}
	return true, s.formatTrippedMsg(kind, lastErr)
}

func (s *Service) recordEndpointSuccess(kind, providerID string, ep *endpointX) {
	sig := endpointSig(providerID, ep.Endpoint)
	s.breakerMu.Lock()
	b := s.breakerByKindLocked(kind)
	if b.sig == sig {
		b.consecutive = 0
		b.tripped = false
		b.lastErr = ""
	}
	s.breakerMu.Unlock()
}

func (s *Service) recordEndpointFailure(kind, providerID string, ep *endpointX, err error) (bool, string) {
	sig := endpointSig(providerID, ep.Endpoint)
	s.breakerMu.Lock()
	b := s.breakerByKindLocked(kind)
	if b.sig != sig {
		*b = endpointBreaker{sig: sig}
	}
	b.consecutive++
	b.lastErr = err.Error()
	justTripped := false
	if b.consecutive >= MaxEndpointFailures && !b.tripped {
		justTripped = true
		b.tripped = true
	}
	tripped := b.tripped
	lastErr := b.lastErr
	s.breakerMu.Unlock()
	if tripped {
		msg := s.formatTrippedMsg(kind, lastErr)
		if justTripped {
			s.d.Logger.Warn("知识库：模型请求连续失败，已熔断停止", "kind", kind, "provider", providerID, "model", ep.Model, "error", lastErr)
			s.broadcast("kb.changed", nil)
		}
		return true, msg
	}
	return false, ""
}

func (s *Service) callEmbed(parentCtx context.Context, ep *endpointX, providerID string, inputs []string) ([][]float32, error) {
	if tripped, reason := s.breakerTrippedReason("embed", providerID, ep); tripped {
		return nil, &errEndpointTripped{msg: reason}
	}
	cctx, cancel := context.WithTimeout(parentCtx, 30*time.Second)
	defer cancel()
	vecs, err := Embed(cctx, s.d.HTTPClient, s.d.T, ep.Endpoint, inputs)
	if err == nil {
		s.recordEndpointSuccess("embed", providerID, ep)
		return vecs, nil
	}
	if parentCtx.Err() != nil {
		return nil, parentCtx.Err()
	}
	if tripped, reason := s.recordEndpointFailure("embed", providerID, ep, err); tripped {
		return nil, &errEndpointTripped{msg: reason}
	}
	return nil, err
}

func (s *Service) callRerank(parentCtx context.Context, ep *endpointX, providerID string, query string, docs []string) ([]float64, error) {
	if tripped, reason := s.breakerTrippedReason("rerank", providerID, ep); tripped {
		return nil, &errEndpointTripped{msg: reason}
	}
	cctx, cancel := context.WithTimeout(parentCtx, 20*time.Second)
	defer cancel()
	sc, err := Rerank(cctx, s.d.HTTPClient, s.d.T, ep.Endpoint, query, docs)
	if err == nil {
		s.recordEndpointSuccess("rerank", providerID, ep)
		return sc, nil
	}
	if parentCtx.Err() != nil {
		return nil, parentCtx.Err()
	}
	if tripped, reason := s.recordEndpointFailure("rerank", providerID, ep, err); tripped {
		return nil, &errEndpointTripped{msg: reason}
	}
	return nil, err
}

// EmbedTexts：供长期记忆复用同一向量服务；未启用 / 未同意云端 / 已熔断时返回 nil
func (s *Service) EmbedTexts(ctx context.Context, texts []string) [][]float32 {
	st := s.GetSettings()
	ep := s.embedEndpoint()
	if ep == nil || len(texts) == 0 {
		return nil
	}
	v, err := s.callEmbed(ctx, ep, st.Embed.ProviderID, texts)
	if err != nil {
		var te *errEndpointTripped
		if !errors.As(err, &te) {
			s.d.Logger.Warn("embedTexts failed", err.Error())
		}
		return nil
	}
	return v
}

func (s *Service) modelStatus(kind string, ref KbModelRef) EmbedStatus {
	if !ref.Enabled {
		return EmbedStatus{}
	}
	ep := s.endpoint(ref)
	if ep == nil {
		return EmbedStatus{false, s.d.T("electron.common.please-choose-a-service-and-model")}
	}
	if r := s.allowRemote(ep, ref.ProviderID); r != "" {
		return EmbedStatus{false, r}
	}
	if tripped, reason := s.breakerTrippedReason(kind, ref.ProviderID, ep); tripped {
		return EmbedStatus{false, reason}
	}
	return EmbedStatus{Active: true}
}

func (s *Service) EmbedStatus() EmbedStatus {
	return s.modelStatus("embed", s.GetSettings().Embed)
}

func (s *Service) RerankStatus() EmbedStatus {
	return s.modelStatus("rerank", s.GetSettings().Rerank)
}

func (s *Service) TestEndpoint(ctx context.Context, kind string) OkMsg {
	st := s.GetSettings()
	ref := st.Rerank
	if kind == "embed" {
		ref = st.Embed
	} else {
		kind = "rerank"
	}
	ref.Enabled = true
	ep := s.endpoint(ref)
	T := s.d.T
	if ep == nil {
		return OkMsg{false, T("electron.common.please-choose-a-service-and-model-first")}
	}
	if why := s.allowRemote(ep, ref.ProviderID); why != "" {
		return OkMsg{false, why}
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	var (
		okMsg string
		err   error
	)
	if kind == "embed" {
		var v [][]float32
		v, err = Embed(cctx, s.d.HTTPClient, T, ep.Endpoint, []string{T("electron.common.connection-test")})
		if err == nil {
			okMsg = T("electron.common.connected-embedding-dimension", len(v[0]))
		}
	} else {
		var sc []float64
		sc, err = Rerank(cctx, s.d.HTTPClient, T, ep.Endpoint, T("electron.common.test"), []string{T("electron.common.apple"), T("electron.common.banana")})
		if err == nil {
			okMsg = T("electron.common.connected-scores", len(sc))
		}
	}

	if err == nil {
		wasTripped, _ := s.breakerTrippedReason(kind, ref.ProviderID, ep)
		s.resetBreaker(kind)
		if wasTripped {
			s.broadcast("kb.changed", nil)
			if kind == "embed" && st.Embed.Enabled {
				s.spawnBg(func() { s.Reindex(context.Background(), nil, false) })
			}
		}
		return OkMsg{true, okMsg}
	}

	if ctx.Err() == nil {
		sig := endpointSig(ref.ProviderID, ep.Endpoint)
		s.breakerMu.Lock()
		b := s.breakerByKindLocked(kind)
		if b.sig != sig {
			*b = endpointBreaker{sig: sig}
		}
		b.consecutive++
		b.lastErr = err.Error()
		if b.consecutive >= MaxEndpointFailures {
			b.tripped = true
		}
		s.breakerMu.Unlock()
		s.broadcast("kb.changed", nil)
	}
	return OkMsg{false, err.Error()}
}
