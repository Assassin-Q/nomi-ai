package host

import (
	"errors"
	"strings"
	"sync"

	"github.com/Cookieboty/nomi-ai/apps/desktop-go/internal/core/provider/gwstore"
)

type cachedTabLaunch struct {
	tab           string
	modelRef      string
	effort        string
	longContext   *bool
	contextTokens *float64
	launch        *gwstore.TabLaunch
}

func boolPtrEqual(a, b *bool) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func floatPtrEqual(a, b *float64) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func cloneBoolPtr(p *bool) *bool {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func cloneFloatPtr(p *float64) *float64 {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

type managedLaunchCache struct {
	mu      sync.Mutex
	entries map[string]cachedTabLaunch
	pending map[string]*cachedTabLaunch
	gw      *gwstore.Service
}

func newManagedLaunchCache(gw *gwstore.Service) *managedLaunchCache {
	return &managedLaunchCache{pending: map[string]*cachedTabLaunch{}, entries: map[string]cachedTabLaunch{}, gw: gw}
}

func (c *managedLaunchCache) tabID(convID string) string {
	return "mainchat:" + convID
}

// A second registration for the same gateway tab immediately invalidates the first.
// Alternate between two bounded slots and retire only the losing registration.
func (c *managedLaunchCache) begin(id, cliID string) func(bool) {
	key := id + "|" + cliID
	next := new(cachedTabLaunch)
	c.mu.Lock()
	c.pending[key] = next
	c.mu.Unlock()
	return func(commit bool) {
		c.mu.Lock()
		if c.pending[key] != next {
			c.mu.Unlock()
			return
		}
		delete(c.pending, key)
		old := c.entries[key]
		if commit {
			if next.launch == nil {
				delete(c.entries, key)
			} else {
				c.entries[key] = *next
			}
		}
		c.mu.Unlock()
		if old.launch == next.launch {
			return
		}
		if commit {
			c.dispose(cliID, old)
		} else {
			c.dispose(cliID, *next)
		}
	}
}

func (c *managedLaunchCache) dispose(cliID string, e cachedTabLaunch) {
	if e.launch != nil && c.gw != nil {
		c.gw.ReleaseTab(cliID, e.tab, e.launch.Generation)
		c.gw.ReleaseAgent(cliID, e.tab)
	}
}

func (c *managedLaunchCache) acquireThirdParty(cliID, convID, modelRef, effort, restoredDir string, longContext *bool, contextTokens *float64) (*gwstore.TabLaunch, error) {
	if c == nil || c.gw == nil {
		return nil, errors.New("gateway service unavailable for thirdParty source")
	}
	key := convID + "|" + cliID
	c.mu.Lock()
	cur, ok := c.entries[key]
	pending := c.pending[key]
	if ok && cur.modelRef == modelRef && cur.effort == effort && boolPtrEqual(cur.longContext, longContext) && floatPtrEqual(cur.contextTokens, contextTokens) && cur.launch != nil {
		if pending != nil {
			*pending = cur
		}
		l := cur.launch
		c.mu.Unlock()
		return l, nil
	}
	tab := c.tabID(convID)
	alternate := "mainchat-switch:" + convID
	if (pending != nil && cur.tab == tab) || (!ok && restoredDir != "" && restoredDir == c.gw.AgentDir(cliID, alternate)) {
		tab = alternate
	}
	c.mu.Unlock()

	l, err := c.gw.CliLaunchForTabWithWindow(cliID, tab, modelRef, effort, longContext, contextTokens)
	if err != nil {
		return nil, err
	}
	if l == nil {
		return nil, errors.New("gateway is not ready or CLI endpoint unavailable for thirdParty source")
	}
	c.mu.Lock()
	next := cachedTabLaunch{tab: tab, modelRef: modelRef, effort: effort, longContext: cloneBoolPtr(longContext), contextTokens: cloneFloatPtr(contextTokens), launch: l}
	if pending != nil {
		if c.pending[key] != pending {
			c.mu.Unlock()
			c.dispose(cliID, next)
			return nil, errors.New("gateway selection expired")
		}
		*pending = next
	} else {
		c.entries[key] = next
	}
	c.mu.Unlock()
	if pending == nil && cur.launch != nil && cur.tab != tab {
		c.dispose(cliID, cur)
	}
	return l, nil
}

func (c *managedLaunchCache) releaseBackend(convID, cliID string) {
	if c == nil {
		return
	}
	key := convID + "|" + cliID
	c.mu.Lock()
	entry, pending := c.entries[key], c.pending[key]
	delete(c.entries, key)
	delete(c.pending, key)
	var candidate cachedTabLaunch
	if pending != nil {
		candidate = *pending
	}
	c.mu.Unlock()
	c.dispose(cliID, entry)
	if candidate.launch != entry.launch {
		c.dispose(cliID, candidate)
	}
}

func (c *managedLaunchCache) releaseConv(convID string) {
	if c == nil {
		return
	}
	prefix := convID + "|"
	var ids []string
	c.mu.Lock()
	for k := range c.entries {
		if strings.HasPrefix(k, prefix) {
			ids = append(ids, strings.TrimPrefix(k, prefix))
		}
	}
	c.mu.Unlock()
	for _, id := range ids {
		c.releaseBackend(convID, id)
	}
}

func (c *managedLaunchCache) leaveGateway(convID, cliID string) {
	if c == nil {
		return
	}
	c.mu.Lock()
	staged := c.pending[convID+"|"+cliID] != nil
	c.mu.Unlock()
	if !staged {
		c.releaseBackend(convID, cliID)
	}
}
