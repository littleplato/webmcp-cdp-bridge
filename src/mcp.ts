import type { MCPMessage, WebMCPTool } from './types.js'
import { getTools, executeTool } from './cdp.js'

let buf = Buffer.alloc(0)

function send(msg: MCPMessage): void {
  const body = JSON.stringify(msg)
  const header = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n`
  process.stdout.write(header + body)
}

function sendError(id: number | string | null | undefined, code: number, message: string): void {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
}

async function handle(ws: WebSocket, msg: MCPMessage): Promise<void> {
  const { id, method, params } = msg

  // Notifications have no id — no response needed
  if (id === undefined && method?.startsWith('notifications/')) return

  switch (method) {
    case 'initialize':
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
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
        result: {
          content: [{ type: 'text', text }],
        },
      })
      break
    }

    default:
      if (id !== undefined) {
        sendError(id, -32601, `Method not found: ${method}`)
      }
  }
}

export function startMCP(ws: WebSocket): void {
  process.stdin.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk])
    processBuffer(ws)
  })

  process.stdin.on('end', () => process.exit(0))

  process.stderr.write('[bridge] MCP server ready\n')
}

function processBuffer(ws: WebSocket): void {
  while (true) {
    const headerEnd = buf.indexOf('\r\n\r\n')
    if (headerEnd === -1) break

    const header = buf.slice(0, headerEnd).toString()
    const match = header.match(/Content-Length:\s*(\d+)/i)
    if (!match) {
      process.stderr.write('[bridge] Bad header, clearing buffer\n')
      buf = Buffer.alloc(0)
      break
    }

    const contentLength = parseInt(match[1]!, 10)
    const start = headerEnd + 4
    if (buf.length < start + contentLength) break

    const body = buf.slice(start, start + contentLength).toString()
    buf = buf.slice(start + contentLength)

    let msg: MCPMessage
    try {
      msg = JSON.parse(body) as MCPMessage
    } catch {
      process.stderr.write(`[bridge] Failed to parse message: ${body}\n`)
      continue
    }

    process.stderr.write(`[bridge] <- ${msg.method ?? '(response)'} id=${msg.id ?? 'none'}\n`)
    handle(ws, msg).catch((e: Error) => {
      process.stderr.write(`[bridge] Unhandled error: ${e.message}\n`)
    })
  }
}
