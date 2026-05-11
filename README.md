# management-tool-mcp

An MCP server that exposes [management-tool](https://github.com/Nadan444x/management-tool) as AI tools.

Plug it into Claude Code, Claude Desktop, Cursor, or any other MCP host. Then say things like:

> "Create a new project called Web App with key WEB."
> "Add a high-priority bug titled 'login button broken' to WEB."
> "Move all bugs in WEB to the active cycle."

…and the AI calls the tools for you.

## Tools available

| Tool | What it does |
|------|--------------|
| `list_projects` | All projects in your workspace |
| `create_project` | Create a project (name, key, color, description) |
| `list_issues` | All issues in your workspace |
| `get_issue` | Fetch one issue with comments + cycle |
| `create_issue` | New issue (title, project, priority, label, assignee, due date, points) |
| `update_issue` | Patch any field — status, priority, assignee, cycle, etc. |
| `delete_issue` | Permanently delete |
| `add_comment` | Post a comment |
| `list_comments` | All comments on an issue |
| `list_cycles` | All cycles, or filter by project |
| `create_cycle` | New cycle (project-scoped OR workspace-wide) |
| `get_cycle` | Full detail + issues + suggestions |
| `list_members` | Workspace members with roles |

## Setup

### 1. Run management-tool locally

```bash
git clone https://github.com/Nadan444x/management-tool.git
cd management-tool
cp .env.example .env  # set MONGO_ROOT_PASSWORD inside
docker compose up -d  # starts MongoDB on port 27018
npm install
npm run dev           # starts the app at http://localhost:3000
```

Sign up at http://localhost:3000, create a workspace, then go to **Settings → API tokens** and generate a token. Copy the `mgt_…` string.

### 2. Install the MCP server

```bash
npm install -g management-tool-mcp
```

Or use it without installing via `npx`:

```bash
npx management-tool-mcp
```

### 3. Add it to your MCP host config

**Claude Code** — add to `~/.claude/mcp.json` (or run `claude mcp add` and paste the snippet):

```json
{
  "mcpServers": {
    "management-tool": {
      "command": "npx",
      "args": ["-y", "management-tool-mcp"],
      "env": {
        "MGMT_API_URL": "http://localhost:3000",
        "MGMT_API_TOKEN": "mgt_paste_your_token_here"
      }
    }
  }
}
```

**Claude Desktop** — edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or the equivalent on your OS:

```json
{
  "mcpServers": {
    "management-tool": {
      "command": "npx",
      "args": ["-y", "management-tool-mcp"],
      "env": {
        "MGMT_API_URL": "http://localhost:3000",
        "MGMT_API_TOKEN": "mgt_paste_your_token_here"
      }
    }
  }
}
```

Restart your MCP host. The tools should appear automatically.

## Env vars

| Var | Required | Default | What |
|-----|----------|---------|------|
| `MGMT_API_TOKEN` | yes | — | Personal access token from Settings → API tokens |
| `MGMT_API_URL` | no | `http://localhost:3000` | Base URL of your running management-tool instance |

## Security notes

- Tokens are user-scoped and act with the issuer's workspace role. Anyone with the token has the same permissions you have.
- Tokens are hashed (sha256) on the server side — losing one means you revoke it from Settings, generate a new one, update your config.
- Each token has a `mgt_xxxxxxxx` prefix that's visible in the UI to help you identify which is which.

## License

MIT
