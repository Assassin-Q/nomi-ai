package resourcepreview

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/workspace/desktop"
)

func TestPreviewFolderConsent(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "RouterOne-Color")
	sub := filepath.Join(dir, "lib")
	if err := os.MkdirAll(sub, 0700); err != nil {
		t.Fatal(err)
	}
	html := filepath.Join(dir, "index.html")
	js := filepath.Join(sub, "main.js")
	outside := dir + "-outside.txt"
	for _, path := range []string{html, js, outside} {
		if err := os.WriteFile(path, []byte("example"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, mode := range []string{"drop", "confirm", "settings"} {
		t.Run(mode, func(t *testing.T) {
			s := New()
			defer s.Shutdown()
			now := time.Now()
			s.clock = func() time.Time { return now }
			const home = "/nonexistent-home"
			settings := filepath.Join(t.TempDir(), "settings.json")
			env := desktop.GuardEnv{Home: home, Platform: platform()}
			s.Permissions = desktop.NewPermissionBroker(settings, env, desktop.BrokerOpts{})
			if r := s.Open("", dir, home, false); r.Code != "authorization" || r.Kind != "directory" {
				t.Fatal(r)
			}
			switch mode {
			case "drop":
				s.GrantDropped([]string{dir})
			case "confirm":
				r := s.Open("", dir, home, true)
				if !r.OK {
					t.Fatal(r)
				}
				s.Close(r.URL)
			case "settings":
				s.Permissions.Grant(dir, "read", "folder", false)
			}
			for _, path := range []string{dir, sub, js} {
				r := s.Open("", path, home, false)
				if !r.OK || r.Editable != (path == js && mode != "settings") {
					t.Fatalf("%s: %+v", path, r)
				}
			}
			if r := s.Open("", outside, home, false); r.Code != "authorization" {
				t.Fatal(r)
			}
			var opened string
			s.OpenExternal = func(url string) error { opened = url; return nil }
			if r := s.External("", html, home, false); !r.OK {
				t.Fatal(r)
			}
			checkAsset := func(want int) {
				t.Helper()
				res, err := http.Get(strings.TrimSuffix(opened, "index.html") + "lib/main.js")
				if err != nil {
					t.Fatal(err)
				}
				defer res.Body.Close()
				if res.StatusCode != want {
					t.Fatalf("asset status %d, want %d", res.StatusCode, want)
				}
			}
			checkAsset(200)
			edit := s.Open("", js, home, false)
			now = now.Add(24 * time.Hour)
			if mode != "settings" {
				if saved := s.Save(edit.URL, edit.Revision, "changed"); !saved.OK {
					t.Fatal(saved)
				}
			}
			checkAsset(200)
			restarted := New()
			restarted.Permissions = desktop.NewPermissionBroker(settings, env, desktop.BrokerOpts{})
			reopened := restarted.Open("", js, home, false)
			if !reopened.OK || reopened.Editable != (mode != "settings") {
				t.Fatal(reopened)
			}
			scopes := s.Permissions.Scopes()
			if len(scopes) != 1 || !s.Permissions.Revoke(scopes[0].ID) {
				t.Fatal(scopes)
			}
			if mode != "settings" {
				if saved := s.Save(edit.URL, revisionOf("changed"), "revoked"); saved.Code != "denied" {
					t.Fatal(saved)
				}
			}
			if r := s.Open("", js, home, false); r.Code != "authorization" {
				t.Fatal(r)
			}
			checkAsset(404)
		})
	}
}

func TestDroppedFileOverridesReadOnlyParent(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "one.txt")
	other := filepath.Join(dir, "two.txt")
	for _, file := range []string{path, other} {
		if err := os.WriteFile(file, []byte("hello"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		t.Fatal(err)
	}
	settings := filepath.Join(t.TempDir(), "permissions.json")
	env := desktop.GuardEnv{Platform: platform()}
	s := New()
	s.Permissions = desktop.NewPermissionBroker(settings, env, desktop.BrokerOpts{})
	s.Permissions.Grant(dir, "read", "folder", false)
	s.Permissions.Grant(real, "read", "file", true)
	s.GrantDropped([]string{path})
	s.Permissions = desktop.NewPermissionBroker(settings, env, desktop.BrokerOpts{})
	if r := s.Open("", path, "", false); !r.Editable {
		t.Fatal(r)
	}
	if r := s.Open("", other, "", false); !r.OK || r.Editable {
		t.Fatal(r)
	}
}

func TestDroppedPreviewBoundaries(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "one.txt")
	other := filepath.Join(dir, "two.txt")
	outside := filepath.Join(t.TempDir(), "outside.txt")
	for _, p := range []string{path, other, outside} {
		if err := os.WriteFile(p, []byte("hello"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	s := New()
	s.Permissions = desktop.NewPermissionBroker(filepath.Join(t.TempDir(), "settings.json"), desktop.GuardEnv{Platform: platform()}, desktop.BrokerOpts{})
	s.GrantDropped([]string{path})
	r := s.Open("", path, "", false)
	if !r.OK || !r.Editable {
		t.Fatal(r)
	}
	if saved := s.Save(r.URL, r.Revision, "modified"); !saved.OK {
		t.Fatal(saved)
	}
	r = s.Open("", path, "", false)
	if !r.Editable || r.Content != "modified" {
		t.Fatal(r)
	}
	unauthorized := func(p string) {
		t.Helper()
		if r := s.Open("", p, "", false); r.Code != "authorization" {
			t.Fatal(r)
		}
	}
	unauthorized(dir)
	unauthorized(other)
	if err := os.Rename(path, path+".old"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("new"), 0600); err != nil {
		t.Fatal(err)
	}
	if saved := s.Save(r.URL, r.Revision, "stale"); saved.Code != "conflict" {
		t.Fatal(saved)
	}
	s.GrantDropped([]string{dir})
	if err := os.Symlink(outside, filepath.Join(dir, "escape")); err == nil {
		unauthorized(filepath.Join(dir, "escape"))
	}
	s.DenyRoots = []string{dir}
	unauthorized(other)
}
