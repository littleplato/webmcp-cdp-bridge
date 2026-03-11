# webmcp-cdp-bridge

A local bridge that exposes `navigator.modelContext` tools registered in a browser tab as MCP tools over stdio, so any MCP client (Claude Desktop, Claude Code, Cursor) can call them.

```
React app (navigator.modelContext)
        ↓
Chrome debug port (CDP / localhost:9222)
        ↓
bridge (Bun + TypeScript, MCP over stdio)
        ↓
Claude Desktop / Claude Code / Cursor
```

This has no dependencies as it uses Bun's native WebSocket and fetch.

## Prerequisites

### 1. Bun

```bash
curl -fsSL https://bun.sh/install | bash
```

### 2. Chrome with remote debugging enabled

```bash
/Applications/Google\ Chrome\ Beta.app/Contents/MacOS/Google\ Chrome\ Beta \
  --remote-debugging-port=9222 \
  --user-data-dir=/tmp/chrome-beta-debug
```

For Chrome Canary:

```bash
/Applications/Google\ Chrome\ Canary.app/Contents/MacOS/Google\ Chrome\ Canary \
  --remote-debugging-port=9222 \
  --user-data-dir=/tmp/chrome-canary-debug
```

### 3. A page that registers tools via `navigator.modelContext`

Navigate to your app in that Chrome window. The bridge connects to the first `page` tab it finds.

## Run manually (for testing)

```bash
bun src/index.ts
```

All logs go to stderr. MCP JSON-RPC is read from stdin and written to stdout.

Quick smoke test: pipe a `tools/list` message directly:

```bash
printf 'Content-Length: 62\r\n\r\n{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  | bun src/index.ts
```

You should see your tab's tools in the response on stdout, and CDP connection logs on stderr.

## Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "webmcp-bridge": {
      "command": "bun",
      "args": ["run", "/absolute/path/to/webmcp-cdp-bridge/src/index.ts"]
    }
  }
}
```

Restart Claude Desktop. The bridge starts automatically when Claude Desktop launches.

## Claude Code

```bash
claude mcp add webmcp-bridge -- bun run /absolute/path/to/webmcp-cdp-bridge/src/index.ts
```

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `TARGET_URL` | _(none)_ | If set, connects to the first page tab whose URL contains this string. Useful when multiple tabs are open. |

Example:

```bash
TARGET_URL=localhost:3000 bun src/index.ts
```

## How it works

1. On startup, the bridge fetches `http://localhost:9222/json` to find the first `page`-type tab and connects to its CDP WebSocket.
2. When the MCP client calls `tools/list`, the bridge evaluates `navigator.modelContext.getTools()` in the tab via `Runtime.evaluate` and returns the serialisable fields (`name`, `description`, `inputSchema`).
3. When the MCP client calls `tools/call`, the bridge evaluates `tool.execute(args)` in the tab and returns the result as an MCP text content block.
4. All MCP communication is Content-Length–framed JSON-RPC over stdio (no MCP SDK dependency).

## Project structure

```
src/
  index.ts   — entry point: connects to CDP, then starts MCP server
  cdp.ts     — Chrome DevTools Protocol helpers (connect, evaluate, getTools, executeTool)
  mcp.ts     — MCP stdio server (Content-Length framing, JSON-RPC dispatch)
  types.ts   — shared TypeScript types
```

## Known limitations

- Connects to the first open `page` tab. Use `TARGET_URL` if multiple tabs are open.
- Chrome must be running with `--remote-debugging-port=9222`, development only.
- Tools are re-fetched on every `tools/list` call (no caching), so dynamic tool changes are always reflected.
- Tool results must be JSON-serialisable.
