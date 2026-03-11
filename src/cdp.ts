import type { WebMCPTool } from './types.js'

let msgId = 1
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

export function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)

    ws.addEventListener('open', () => resolve(ws))
    ws.addEventListener('error', () => reject(new Error(`Failed to connect to CDP at ${url}`)))
    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          id?: number
          result?: unknown
          error?: { message: string }
        }
        if (msg.id !== undefined) {
          const p = pending.get(msg.id)
          if (p) {
            pending.delete(msg.id)
            if (msg.error) p.reject(new Error(msg.error.message))
            else p.resolve(msg.result)
          }
        }
      } catch {
        // ignore unparseable messages
      }
    })
  })
}

export async function getTabUrl(): Promise<string> {
  const resp = await fetch('http://localhost:9222/json')
  const tabs = (await resp.json()) as Array<{
    type: string
    webSocketDebuggerUrl: string
    url: string
  }>

  const targetUrl = process.env['TARGET_URL']
  let tab: (typeof tabs)[0] | undefined

  if (targetUrl) {
    tab = tabs.find(t => t.type === 'page' && t.url.includes(targetUrl))
    if (!tab) throw new Error(`No page tab found matching TARGET_URL="${targetUrl}"`)
  } else {
    tab = tabs.find(t => t.type === 'page')
    if (!tab) throw new Error('No page tab found at localhost:9222')
  }

  return tab.webSocketDebuggerUrl
}

export function evaluate<T>(ws: WebSocket, expression: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = msgId++
    pending.set(id, {
      resolve: (v) => {
        const r = v as {
          result: { value: unknown }
          exceptionDetails?: { exception?: { description?: string }; text: string }
        }
        if (r.exceptionDetails) {
          const desc = r.exceptionDetails.exception?.description ?? r.exceptionDetails.text
          reject(new Error(`CDP evaluate error: ${desc}`))
        } else {
          resolve(r.result.value as T)
        }
      },
      reject,
    })
    ws.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true },
      }),
    )
  })
}

export function getTools(ws: WebSocket): Promise<WebMCPTool[]> {
  const expr = `(async () => {
    const tools = await navigator.modelContext.getTools();
    return tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  })()`
  return evaluate<WebMCPTool[]>(ws, expr)
}

export function executeTool(ws: WebSocket, name: string, args: unknown): Promise<unknown> {
  const expr = `(async () => {
    const tools = await navigator.modelContext.getTools();
    const tool = tools.find(t => t.name === ${JSON.stringify(name)});
    if (!tool) throw new Error('Tool not found: ' + ${JSON.stringify(name)});
    return await tool.execute(${JSON.stringify(args)});
  })()`
  return evaluate<unknown>(ws, expr)
}
