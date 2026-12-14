package swarm

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type storeIndex struct {
	ByConversation map[string]string `json:"byConversation"`
}

const maxWarmColdSwarms = 8

func isWarmStatus(st Status) bool {
	return st == StatusProposing || st == StatusActive || st == StatusPaused || st == StatusMerging
}

func (s *Service) evictColdSessionsLocked(keepID string) {
	if s.d.Root == "" {
		return
	}
	var cold []*Session
	for _, sess := range s.sessions {
		if sess != nil && !isWarmStatus(sess.Status) {
			cold = append(cold, sess)
		}
	}
	if len(cold) <= maxWarmColdSwarms {
		return
	}
	sort.Slice(cold, func(i, j int) bool {
		if cold[i].ID == keepID && cold[j].ID != keepID {
			return true
		}
		if cold[j].ID == keepID && cold[i].ID != keepID {
			return false
		}
		if cold[i].UpdatedAt != cold[j].UpdatedAt {
			return cold[i].UpdatedAt > cold[j].UpdatedAt
		}
		return cold[i].ID < cold[j].ID
	})
	for i := maxWarmColdSwarms; i < len(cold); i++ {
		delete(s.sessions, cold[i].ID)
	}
}

func isValidSessionID(id string) bool {
	if id == "" || id == "." || id == ".." {
		return false
	}
	if strings.ContainsAny(id, `/\`) || strings.ContainsRune(id, 0) || strings.Contains(id, "..") {
		return false
	}
	return filepath.Base(id) == id
}

func (s *Service) sessionLocked(id string) *Session {
	if !isValidSessionID(id) {
		return nil
	}
	if sess := s.sessions[id]; sess != nil {
		return sess
	}
	if s.d.Root == "" {
		return nil
	}
	if _, ok := s.summaries[id]; !ok {
		return nil
	}
	p := s.sessionPath(id)
	if p == "" {
		return nil
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return nil
	}
	var sess Session
	if json.Unmarshal(b, &sess) != nil || sess.ID != id {
		return nil
	}
	s.sessions[id] = &sess
	if s.summaries == nil {
		s.summaries = map[string]Summary{}
	}
	s.summaries[id] = summarizeSession(&sess)
	s.evictColdSessionsLocked(id)
	return &sess
}

func (s *Service) sessionsDir() string {
	if s.d.Root == "" {
		return ""
	}
	return filepath.Join(s.d.Root, "sessions")
}

func (s *Service) indexPath() string {
	if s.d.Root == "" {
		return ""
	}
	return filepath.Join(s.d.Root, "index.json")
}

func (s *Service) notificationsPath() string {
	if s.d.Root == "" {
		return ""
	}
	return filepath.Join(s.d.Root, "notifications.json")
}

func (s *Service) joinablesPath() string {
	if s.d.Root == "" {
		return ""
	}
	return filepath.Join(s.d.Root, "joinables.json")
}

func (s *Service) consultsPath() string {
	if s.d.Root == "" {
		return ""
	}
	return filepath.Join(s.d.Root, "consults.json")
}

func (s *Service) sessionPath(id string) string {
	dir := s.sessionsDir()
	if dir == "" || !isValidSessionID(id) {
		return ""
	}
	p := filepath.Join(dir, id+".json")
	if filepath.Dir(filepath.Clean(p)) != filepath.Clean(dir) {
		return ""
	}
	return p
}

func writeAtomic0600(path string, data []byte) error {
	if path == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *Service) loadFromDisk() {
	if s.d.Root == "" {
		return
	}
	dir := s.sessionsDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		if b, ierr := os.ReadFile(s.indexPath()); ierr == nil {
			var idx storeIndex
			if json.Unmarshal(b, &idx) == nil && idx.ByConversation != nil {
				s.byConv = idx.ByConversation
			}
		}
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		p := filepath.Join(dir, e.Name())
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		var sess Session
		if json.Unmarshal(b, &sess) != nil || !isValidSessionID(sess.ID) {
			continue
		}
		// 应用重启后，内核中残留的运行中会话降级为 stopped，防止僵尸态阻塞新任务。
		reconciled := false
		if sess.Status == StatusActive || sess.Status == StatusPaused || sess.Status == StatusMerging || sess.Status == StatusProposing {
			sess.Status = StatusStopped
			now := s.nowMs()
			sess.EndedAt = &now
			sess.UpdatedAt = now
			for i := range sess.Workers {
				w := &sess.Workers[i]
				if w.Status == WorkerWorking || w.Status == WorkerQueued || w.Status == WorkerPaused || w.Status == WorkerWaiting {
					w.Status = WorkerStopped
					w.UpdatedAt = now
				}
			}
			reconciled = true
		}
		if s.d.TabUsageInWindow != nil && sess.CreatedAt > 0 {
			endMs := sess.UpdatedAt
			if sess.EndedAt != nil && *sess.EndedAt > endMs {
				endMs = *sess.EndedAt
			}
			if endMs < sess.CreatedAt {
				endMs = sess.CreatedAt
			}
			usageChanged := false
			for i := range sess.Workers {
				w := &sess.Workers[i]
				if w.TabID == "" {
					continue
				}
				fresh := s.d.TabUsageInWindow(w.TabID, w.Model, sess.CreatedAt-60_000, endMs+60_000)
				if fresh == nil || usageEqual(w.Usage, fresh) {
					continue
				}
				w.Usage = fresh
				usageChanged = true
			}
			if usageChanged {
				recomputeSessionUsageLocked(&sess)
				reconciled = true
			}
		}
		if s.summaries == nil {
			s.summaries = map[string]Summary{}
		}
		s.summaries[sess.ID] = summarizeSession(&sess)
		s.sessions[sess.ID] = &sess
		for _, w := range sess.Workers {
			if w.TabID != "" {
				s.tabToSwarm[w.TabID] = tabRef{swarmID: sess.ID, workerName: w.Name}
			}
		}
		if sess.ConversationID != "" {
			prevID := s.byConv[sess.ConversationID]
			if prev, ok := s.summaries[prevID]; !ok || sess.UpdatedAt >= prev.UpdatedAt {
				s.byConv[sess.ConversationID] = sess.ID
			}
		}
		if reconciled {
			if raw, mErr := json.MarshalIndent(&sess, "", "  "); mErr == nil {
				_ = writeAtomic0600(p, raw)
			}
		}
		if len(s.sessions) > maxWarmColdSwarms*2 {
			s.evictColdSessionsLocked("")
		}
	}
	s.evictColdSessionsLocked("")
	needPersistIndex := false
	if b, err := os.ReadFile(s.indexPath()); err == nil {
		var idx storeIndex
		if json.Unmarshal(b, &idx) == nil {
			for convID, sid := range idx.ByConversation {
				if _, exists := s.summaries[sid]; exists {
					s.byConv[convID] = sid
				} else {
					needPersistIndex = true
				}
			}
			for convID, sid := range s.byConv {
				if idx.ByConversation[convID] != sid {
					needPersistIndex = true
					break
				}
			}
		} else if len(s.byConv) > 0 {
			needPersistIndex = true
		}
	} else if len(s.byConv) > 0 {
		needPersistIndex = true
	}
	if needPersistIndex {
		s.persistIndexLocked()
	}
	if b, err := os.ReadFile(s.notificationsPath()); err == nil {
		var notes []Notification
		if json.Unmarshal(b, &notes) == nil {
			s.notifications = notes
		}
	}
	if b, err := os.ReadFile(s.joinablesPath()); err == nil {
		var rawMap map[string]json.RawMessage
		if json.Unmarshal(b, &rawMap) == nil && rawMap != nil {
			for convID, raw := range rawMap {
				var ts int64
				if json.Unmarshal(raw, &ts) == nil && ts > 0 {
					s.joinables[convID] = joinableMeta{Enabled: true, UpdatedAt: ts}
					continue
				}
				var meta joinableMeta
				if json.Unmarshal(raw, &meta) == nil && (meta.Enabled || meta.RolePrompt != "") {
					s.joinables[convID] = meta
				}
			}
		}
	}
	if b, err := os.ReadFile(s.consultsPath()); err == nil {
		var cs []ConsultRecord
		if json.Unmarshal(b, &cs) == nil {
			s.consults = cs
		}
	}
}

func usageEqual(a, b *Usage) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.InputTokens == b.InputTokens &&
		a.OutputTokens == b.OutputTokens &&
		a.CacheReadTokens == b.CacheReadTokens &&
		a.CacheWriteTokens == b.CacheWriteTokens &&
		math.Abs(a.CostUsd-b.CostUsd) <= 1e-6
}

func cloneSession(src *Session) *Session {
	if src == nil {
		return nil
	}
	cp := *src
	// append([]T(nil), empty...) 返回 nil：空数组会变成 JSON null，
	// 而契约里 workers/board/preferredCLIs/mentions 是必填数组，null 会让前端校验直接报 BAD_OUTPUT。
	// 所以先用 make 拿到非 nil 的底，再往里拷。
	cp.PreferredCLIs = append(make([]string, 0, len(src.PreferredCLIs)), src.PreferredCLIs...)
	if src.PreferredRunners != nil {
		cp.PreferredRunners = append([]RunnerSpec(nil), src.PreferredRunners...)
	}
	if src.LinkedPeers != nil {
		cp.LinkedPeers = append([]LinkedPeer(nil), src.LinkedPeers...)
	}
	if src.Usage != nil {
		u := *src.Usage
		cp.Usage = &u
	}
	cp.Workers = make([]Worker, len(src.Workers))
	for i, w := range src.Workers {
		cw := w
		cw.ChangedFiles = append(make([]string, 0, len(w.ChangedFiles)), w.ChangedFiles...)
		if w.Usage != nil {
			wu := *w.Usage
			cw.Usage = &wu
		}
		cp.Workers[i] = cw
	}
	cp.Board = make([]BoardPost, len(src.Board))
	for i, b := range src.Board {
		cb := b
		cb.Mentions = append(make([]string, 0, len(b.Mentions)), b.Mentions...)
		if b.TriggeredWorkers != nil {
			cb.TriggeredWorkers = append([]string(nil), b.TriggeredWorkers...)
		}
		cp.Board[i] = cb
	}
	if src.MergedFiles != nil {
		cp.MergedFiles = append([]string(nil), src.MergedFiles...)
	}
	if src.ConflictedFiles != nil {
		cp.ConflictedFiles = append([]string(nil), src.ConflictedFiles...)
	}
	if src.OverlappingSwarms != nil {
		cp.OverlappingSwarms = make([]FileOverlap, len(src.OverlappingSwarms))
		for i, o := range src.OverlappingSwarms {
			co := o
			co.Files = append(make([]string, 0, len(o.Files)), o.Files...)
			cp.OverlappingSwarms[i] = co
		}
	}
	return &cp
}

func (s *Service) persistIndexLocked() {
	if s.d.Root == "" {
		return
	}
	idx := storeIndex{ByConversation: make(map[string]string, len(s.byConv))}
	for k, v := range s.byConv {
		idx.ByConversation[k] = v
	}
	if b, err := json.MarshalIndent(idx, "", "  "); err == nil {
		_ = writeAtomic0600(s.indexPath(), b)
	}
}

func (s *Service) persistLocked(sess *Session) {
	if sess == nil {
		return
	}
	if s.summaries == nil {
		s.summaries = map[string]Summary{}
	}
	s.summaries[sess.ID] = summarizeSession(sess)
	if s.d.Root == "" {
		return
	}
	if b, err := json.MarshalIndent(sess, "", "  "); err == nil {
		_ = writeAtomic0600(s.sessionPath(sess.ID), b)
	}
	s.evictColdSessionsLocked(sess.ID)
}

func (s *Service) persistNotificationsLocked() {
	if s.d.Root == "" {
		return
	}
	if len(s.notifications) > MaxStoredNotifications {
		s.notifications = append([]Notification(nil), s.notifications[len(s.notifications)-MaxStoredNotifications:]...)
	}
	if b, err := json.MarshalIndent(s.notifications, "", "  "); err == nil {
		_ = writeAtomic0600(s.notificationsPath(), b)
	}
}

func (s *Service) persistJoinablesLocked() {
	if s.d.Root == "" {
		return
	}
	if b, err := json.MarshalIndent(s.joinables, "", "  "); err == nil {
		_ = writeAtomic0600(s.joinablesPath(), b)
	}
}

func (s *Service) persistConsultsLocked() {
	if s.d.Root == "" {
		return
	}
	if len(s.consults) > MaxStoredConsults {
		s.consults = append([]ConsultRecord(nil), s.consults[len(s.consults)-MaxStoredConsults:]...)
	}
	if b, err := json.MarshalIndent(s.consults, "", "  "); err == nil {
		_ = writeAtomic0600(s.consultsPath(), b)
	}
}

func (s *Service) emitChanged(sess *Session) {
	if s.d.Events == nil || sess == nil {
		return
	}
	s.d.Events.Publish("swarm.changed", sess)
}

func summarizeSession(sess *Session) Summary {
	active := 0
	for _, w := range sess.Workers {
		switch w.Status {
		case WorkerWorking, WorkerQueued, WorkerWaiting, WorkerPaused:
			active++
		}
	}
	return Summary{
		ID:                sess.ID,
		ConversationID:    sess.ConversationID,
		Title:             sess.Title,
		Status:            sess.Status,
		WorkerCount:       len(sess.Workers),
		ActiveWorkerCount: active,
		TotalTurns:        sess.TotalTurns,
		UpdatedAt:         sess.UpdatedAt,
	}
}

func sortSummaries(list []Summary) {
	sort.Slice(list, func(i, j int) bool {
		if list[i].UpdatedAt != list[j].UpdatedAt {
			return list[i].UpdatedAt > list[j].UpdatedAt
		}
		return list[i].ID < list[j].ID
	})
}
