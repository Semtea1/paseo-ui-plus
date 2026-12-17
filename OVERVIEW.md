# Paseo UI Plus

Three UI enhancements for Paseo, in one plugin:

1. **Agent Status panel in the Explorer (right) sidebar.** Two sections. Context: every live agent's model, status, a segmented context-window bar (cached / system / tools / free) and token counts, refreshed every 20 s. MCP: servers live agents have actually used (derived from their timelines' `mcp__<server>__<tool>` calls) with per-agent call counts, last use and failures. A Probe section spawns a known stdio server (MCP Switchboard entries, Plannotator Inbox) for a one-shot `tools/list` health check.

2. **Images in user messages.** The host drops `images` both from timeline rows and from the items it feeds transformers, so pasted screenshots vanish from chat history and no transformer can see them. This plugin claims every user message and looks its images up from the daemon's persisted timeline by messageId (server RPC), then renders thumbnails (allowlisted image types, 10 MB cap) with tap-to-preview. Text-only messages render as plain text.

3. **Run buttons on shell code blocks, plus math-safe assistant replies.** Assistant replies that contain fenced shell blocks are claimed and rendered with the host Markdown component for prose plus a code card with Copy and Run. Run creates a terminal in the agent's workspace (PowerShell by default, Git Bash for unix-flavored commands) and opens its tab. Replies whose prose contains LaTeX math are claimed for the same reason, so the host Markdown component renders them with KaTeX instead of another plugin's parser passing `$...$` through as literal text.

## How it works

- Timeline transformers claim only the message shapes above; everything else keeps its existing renderer (beautiful-chat included). Because the host picks the first claimer in `serverId/pluginId` alphabetical order, `agent-ui-plus` claims before `beautiful-chat`.
- The MCP popover scans live agents' timelines through the Paseo SDK; it never reads other plugins' state except the documented MCP Switchboard settings folder, read-only, to offer probe targets.
- Image reads go through one RPC with an extension allowlist and a 10 MB cap.

## Setup

- Paseo 0.19.1 or later, plugins enabled.
- No configuration. The MCP line appears in the sidebar footer; image and run-button rendering applies to new and reloaded messages immediately.
