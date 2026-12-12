package connections

import (
	"context"
	"net/url"
	"strconv"
)

type GithubRepositories struct {
	Names   []string `json:"names"`
	HasMore bool     `json:"hasMore"`
}

// A detected but not yet linked gh account can preview its repositories without
// creating a persistent connection. Never accept a custom host for that case.
func (s *Service) GithubRepos(ctx context.Context, b GithubBinding, page int64) (GithubRepositories, error) {
	result := GithubRepositories{Names: []string{}}
	if page < 1 || page > 1000 || b.Login == "" || (b.ID == "" && b.Host != "github.com") {
		return result, &Error{"bad_params", "invalid repository query"}
	}
	var c stored
	var err error
	if b.ID != "" {
		c, err = s.githubAccount(b)
		if err != nil {
			return result, err
		}
	}
	q := url.Values{"sort": {"pushed"}, "direction": {"desc"}, "per_page": {"100"}, "page": {strconv.FormatInt(page, 10)}, "affiliation": {"owner,collaborator,organization_member"}}
	var data any
	if b.ID == "" || (c.Auth.Kind == "cli-login" && c.Auth.Cli == "gh") {
		_, accounts := GhAccounts(ctx, s.d.RunGh, b.Host)
		if a := activeAccount(accounts, b.Host); a == nil || a.Login != b.Login {
			return result, &Error{"needs_login", "GitHub CLI account changed"}
		}
		data, err = ghGet(ctx, s.d.RunGh, b.Host, "/user/repos", q)
	} else if c.Auth.Kind == "keychain" && s.d.Secrets != nil {
		token := s.d.Secrets.Decrypt(c.Secret)
		if token == "" {
			return result, &Error{"needs_login", "GitHub credentials unavailable"}
		}
		data, _, err = tokenGet(ctx, s.d.HTTP, b.Host, token, "/user/repos", q)
	} else {
		return result, &Error{"needs_login", "GitHub account unavailable"}
	}
	rows, ok := data.([]any)
	if err != nil || !ok {
		return result, &Error{"failed", "cannot load GitHub repositories"}
	}
	for _, row := range rows {
		item, _ := row.(map[string]any)
		name, _ := item["full_name"].(string)
		if IsRepo(name) {
			result.Names = append(result.Names, name)
		}
	}
	result.HasMore = len(rows) == 100 && page < 1000
	return result, nil
}
