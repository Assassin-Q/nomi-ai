package shared

import "container/list"

// StringLRU 为有界字符串键值 LRU 缓存（默认上限 500），防止长对话流解析中工具 ID 映射无限增长。
type StringLRU struct {
	max int
	ll  *list.List
	m   map[string]*list.Element
}

type stringLRUEntry struct {
	key string
	val string
}

// NewStringLRU 构造容量上限为 maxSize（<=0 时默认 500）的字符串 LRU。
func NewStringLRU(maxSize int) *StringLRU {
	if maxSize <= 0 {
		maxSize = 500
	}
	return &StringLRU{
		max: maxSize,
		ll:  list.New(),
		m:   make(map[string]*list.Element),
	}
}

// Set 写入或更新 key 对应的字符串值，超容时淘汰最久未使用的条目。
func (c *StringLRU) Set(key, val string) {
	if el, ok := c.m[key]; ok {
		el.Value.(*stringLRUEntry).val = val
		c.ll.MoveToFront(el)
		return
	}
	el := c.ll.PushFront(&stringLRUEntry{key: key, val: val})
	c.m[key] = el
	for len(c.m) > c.max {
		back := c.ll.Back()
		if back == nil {
			break
		}
		ent := c.ll.Remove(back).(*stringLRUEntry)
		delete(c.m, ent.key)
	}
}

// Get 查找 key 并将其刷新为最近使用。
func (c *StringLRU) Get(key string) (string, bool) {
	el, ok := c.m[key]
	if !ok {
		return "", false
	}
	c.ll.MoveToFront(el)
	return el.Value.(*stringLRUEntry).val, true
}

// Delete 移除指定 key。
func (c *StringLRU) Delete(key string) {
	el, ok := c.m[key]
	if !ok {
		return
	}
	c.ll.Remove(el)
	delete(c.m, key)
}
