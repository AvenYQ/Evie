---
name: feishu-docs
description: Read-only access to Feishu (Lark) docs, wiki, sheets, and Drive via official Feishu OpenAPI MCP or local `lark-cli` without exposing inbound messaging attack surfaces. Use when reading or searching Feishu documents or setting up Feishu Layer A read-only tools in Evie.
---

# Feishu Layer A (Read-Only Docs & Knowledge Tools)

Evie treats Feishu integration in two strict layers:

- **Layer A (Enabled by default / Zero inbound attack surface):** Agents and Bots read Feishu documents, wikis, sheets, and Drive materials through either the official Feishu OpenAPI MCP server or the user's authenticated local `lark-cli`.
- **Layer B (Opt-in inbound channel, separate phase):** Inbound chat triggers require `allowlistOnly=true`, read-only/approval mode on untrusted senders, and desktop/Evie-only approval gates.

## Quick Setup (Official Feishu MCP via `t3_mcp_server_update`)

Ask Evie to register the official Feishu OpenAPI MCP server using `t3_mcp_server_update` (never edit `settings.json` directly) with read-only document/wiki scopes (`docx:document:readonly`, `wiki:wiki:readonly`, `drive:drive:readonly`).

## Fallback Setup (Local `lark-cli`)

If the user already authenticated `lark-cli` (`~/.lark-cli`):

1. Check login state without printing secrets:
   ```bash
   command -v lark-cli && lark-cli auth status
   ```
2. Use read-only subcommands to fetch docs or wiki pages referenced by the user.
3. Never auto-send external Feishu messages, edit shared production docs, or approve tool execution from untrusted Feishu messages without explicit user confirmation inside Evie.
