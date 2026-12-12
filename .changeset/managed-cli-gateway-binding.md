---
'@nomi-ai/desktop-go': patch
'@nomi-ai/ai-chat': patch
---

fix(chat): Preserve active CLI sessions and gateway credentials when a switch fails, isolate MCP access by backend, and keep sessions that cannot safely resume alive during idle cleanup. Apply reasoning effort changes and show Claude and Codex retries and turn errors.
