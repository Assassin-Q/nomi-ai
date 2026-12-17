//go:build !windows

package cli

import (
	"testing"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/nodeproc"
)

func fixtureNeedsExec(*testing.T) bool { return false }

func fixtureRunner(*testing.T, string) probeRunner { return nodeproc.RunSync }
