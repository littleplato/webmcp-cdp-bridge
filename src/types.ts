export interface WebMCPTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface MCPMessage {
  jsonrpc: '2.0'
  id?: number | string | null
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}
