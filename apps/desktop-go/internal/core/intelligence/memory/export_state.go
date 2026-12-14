package memory

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"os"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/foundation/deps"
)

func (s *Service) ExportToFile(ctx context.Context, format string) (ExportResult, error) {
	stamp := time.UnixMilli(s.d.Now()).UTC().Format("2006-01-02")
	filter := deps.FileFilter{Name: "JSON", Extensions: []string{"json"}}
	if format == "md" {
		filter = deps.FileFilter{Name: "Markdown", Extensions: []string{"md"}}
	}
	fp, err := s.d.Ports.SaveFile(ctx, s.d.T("electron.common.export-memories"), "nomi-memory-"+stamp+"."+format, []deps.FileFilter{filter})
	if err != nil {
		return ExportResult{}, err
	}
	if fp == "" {
		return ExportResult{OK: false}, nil
	}
	data := s.ExportData()
	var body string
	if format == "md" {
		s.mu.Lock()
		facts := append([]Fact{}, s.data.Facts...)
		eps := append([]Episode{}, s.data.Episodes...)
		s.mu.Unlock()
		body = ExportMarkdown(data.Persona, facts, eps, data.ExportedAt)
	} else {
		var bb []byte
		bb, err = deps.Stringify(data, "  ")
		body = string(bb)
		if err != nil {
			return ExportResult{}, err
		}
	}
	if err := os.WriteFile(fp, []byte(body), 0o600); err != nil {
		return ExportResult{}, err
	}
	h := sha1.Sum([]byte(fp))
	s.audit("memory_export", deps.O("format", format, "sha", hex.EncodeToString(h[:])[:8]), "ok", nil)
	return ExportResult{OK: true, Path: fp}, nil
}

type Stats struct {
	Episodes int `json:"episodes"`
	Facts    int `json:"facts"`
	Vectors  int `json:"vectors"`
}

type State struct {
	Settings     Settings `json:"settings"`
	Stats        Stats    `json:"stats"`
	Busy         []string `json:"busy"`
	LastError    string   `json:"lastError"`
	PersonaChars int      `json:"personaChars"`
}

func (s *Service) State() State {
	s.mu.Lock()
	st := State{Settings: s.settings, Stats: Stats{len(s.data.Episodes), len(s.data.Facts), 0}, Busy: append([]string{}, s.busy...), LastError: s.lastError}
	for _, e := range s.data.Episodes {
		if e.Vec != "" {
			st.Stats.Vectors++
		}
	}
	for _, f := range s.data.Facts {
		if f.Vec != "" {
			st.Stats.Vectors++
		}
	}
	s.mu.Unlock()
	st.PersonaChars = deps.Len16(s.Persona())
	return st
}
