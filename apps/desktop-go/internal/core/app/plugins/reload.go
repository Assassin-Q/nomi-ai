package plugins

import (
	"encoding/json"
	"fmt"
	"path"
	"slices"
	"strings"
)

// Never commit a replacement that would silently drop a declared view or stylesheet.
func validateLoaded(dir string, p InstalledPlugin) error {
	if p.RequiresMarketplaceInstall {
		return ErrMarketplaceRequired
	}
	if p.Error == ErrChecksumMismatch.Error() {
		return ErrChecksumMismatch
	}
	if p.Error != "" {
		return fmt.Errorf("%w: %s", ErrInvalid, p.Error)
	}
	c := p.Manifest.Contributes
	if len(p.ResolvedUISlots) != len(c.UISlots) || len(p.ResolvedStudios) != len(c.Studios) || len(p.ResolvedStyles) != len(c.Styles) {
		return fmt.Errorf("%w: missing or invalid plugin entry", ErrInvalid)
	}
	for _, group := range [][]string{c.Themes, c.Backgrounds, c.Layouts, c.McpServers, c.Bots, c.Connectors} {
		for _, file := range group {
			if err := validateContributionFile(dir, file); err != nil {
				return err
			}
		}
	}
	for _, agent := range c.Agents {
		if err := validateContributionFile(dir, agent.Entry); err != nil {
			return err
		}
	}
	for _, hook := range c.Hooks {
		if err := validateContributionFile(dir, hook.Entry); err != nil {
			return err
		}
	}
	for _, skill := range c.Skills {
		if _, ok := resolveSafeFileCleanEntry(dir, path.Join(skill, "SKILL.md")); !ok {
			return invalidf("invalid skill %q", skill)
		}
	}
	for _, pack := range c.Characters {
		if _, ok := resolveSafeAssetDir(dir, pack); !ok {
			return invalidf("invalid character pack %q", pack)
		}
	}
	return nil
}

func validateContributionFile(dir, name string) error {
	_, data, ok := resolveSafeAssetFile(dir, name)
	if !ok || (strings.EqualFold(path.Ext(name), ".json") && !json.Valid(data)) {
		return invalidf("invalid contribution %q", name)
	}
	return nil
}

// Reload refreshes an installed package without changing its marketplace identity.
func (s *Service) Reload(id string) (InstalledPlugin, error) {
	s.mu.Lock()
	entry, ok := s.entries[id]
	if !ok {
		s.mu.Unlock()
		return InstalledPlugin{}, ErrNotFound
	}
	prevPlug := s.plugins[id]
	reloaded := s.loadOne(entry)
	if err := validateLoaded(s.dirForEntry(entry), reloaded); err != nil {
		s.mu.Unlock()
		return InstalledPlugin{}, err
	}
	if hasPrivilegeEscalation(prevPlug.Manifest, reloaded.Manifest, prevPlug.Tier, reloaded.Tier) {
		old := entry
		entry.Enabled = false
		entry.GrantedPermissions = nil
		entry.GrantedAt = 0
		reloaded.Enabled = false
		reloaded.GrantedPermissions = nil
		reloaded.GrantedAt = 0
		s.entries[id] = entry
		if err := s.persistLocked(); err != nil {
			s.entries[id] = old
			s.mu.Unlock()
			return InstalledPlugin{}, err
		}
	} else if !slices.Equal(entry.GrantedPermissions, reloaded.GrantedPermissions) {
		old := entry
		entry.GrantedPermissions = append([]string(nil), reloaded.GrantedPermissions...)
		s.entries[id] = entry
		if err := s.persistLocked(); err != nil {
			s.entries[id] = old
			s.mu.Unlock()
			return InstalledPlugin{}, err
		}
	}
	s.plugins[id] = reloaded
	s.bridge.ClosePluginMounts(id)
	s.mu.Unlock()
	s.emitList()
	return cloneInstalled(reloaded), nil
}
