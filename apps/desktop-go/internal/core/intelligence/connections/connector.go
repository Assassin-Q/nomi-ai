package connections

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
)

// GithubBinding pins a connector to the identity approved when it was saved.
// A rebind in Applications & Accounts must not transfer a bot's grants.
type GithubBinding struct{ ID, Host, Login string }

func (s *Service) githubAccount(b GithubBinding) (stored, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.items {
		if c.ID == b.ID && c.Provider == "github" && c.Status == "ok" && c.Account != nil &&
			c.Auth.Host == b.Host && c.Account.Host == b.Host && c.Account.Login == b.Login && b.Login != "" && hostRE.MatchString(b.Host) {
			return c, nil
		}
	}
	return stored{}, &Error{"needs_login", "GitHub account unavailable or changed; check Applications & Accounts"}
}

func (s *Service) ValidateGithubBinding(b GithubBinding) error {
	_, err := s.githubAccount(b)
	return err
}

// DoGithubRepo executes only the connector's templated repository requests.
// The destination is derived from the saved account, never the workflow or connector settings.
func (s *Service) DoGithubRepo(b GithubBinding, req *http.Request, do HTTPDo) (*http.Response, error) {
	rejected := func(msg string) (*http.Response, error) { return nil, &ExternalNotAppliedError{Msg: msg} }
	u := req.URL
	if u.Scheme != "https" || u.Host != "api.github.com" || u.User != nil || !strings.HasPrefix(u.Path, "/repos/") ||
		(req.Method != http.MethodGet && req.Method != http.MethodPost) {
		return rejected("invalid GitHub connector request")
	}
	c, err := s.githubAccount(b)
	if err != nil {
		return rejected(err.Error())
	}
	if c.Auth.Kind == "keychain" {
		if s.d.Secrets == nil || do == nil {
			return rejected("GitHub credentials unavailable")
		}
		token := s.d.Secrets.Decrypt(c.Secret)
		if token == "" {
			return rejected("GitHub credentials unavailable")
		}
		r := req.Clone(req.Context())
		r.URL, err = url.Parse(APIBase(b.Host) + u.RequestURI())
		if err != nil {
			return rejected("invalid GitHub host")
		}
		r.Host = r.URL.Host
		r.Header.Set("Authorization", "Bearer "+token)
		return do(r)
	}
	if c.Auth.Kind != "cli-login" || c.Auth.Cli != "gh" {
		return rejected("unsupported GitHub authentication")
	}
	_, accounts := GhAccounts(req.Context(), s.d.RunGh, b.Host)
	if a := activeAccount(accounts, b.Host); a == nil || a.Login != b.Login {
		return rejected("GitHub CLI account changed or logged out; check gh auth login")
	}
	args := []string{"api", "--hostname", b.Host, "--method", req.Method, "--include", "-H", "Accept: application/vnd.github+json"}
	if etag := req.Header.Get("If-None-Match"); etag != "" {
		if strings.ContainsAny(etag, "\r\n") {
			return rejected("invalid GitHub ETag")
		}
		args = append(args, "-H", "If-None-Match: "+etag)
	}
	var out []byte
	var code int
	if req.Method == http.MethodPost {
		if s.d.RunGhInput == nil {
			return rejected("gh input unavailable")
		}
		// JSON goes to stdin, not command line arguments or gh's file-valued flags.
		out, code = s.d.RunGhInput(req.Context(), append(args, "--input", "-", u.RequestURI()), req.Body)
	} else {
		out, code = s.d.RunGh(req.Context(), append(args, u.RequestURI()))
	}
	status, body := SplitIncluded(string(out))
	if status == 0 || (code != 0 && status < 300) {
		return nil, fmt.Errorf("gh api failed (exit %d)", code)
	}
	reader := textproto.NewReader(bufio.NewReader(bytes.NewReader(out)))
	if _, err := reader.ReadLine(); err != nil {
		return nil, err
	}
	headers, err := reader.ReadMIMEHeader()
	if err != nil {
		return nil, err
	}
	return &http.Response{StatusCode: status, Header: http.Header(headers), Body: io.NopCloser(strings.NewReader(body))}, nil
}
