import { connect, getTabUrl } from './cdp.js'
import { startMCP } from './mcp.js'

async function main() {
  process.stderr.write('[bridge] Fetching tab list from localhost:9222...\n')

  let wsUrl: string
  try {
    wsUrl = await getTabUrl()
  } catch (e) {
    process.stderr.write(`[bridge] ERROR: ${(e as Error).message}\n`)
    process.stderr.write('[bridge] Make sure Chrome is running with --remote-debugging-port=9222\n')
    process.exit(1)
  }

  process.stderr.write(`[bridge] Connecting to tab: ${wsUrl}\n`)

  let ws: Awaited<ReturnType<typeof connect>>
  try {
    ws = await connect(wsUrl)
  } catch (e) {
    process.stderr.write(`[bridge] ERROR: Failed to connect to CDP: ${(e as Error).message}\n`)
    process.exit(1)
  }

  process.stderr.write('[bridge] Connected to Chrome DevTools Protocol\n')

  ws.addEventListener('close', () => {
    process.stderr.write('[bridge] CDP connection closed, exiting\n')
    process.exit(0)
  })

  ws.addEventListener('error', () => {
    process.stderr.write('[bridge] CDP WebSocket error\n')
    process.exit(1)
  })

  await startMCP(ws)
}

main()
