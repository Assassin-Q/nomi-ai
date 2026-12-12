package connectors

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/intelligence/bots"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/intelligence/connections"
)

func TestLinkedGitHubCLI(t *testing.T) {
	ctx := context.Background()
	login := "alice"
	reads, writes := 0, 0
	accounts := connections.New(connections.Deps{File: filepath.Join(t.TempDir(), "connections.json"), RunGh: func(_ context.Context, args []string) ([]byte, int) {
		if args[0] == "auth" {
			if args[1] != "status" {
				t.Fatal(args)
			}
			return []byte(fmt.Sprintf(`{"hosts":{"github.com":[{"login":%q,"active":true,"state":"success"}]}}`, login)), 0
		}
		reads++
		if !strings.Contains(strings.Join(args, " "), "--hostname github.com --method GET") || args[len(args)-1] != "/repos/acme/app/issues?per_page=20" {
			t.Fatal(args)
		}
		if reads == 3 {
			if !strings.Contains(strings.Join(args, " "), "If-None-Match: abc") {
				t.Fatal(args)
			}
			return []byte("HTTP/2.0 304 Not Modified\r\n\r\n"), 0
		}
		return []byte("HTTP/2.0 200 OK\r\nEtag: abc\r\n\r\n[{\"id\":1}]"), 0
	}, RunGhInput: func(_ context.Context, args []string, input io.Reader) ([]byte, int) {
		writes++
		b, _ := io.ReadAll(input)
		if !strings.Contains(string(b), "comment body") || strings.Contains(strings.Join(args, " "), "comment body") || args[len(args)-1] != "/repos/acme/app/issues/1/comments" {
			t.Fatal(args, string(b))
		}
		return []byte("HTTP/2.0 201 Created\n\n{\"id\":2}"), 0
	}})
	acct, err := accounts.AddGithub(ctx, connections.AddInput{Mode: "gh"})
	if err != nil {
		t.Fatal(err)
	}
	m, err := NewManager(ManagerDeps{Connections: accounts, HTTPDo: func(*http.Request) (*http.Response, error) { t.Fatal("unexpected HTTP fallback"); return nil, nil }})
	if err != nil {
		t.Fatal(err)
	}
	defer m.Stop()
	in := ConnectorCreateInput{Provider: ProviderGitHub, Name: "linked", Enabled: true, Settings: map[string]any{"repo": "acme/app", "appConnectionId": acct.ID, "appLogin": "alice", "appHost": "github.com"}}
	c, err := m.Create(in)
	if err != nil || c.HasSecret {
		t.Fatal(c, err)
	}
	if r, err := m.Test(ctx, c.ID); err != nil || !r.OK {
		t.Fatal(r, err)
	}
	m.PollOnce(ctx)
	m.PollOnce(ctx)
	req := bots.ConnectorRequest{ConnectionID: c.ID, Action: "github.comment", RunID: "r", NodeID: "n", Params: map[string]any{"number": 1, "body": "comment body"}}
	for range 2 {
		if _, err = m.ExecuteAction(ctx, req); err != nil {
			t.Fatal(err)
		}
	}
	if reads != 3 || writes != 1 {
		t.Fatal(reads, writes)
	}
	req.NodeID = "n2"
	login = "bob"
	if _, err = m.ExecuteAction(ctx, req); err == nil || writes != 1 {
		t.Fatal("account switch not rejected")
	}
	if _, err = accounts.Rebind(ctx, acct.ID); err != nil {
		t.Fatal(err)
	}
	if r, _ := m.Test(ctx, c.ID); r.OK {
		t.Fatal("rebind transferred bot grants")
	}
	in.Settings["appLogin"] = "bob"
	in.Settings["apiBaseUrl"] = "https://other.example"
	if _, err = m.Create(in); err == nil {
		t.Fatal("custom endpoint allowed")
	}
	delete(in.Settings, "apiBaseUrl")
	in.Secret = "duplicate"
	if _, err = m.Create(in); err == nil {
		t.Fatal("mixed credentials allowed")
	}
}

func TestLinkedGitHubToken(t *testing.T) {
	ctx := context.Background()
	do := func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("Authorization") != "Bearer test-pat" || req.URL.Host != "api.github.com" {
			t.Fatal("wrong authorization or host")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"login":"alice"}`))}, nil
	}
	accounts := connections.New(connections.Deps{Secrets: fakeSecretBox{}, File: filepath.Join(t.TempDir(), "connections.json"), HTTP: do})
	acct, err := accounts.AddGithub(ctx, connections.AddInput{Mode: "token", Token: "test-pat"})
	if err != nil {
		t.Fatal(err)
	}
	m, err := NewManager(ManagerDeps{Connections: accounts, HTTPDo: do})
	if err != nil {
		t.Fatal(err)
	}
	defer m.Stop()
	c, err := m.Create(ConnectorCreateInput{Provider: ProviderGitHub, Name: "saved", Enabled: true, Settings: map[string]any{"repo": "acme/app", "appConnectionId": acct.ID, "appLogin": "alice", "appHost": "github.com"}})
	if err != nil || c.HasSecret {
		t.Fatal(c, err)
	}
	if result, err := m.Test(ctx, c.ID); err != nil || !result.OK {
		t.Fatal(result, err)
	}
	if _, err = m.ExecuteAction(ctx, bots.ConnectorRequest{ConnectionID: c.ID, Action: "github.read", Params: map[string]any{"repo": "acme/other"}}); err == nil {
		t.Fatal("outside repo allowed")
	}
	accounts.Remove(acct.ID)
	if r, _ := m.Test(ctx, c.ID); r.OK {
		t.Fatal("removed account still works")
	}
}
