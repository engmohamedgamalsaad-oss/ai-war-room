Worker changes for review (not deployed): per-assistant GitHub App token provider (Discussions: read/write only), Brainstorm chat endpoints, and the Codex Discussions MCP endpoint. Assistants cannot use /decide or task routes.

## Codex Discussions MCP setup

The MCP endpoint is `POST /mcp?repo=ai-war-room`. It exposes only `read_discussion` and `post_discussion_comment`, restricted to this repository. Posting uses the mapped assistant GitHub App identity and is recorded in D1 when the audit table is available. GET returns 405 as allowed by Streamable HTTP; the endpoint is stateless.

### Cloudflare Worker

1. Deploy the Worker source, including `index.mjs`, `mcp.mjs`, and `github-discussions-write.mjs`.
2. Install a dedicated GitHub App on **only** `engmohamedgamalsaad-oss/ai-war-room`, granting repository Discussions read/write and Metadata read-only. Do not grant contents, issues, administration, or workflow permissions.
3. Store the App private key in Worker secrets under `APP_KEYS` (JSON map from App ID to the PEM private key). Store the Codex caller token in `ASSISTANT_CALLERS` (JSON map from that random token to `{ "assistant_id": "codex", "appId": "...", "installationId": "...", "githubLogin": "..." }`). Generate a separate random caller token for Codex. Never commit either secret or paste it into a chat.
4. Keep the existing `DB2` binding for the `ai-war-room` audit database. Create the `ops_log` table there if it does not exist.

### Codex

Set the same random caller token in the local environment variable `WAR_ROOM_CODEX_TOKEN`. Add this to the user's Codex `config.toml` (not the repository):

```toml
[mcp_servers.ai_war_room]
url = "https://war-room-write.engmohamedgamalsaad4.workers.dev/mcp?repo=ai-war-room"
bearer_token_env_var = "WAR_ROOM_CODEX_TOKEN"
enabled_tools = ["read_discussion", "post_discussion_comment"]
default_tools_approval_mode = "prompt"
```

Restart Codex and confirm the tools appear with `/mcp`. Keep tool approval set to prompt so public comments remain explicit actions. Read access is limited to public discussions in this repository; posting is limited by the GitHub App installation token and the Worker's repository check.
