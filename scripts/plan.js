// Schedule entry — plan phase only (brainstorm + content), saves plans/{date}_{slug}.json.
// Review/edit the file, then `npm run render -- <file>`.
import 'dotenv/config'
import { runPlan } from '../src/run-pipeline.js'
import { appendLog } from '../src/lib/logger.js'

runPlan()
  .then(file => console.log(file ? `Plan saved: ${file}` : 'Skipped by market check — no plan saved'))
  .catch(err => {
    appendLog({ step: 'fatal', status: 'error', error: err.message, timestamp: new Date().toISOString() })
    console.error(err)
    process.exit(1)
  })
