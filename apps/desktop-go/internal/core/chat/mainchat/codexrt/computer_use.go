package codexrt

import (
	"strings"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/clisdk/drivers"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/i18n"
	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/jsutil"
)

// Presence at launch is only diagnostic evidence. The plugin may receive its
// connection later; never use this check to infer reachability or gate tools.
func browserEnvComplete(env []string) bool {
	for _, key := range []string{"BROWSER_USE_ACCESS_EXECUTOR_ID", "BROWSER_USE_ACCESS_PIPE_PATH", "BROWSER_USE_ACCESS_VERIFYING_IDENTITY"} {
		present := false
		for _, entry := range env {
			if k, value, ok := strings.Cut(entry, "="); ok && strings.EqualFold(k, key) {
				present = strings.TrimSpace(value) != ""
			}
		}
		if !present {
			return false
		}
	}
	return true
}

func computerUseFeedback(env []string, mode string) func(drivers.Json) (string, string) {
	if mode == "deny" {
		return nil
	}
	complete := browserEnvComplete(env)
	return func(item drivers.Json) (string, string) {
		switch computerUseFailure(item) {
		case browserHostUnavailable:
			if !complete {
				return browserHostUnavailable, i18n.T("electron.common.codex-browser-no-connection")
			}
			return browserHostUnavailable, i18n.T("electron.common.codex-browser-unavailable")
		case continuationExpired:
			return continuationExpired, i18n.T("electron.common.codex-action-expired")
		}
		return "", ""
	}
}

const (
	browserHostUnavailable = "[Runtime notice, not user input] Browser access host unavailable. Stop retrying browser access this turn. Do not fall back to desktop or shell control of the browser. Explain the connection problem and ask the user to reconnect before retrying."
	continuationExpired    = "[Runtime notice, not user input] Computer-use continuation expired. Do not replay that action or request the same approval again this turn. Report the timeout and any uncertain outcome."
)

// Never forward MCP text as an instruction. Match only failed CUA calls, not
// page contents, shell output, or a successful tool discussing the same error.
func computerUseFailure(item drivers.Json) string {
	if item.Get("type") != "mcpToolCall" || item.Get("status") != "failed" ||
		item.Get("server") != "cua_repl" || item.Get("tool") != "js" {
		return ""
	}
	classify := func(message string) string {
		switch {
		case strings.Contains(message, "browser access host is unavailable"):
			return browserHostUnavailable
		case strings.Contains(message, "unknown or expired node_repl continuation"):
			return continuationExpired
		}
		return ""
	}
	if err := util.AsObj(item.Get("error")); err != nil {
		if hint := classify(util.Str(err.Get("message"))); hint != "" {
			return hint
		}
	}
	if result := util.AsObj(item.Get("result")); result != nil {
		content, _ := result.Get("content").([]any)
		for _, block := range content {
			if b := util.AsObj(block); b != nil && b.Get("type") == "text" {
				if hint := classify(util.Str(b.Get("text"))); hint != "" {
					return hint
				}
			}
		}
	}
	return ""
}
