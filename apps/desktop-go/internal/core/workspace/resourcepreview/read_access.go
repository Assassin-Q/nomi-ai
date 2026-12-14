package resourcepreview

import (
	"os"
	"path/filepath"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/workspace/desktop"
)

// GrantDropped receives paths only from the native chat window drop event.
func (s *Service) GrantDropped(paths []string) {
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}
	for _, path := range paths {
		if !filepath.IsAbs(path) {
			continue
		}
		real, err := filepath.EvalSymlinks(path)
		if err != nil {
			continue
		}
		if info, err := os.Stat(real); err == nil {
			s.grantAccess(real, info, home)
		}
	}
}

// Use the same revocable scopes as desktop settings. A file never grants its parent.
func (s *Service) grantAccess(real string, info os.FileInfo, home string) {
	if s.Permissions == nil || s.protected(real) {
		return
	}
	kind := "file"
	if info.IsDir() {
		if desktop.IsBroadWorkspace(real, home, platform()) {
			return
		}
		kind = "folder"
	} else if !info.Mode().IsRegular() {
		return
	}
	if r := s.Permissions.Guard(real, "write", false); r.OK && !r.Scope.Session {
		return
	}
	s.Permissions.Grant(real, "read-write", kind, false)
}

func (s *Service) access(real, need string) desktop.Scope {
	if s.Permissions != nil && !s.protected(real) {
		if r := s.Permissions.Guard(real, need, false); r.OK && r.Real == real {
			return r.Scope
		}
	}
	return desktop.Scope{}
}

func (s *Service) canSave(cap capability) bool {
	if cap.scoped {
		return s.access(cap.path, "write").Mode == "read-write"
	}
	root := desktop.CheckWorkspaceRoot(cap.editRoot, desktop.WorkspaceEnv{Home: cap.home, Platform: platform(), DenyRoots: s.DenyRoots})
	return root.OK && desktop.IsInside(cap.path, root.Real, platform())
}

func (s *Service) protected(real string) bool {
	var paths []string
	if s.Permissions != nil {
		paths = s.Permissions.ProtectedPaths()
	}
	if desktop.DenyReasonWith(real, platform(), s.DenyRoots, paths) != "" {
		return true
	}
	// A protected directory may itself be an alias (e.g. /var on macOS).
	for _, roots := range [][]string{s.DenyRoots, paths} {
		for _, root := range roots {
			if resolved, err := filepath.EvalSymlinks(root); err == nil && resolved != root && desktop.IsInside(real, resolved, platform()) {
				return true
			}
		}
	}
	return false
}
