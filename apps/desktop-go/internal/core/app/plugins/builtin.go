package plugins

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// RegisterBuiltinDir mounts an official bundled plugin directory owned by the host binary/package.
// Unlike user-supplied DevPath entries, bundled plugins are trusted first-party code and remain
// valid under marketplaceOnly mode while still preserving user enable/settings preferences.
func (s *Service) RegisterBuiltinDir(dir string) (InstalledPlugin, error) {
	if s == nil {
		return InstalledPlugin{}, fmt.Errorf("%w: nil plugin service", ErrInvalid)
	}
	absDir, err := filepath.Abs(strings.TrimSpace(dir))
	if err != nil {
		return InstalledPlugin{}, err
	}
	realDir, err := filepath.EvalSymlinks(absDir)
	if err != nil {
		return InstalledPlugin{}, err
	}
	st, err := os.Stat(realDir)
	if err != nil || !st.IsDir() {
		return InstalledPlugin{}, fmt.Errorf("%w: builtin plugin directory not found", ErrInvalid)
	}
	m, err := readManifestDir(realDir)
	if err != nil {
		return InstalledPlugin{}, err
	}

	s.mu.Lock()
	prev, existed := s.entries[m.ID]
	// Preserve a user-installed Marketplace version if one already exists.
	if existed && prev.fromMarketplace() {
		existing := cloneInstalled(s.plugins[m.ID])
		s.mu.Unlock()
		return existing, nil
	}

	enabled := !(existed && prev.BuiltinDisabled)
	entry := registryEntry{
		ID:                 m.ID,
		Enabled:            enabled,
		Settings:           cloneSettings(prev.Settings),
		InstalledAt:        prev.InstalledAt,
		GrantedPermissions: append([]string(nil), m.Permissions...),
		GrantedAt:          time.Now().UnixMilli(),
		BuiltinDisabled:    !enabled,
		Builtin:            true,
		BuiltinDir:         realDir,
	}
	if entry.InstalledAt == 0 {
		entry.InstalledAt = entry.GrantedAt
	}

	installed := s.loadOne(entry)
	if err := validateLoaded(realDir, installed); err != nil {
		s.mu.Unlock()
		return InstalledPlugin{}, err
	}
	s.entries[m.ID] = entry
	s.plugins[m.ID] = installed
	if err := s.persistLocked(); err != nil {
		if existed {
			s.entries[m.ID] = prev
			s.plugins[m.ID] = s.loadOne(prev)
		} else {
			delete(s.entries, m.ID)
			delete(s.plugins, m.ID)
		}
		s.mu.Unlock()
		return InstalledPlugin{}, err
	}
	s.bridge.ClosePluginMounts(m.ID)
	s.mu.Unlock()
	s.emitList()
	return cloneInstalled(installed), nil
}

// RegisterBuiltinFS materializes an embedded builtin plugin FS under <root>/builtin/<id>@<version>
// and registers it as a first-party builtin plugin.
func (s *Service) RegisterBuiltinFS(fsys fs.FS) (InstalledPlugin, error) {
	if s == nil || fsys == nil {
		return InstalledPlugin{}, fmt.Errorf("%w: invalid builtin fs", ErrInvalid)
	}
	rawManifest, err := fs.ReadFile(fsys, manifestFileName)
	if err != nil {
		return InstalledPlugin{}, fmt.Errorf("read embedded %s: %w", manifestFileName, err)
	}
	m, err := parseManifestBytes(rawManifest)
	if err != nil {
		return InstalledPlugin{}, err
	}
	destDir := filepath.Join(s.root, "builtin", m.ID+"@"+m.Version)
	if err := os.RemoveAll(destDir); err != nil {
		return InstalledPlugin{}, err
	}
	if err := copyEmbedFS(fsys, destDir); err != nil {
		return InstalledPlugin{}, err
	}
	return s.RegisterBuiltinDir(destDir)
}

func copyEmbedFS(fsys fs.FS, dest string) error {
	baseAbs, err := filepath.Abs(dest)
	if err != nil {
		return err
	}
	return fs.WalkDir(fsys, ".", func(rel string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if rel == "." {
			return os.MkdirAll(baseAbs, 0o700)
		}
		clean := filepath.Clean(filepath.FromSlash(rel))
		if filepath.IsAbs(clean) || strings.HasPrefix(clean, "..") {
			return fmt.Errorf("%w: unsafe embedded path %q", ErrInvalid, rel)
		}
		target := filepath.Join(baseAbs, clean)
		if !strings.HasPrefix(target, baseAbs+string(filepath.Separator)) {
			return fmt.Errorf("%w: embedded path escapes %q", ErrInvalid, rel)
		}
		if d.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return err
		}
		data, err := fs.ReadFile(fsys, rel)
		if err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o600)
	})
}
