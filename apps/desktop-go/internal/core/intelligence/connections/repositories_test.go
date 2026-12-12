package connections

import (
	"context"
	"strings"
	"testing"
)

func TestGithubReposPinsIdentityAndOnlyReturnsNames(t *testing.T) {
	calls := 0
	s := New(Deps{RunGh: func(_ context.Context, args []string) ([]byte, int) {
		if args[0] == "auth" {
			return authJSON("alice"), 0
		}
		calls++
		url := args[len(args)-1]
		if !strings.HasPrefix(url, "/user/repos?") || !strings.Contains(url, "page=2&") || !strings.Contains(url, "per_page=100") {
			t.Fatal(url)
		}
		return []byte(`[{"full_name":"org/repo","owner":"ignored"},{"full_name":"../invalid"}]`), 0
	}})
	ctx := context.Background()
	b := GithubBinding{Login: "alice", Host: "github.com"}
	page, err := s.GithubRepos(ctx, b, 2)
	if err != nil || len(page.Names) != 1 || page.Names[0] != "org/repo" || page.HasMore || len(s.List()) != 0 {
		t.Fatal(page, err)
	}
	for _, invalid := range []GithubBinding{{Login: "other", Host: "github.com"}, {ID: "missing", Login: "alice", Host: "github.com"}, {Login: "alice", Host: "other.example"}} {
		if _, err := s.GithubRepos(ctx, invalid, 1); err == nil {
			t.Fatal(invalid)
		}
	}
	if calls != 1 {
		t.Fatal(calls)
	}
}
