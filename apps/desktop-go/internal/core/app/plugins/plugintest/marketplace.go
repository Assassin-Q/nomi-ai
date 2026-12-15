// Package plugintest serves test packages through the real marketplace installer.
package plugintest

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/app/plugins"
)

// Serve publishes the current directory so tests can replace files without
// changing the catalog URL, plugin ID or version.
func Serve(t testing.TB, svc *plugins.Service, dir string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var m plugins.Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		if err := zw.AddFS(os.DirFS(dir)); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if err := zw.Close(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if r.URL.Path == "/package" {
			_, _ = w.Write(buf.Bytes())
			return
		}
		_ = json.NewEncoder(w).Encode([]plugins.MarketplaceCatalogEntry{{
			ID: m.ID, Version: m.Version, Name: m.Name,
			DownloadURL: "http://" + r.Host + "/package",
			Sha256:      fmt.Sprintf("%x", sha256.Sum256(buf.Bytes())),
		}})
	}))
	t.Cleanup(server.Close)
	if _, err := svc.SaveMarketplaceSource(plugins.MarketplaceSource{
		ID: "fixture", URL: server.URL, Enabled: true, AllowLoopback: true,
	}); err != nil {
		t.Fatal(err)
	}
	return m.ID
}
