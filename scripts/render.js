// Render phase — draw a saved plan file (images, PDFs, Drive, history, Telegram).
// Usage: npm run render -- plans/2026-12-07_some-set.json
import 'dotenv/config'
import { runRender } from '../src/run-pipeline.js'
import { appendLog } from '../src/lib/logger.js'

const file = process.argv[2]
if (!file) {
  console.error('Usage: npm run render -- <plan-file.json>')
  process.exit(1)
}

runRender(file).catch(err => {
  appendLog({ step: 'fatal', status: 'error', error: err.message, timestamp: new Date().toISOString() })
  console.error(err)
  process.exit(1)
})
