import type { MCPMessage, WebMCPTool } from './types.js'
import { getTools, executeTool } from './cdp.js'

function send(msg: MCPMessage): void {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

function sendError(id: number | string | null | undefined, code: number, message: string): void {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
}

async function handle(ws: WebSocket, msg: MCPMessage): Promise<void> {
  const { id, method, params } = msg

  // Notifications have no id - no response needed
  if (id === undefined && method?.startsWith('notifications/')) return

  switch (method) {
    case 'initialize':
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-11-25',
          serverInfo: { name: 'webmcp-cdp-bridge', version: '0.1.0' },
          capabilities: { tools: {} },
        },
      })
      break

    case 'tools/list': {
      let tools: WebMCPTool[]
      try {
        tools = await getTools(ws)
      } catch (e) {
        sendError(id, -32603, `Failed to get tools: ${(e as Error).message}`)
        return
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          tools: tools.map(t => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        },
      })
      break
    }

    case 'tools/call': {
      const name = params?.['name'] as string | undefined
      const args = params?.['arguments'] ?? {}

      if (!name) {
        sendError(id, -32602, 'Missing tool name')
        return
      }

      let result: unknown
      try {
        result = await executeTool(ws, name, args)
      } catch (e) {
        sendError(id, -32603, `Tool execution failed: ${(e as Error).message}`)
        return
      }

      const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2)
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text }] },
      })
      break
    }

    default:
      if (id !== undefined) {
        sendError(id, -32601, `Method not found: ${method}`)
      }
  }
}

export async function startMCP(ws: WebSocket): Promise<void> {
  process.stderr.write('[bridge] MCP server ready\n')

  const decoder = new TextDecoder()
  let remainder = ''

  for await (const chunk of Bun.stdin.stream()) {
    remainder += decoder.decode(chunk)
    const lines = remainder.split('\n')
    remainder = lines.pop()! // keep any incomplete trailing line

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue

      let msg: MCPMessage
      try {
        msg = JSON.parse(trimmed) as MCPMessage
      } catch {
        process.stderr.write(`[bridge] Failed to parse: ${trimmed}\n`)
        continue
      }

      process.stderr.write(`[bridge] <- ${msg.method ?? '(response)'} id=${msg.id ?? 'none'}\n`)
      handle(ws, msg).catch((e: Error) => {
        process.stderr.write(`[bridge] Error handling message: ${e.message}\n`)
      })
    }
  }

  process.exit(0)
}
