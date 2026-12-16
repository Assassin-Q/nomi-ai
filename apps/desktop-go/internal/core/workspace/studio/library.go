package studio

import (
	"fmt"
	"strings"
)

type ArtifactMeta struct {
	ContentVersion int        `json:"contentVersion,omitempty"`
	Deliveries     []Delivery `json:"deliveries,omitempty"`
}

type Delivery struct {
	SessionID   string     `json:"sessionId"`
	MessageID   string     `json:"messageId"`
	Action      string     `json:"action"`
	FromVersion int        `json:"fromVersion,omitempty"`
	Version     int        `json:"version"`
	Source      *Reference `json:"source,omitempty"`
}

type Reference struct {
	DocID   string `json:"docId"`
	Version int    `json:"version"`
	Intent  string `json:"intent"`
}

func sameSession(a, b string) bool {
	a = strings.TrimPrefix(strings.TrimSpace(a), "nomi:")
	return a != "" && a == strings.TrimPrefix(strings.TrimSpace(b), "nomi:")
}

func (e StudioDocIndexEntry) participated(session string, includeReferences bool) bool {
	if sameSession(e.SessionID, session) {
		return true
	}
	for _, d := range e.Deliveries {
		if (includeReferences || d.Action != "reference") && sameSession(d.SessionID, session) {
			return true
		}
	}
	return false
}

func (s *Service) libraryState() (bool, bool) {
	if s.opts.LibraryState == nil {
		return false, false
	}
	return s.opts.LibraryState()
}

func (s *Service) SaveAnswer(session, message, title, markdown string) (StudioDocument, error) {
	project := ""
	if s.opts.SessionProject != nil {
		var ok bool
		project, ok = s.opts.SessionProject(session)
		if !ok {
			return StudioDocument{}, ErrEscape
		}
	}
	return s.writeDocument(project, Delivery{SessionID: session, MessageID: message, Action: "save"}, title, markdown, "")
}

// Markdown documents have a single body. Write payload, snapshot, and locator
// before publishing the manifest so a failed first write never exposes a shell.
func (s *Service) writeDocument(project string, d Delivery, title, markdown, target string) (StudioDocument, error) {
	if strings.TrimSpace(markdown) == "" || len(markdown) > maxPayloadBytes || d.SessionID == "" || d.MessageID == "" {
		return StudioDocument{}, ErrBadInput
	}
	s.mu.Lock()
	doc, sum, err := s.writeDocumentLocked(project, d, strings.TrimSpace(title), markdown, target)
	s.mu.Unlock()
	if err == nil && sum != nil {
		s.emitDocAndSummary(DocChangedEvent{DocID: doc.ID, StudioType: doc.StudioType, ProjectID: project, SessionID: d.SessionID, Revision: doc.HeadRevision, Reason: "upsert", UpdatedItemIDs: []string{"body"}}, *sum)
	}
	return doc, err
}

func (s *Service) writeDocumentLocked(project string, d Delivery, title, markdown, target string) (StudioDocument, *StudioSummary, error) {
	enabled, auto := s.libraryState()
	if !enabled || (d.Action == "create" && !auto) {
		return StudioDocument{}, nil, ErrEscape
	}
	s.ensureCacheLocked()
	var doc StudioDocument
	var dir string
	var err error
	if target == "" {
		if title == "" || len([]rune(title)) > 256 {
			return doc, nil, ErrBadInput
		}
		for _, e := range s.entries {
			if e.ProjectID != project || !sameSession(e.SessionID, d.SessionID) || len(e.Deliveries) == 0 {
				continue
			}
			first := e.Deliveries[0]
			if first.MessageID == d.MessageID && first.Action == d.Action && (d.Action == "save" || e.Title == title) {
				_, existing, err := s.loadDocLocked(e.ID)
				if err != nil || d.Action == "save" || existing.Items["body"].CurrentHash == hashContent(markdown) {
					return existing, nil, err
				}
				target = e.ID
				break
			}
		}
	}
	merge := -1
	if target == "" {
		doc = StudioDocument{ID: newID("doc"), StudioType: "markdown", Title: title, ProjectID: project, SessionID: d.SessionID,
			Pages: []StudioPage{{ID: "page_1", Title: title}}, Items: map[string]StudioItem{}, Edges: []StudioEdge{}, Annotations: []StudioAnnotation{}, CreatedAt: s.nowMs()}
		dir, err = s.store.docDirForNew(doc.ID, project)
		if err != nil {
			return doc, nil, err
		}
	} else {
		dir, doc, err = s.loadDocLocked(target)
		if err != nil {
			return doc, nil, err
		}
		if doc.ProjectID != project || doc.StudioType != "markdown" || len(doc.Items) != 1 || doc.Items["body"].ContentType != "markdown" {
			return doc, nil, ErrEscape
		}
		// Only the turn that wrote the current head can amend its own delivery.
		for i, prior := range doc.Deliveries {
			if prior.SessionID == d.SessionID && prior.MessageID == d.MessageID && prior.Action == d.Action && prior.FromVersion == d.FromVersion && prior.Version == doc.ContentVersion {
				merge = i
				break
			}
		}
		if merge < 0 && (d.Action != "edit" || d.FromVersion < 1 || d.FromVersion != doc.ContentVersion) {
			return doc, nil, ErrConflict
		}
		if doc.Items["body"].CurrentHash == hashContent(markdown) {
			return doc, nil, nil
		}
	}
	payload, err := s.store.writeItemPayload(dir, "body", "markdown", markdown)
	if err != nil {
		return doc, nil, err
	}
	hash := hashContent(markdown)
	baseline := doc.Items["body"].BaselineHash
	if target == "" {
		baseline = hash
	}
	doc.Items["body"] = StudioItem{ID: "body", PageID: "page_1", Title: doc.Title, ContentType: "markdown", PayloadRef: payload, CurrentHash: hash, BaselineHash: baseline, Changed: baseline != hash, UpdatedAt: s.nowMs(), Provenance: &StudioProvenance{SessionID: d.SessionID}}
	d.Version = doc.ContentVersion + 1
	if merge >= 0 {
		doc.Deliveries[merge] = d
	} else {
		doc.Deliveries = append(doc.Deliveries, d)
	}
	if target == "" {
		s.upsertCacheLocked(dir, doc)
		if err = s.store.writeIndex(s.idxCache); err != nil {
			s.deleteCacheLocked(doc.ID)
			return doc, nil, err
		}
	}
	author := "agent"
	if d.Action == "save" {
		author = "user"
	}
	sum, err := s.commitDocLocked(dir, &doc, "markdown", author, fmt.Sprintf("%s v%d", doc.Title, d.Version), []string{"body"})
	if err != nil && target == "" {
		s.deleteCacheLocked(doc.ID)
	}
	return doc, &sum, err
}
