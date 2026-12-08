import { brainstorm, sanitizeListingClaims } from './steps/brainstorm.js'
import { generateContent } from './steps/generate-content.js'
import { generatePages } from './steps/generate-pages.js'
import { generateMarketingSlides } from './steps/generate-marketing-slides.js'
import { convertPdfs } from './steps/convert-pdf.js'
import { uploadDrive, checkGoogleToken } from './steps/upload-drive.js'
import { notifyTelegram, notifySkip } from './steps/notify-telegram.js'
import { marketCheck, resolveMarketCheckMode } from './steps/market-check.js'
import { readTopicHistory, saveTopicEntry } from './steps/topic-history.js'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { appendLog } from './lib/logger.js'
import { slugify } from './lib/slugify.js'
import { getPackageType } from './lib/package-type.js'
import { costSummary } from './lib/cost-tracker.js'
import { addReviewNote, reviewNotes, buildReviewMessage } from './lib/review-notes.js'
import { pageRenderer, isHybridOnly } from './config/renderer.js'

/**
 * Full daily pipeline: history → brainstorm → content → images (+ marketing) →
 * PDFs → Drive upload → history save → Telegram notify. Each step appends a
 * structured log line. Marketing slides and the Telegram notification are
 * non-essential and degrade gracefully; any other step failure aborts the run (and the CI opens a failure issue).
 * A `cost` log line (estimated API spend per step) is written at the end of
 * every run, including failed ones, so partial spend is still visible.
 */
export async function runPipeline() {
  try {
    const planned = await planPhase()
    if (planned.skipped) return
    await renderPhase(planned)
  } finally {
    appendLog({ step: 'cost', ...costSummary() })
  }
}

const PLANS_DIR = 'plans'

/**
 * Plan phase only (schedule entry): history → market check → brainstorm →
 * content, then saves `plans/{date}_{slug}.json` for a human to review/edit
 * and tells Telegram. No image spend, no Drive/Supabase writes.
 * Returns the saved file path, or null when the market check skipped the day.
 */
export async function runPlan() {
  try {
    const planned = await planPhase()
    if (planned.skipped) return null
    mkdirSync(PLANS_DIR, { recursive: true })
    const file = `${PLANS_DIR}/${planned.runDate}_${slugify(planned.plan.setTitle, 60)}.json`
    writeFileSync(file, JSON.stringify(planned, null, 2))
    appendLog({ step: 'plan_saved', status: 'ok', file })
    try {
      await notifySkip(`📝 Worksheet plan ready: ${planned.plan.setTitle}\n${planned.plan.pages.length} pages · ${planned.packageType}\nEdit ${file}, then run: npm run render -- ${file}`)
    } catch (err) {
      console.warn(`Telegram plan notice failed — continuing: ${err.message}`)
    }
    return file
  } finally {
    appendLog({ step: 'cost', ...costSummary() })
  }
}

/** Render phase only: draw a saved (possibly hand-edited) plan file and publish it. */
export async function runRender(file) {
  try {
    const planned = JSON.parse(readFileSync(file, 'utf8'))
    if (!planned?.plan?.pages?.length || !planned.runDate) throw new Error(`${file} is not a plan file (needs plan.pages and runDate)`)
    const missing = planned.plan.pages
      .filter(p => p.type === 'worksheet' || p.type === 'activity')
      .filter(p => !p.content?.questions?.length)
      .map(p => p.pageNum)
    if (missing.length) throw new Error(`pages without questions: ${missing.join(', ')}`)
    await renderPhase(planned)
  } finally {
    appendLog({ step: 'cost', ...costSummary() })
  }
}

async function planPhase() {
  const runDate = new Date().toISOString().split('T')[0]
  const start = Date.now()
  const packageType = getPackageType()
  appendLog({ step: 'start', status: 'ok', packageType, pageRenderer: pageRenderer() })
  if (isHybridOnly()) console.log('PAGE_RENDERER=hybrid-only: zero-OpenAI run (Groq + FLUX + code-rendered pages; OPENAI_API_KEY not needed)')

  const history = await readTopicHistory()
  appendLog({ step: 'load_history', status: 'ok', count: history.length })

  const marketCheckMode = resolveMarketCheckMode()
  if (marketCheckMode !== 'off') {
    const decision = await marketCheck({ date: runDate, packageType, history }, { mode: marketCheckMode })
    appendLog({ step: 'market_check', status: decision.generate ? 'ok' : 'skip', mode: decision.mode, tokens: decision.tokens, checked: decision.checked, reason: decision.reason, evidence: decision.evidence })
    if (!decision.generate) {
      // Non-essential: a failed notification must not fail a deliberately skipped run.
      try {
        await notifySkip(`⏭️ Skipped today's worksheet (market check)\n${decision.reason}${decision.evidence.length ? `\n\n${decision.evidence.map(e => `• ${e}`).join('\n')}` : ''}`)
      } catch (err) {
        console.warn(`Telegram skip notice failed — continuing: ${err.message}`)
      }
      appendLog({ step: 'done', status: 'skipped', durationMs: Date.now() - start })
      return { skipped: true }
    }
  }

  const currentMonth = new Date().toLocaleString('en-US', { month: 'long' })
  const plan = await brainstorm(
    process.env.GRADE_LEVEL || null,
    parseInt(process.env.MAX_PAGES_PER_SET ?? '30', 10),
    history,
    packageType,
    currentMonth,
  )
  appendLog({ step: 'brainstorm', status: 'ok', topic: plan.setTitle, pageCount: plan.pageCount, packageType })

  const planWithContent = await generateContent(plan)
  // The listing was written before the pages had content: drop codes/features the set lacks.
  // planWithContent shares plan.tptListing, so the uploaded tpt-listing.txt gets the fix.
  for (const r of sanitizeListingClaims(planWithContent)) addReviewNote('listing', r)
  // generateContent throws if Groq returns nothing; a partial result is reported here.
  const contentPages = planWithContent.pages.filter(p => p.type === 'worksheet' || p.type === 'activity')
  // A hybrid colouring page (activity_art) has content but no questions.
  const withContent = contentPages.filter(p => p.content?.questions?.length || p.content?.layout === 'activity_art').length
  if (withContent < contentPages.length) {
    addReviewNote('fallback', `${contentPages.length - withContent} of ${contentPages.length} worksheet/activity pages have no questions`)
  }
  appendLog({
    step: 'generate_content',
    status: withContent === contentPages.length ? 'ok' : 'warn',
    pagesWithContent: withContent,
    contentPages: contentPages.length,
  })

  return { plan: planWithContent, runDate, packageType }
}

async function renderPhase({ plan: planWithContent, runDate }) {
  const start = Date.now()
  const plan = planWithContent
  await checkGoogleToken()
  appendLog({ step: 'check_google_token', status: 'ok' })

  const [pages, marketingSlides] = await Promise.all([
    generatePages(planWithContent),
    generateMarketingSlides(planWithContent).catch(err => {
      console.warn(`Marketing slides failed — continuing without them: ${err.message}`)
      addReviewNote('fallback', `Marketing slides failed (${err.message}) — none uploaded`)
      appendLog({ step: 'generate_marketing_slides', status: 'warn', error: err.message })
      return []
    }),
  ])
  appendLog({ step: 'generate_images', status: 'ok', generated: pages.length, marketingSlides: marketingSlides.length })

  const { combinedPdfBuffer, colorCombinedPdfBuffer, previewPdfBuffer } = await convertPdfs(pages)
  appendLog({ step: 'convert_pdf', status: 'ok' })

  const folder = await uploadDrive(plan, pages, combinedPdfBuffer, colorCombinedPdfBuffer, previewPdfBuffer, runDate, marketingSlides)
  appendLog({ step: 'upload_drive', status: 'ok', folderLink: folder.link })

  await saveTopicEntry({
    setTitle: plan.setTitle,
    subject: plan.subject,
    gradeLevel: plan.gradeLevel,
    keywords: plan.tptListing?.keywords ?? [],
    date: runDate,
    folderId: folder.folderId,
  })
  appendLog({ step: 'save_history', status: 'ok' })

  // Non-essential: the set is already uploaded and saved, so a notification
  // failure (e.g. a network timeout to Telegram) must not fail the run.
  const notes = reviewNotes()
  appendLog({ step: 'review', count: notes.length, notes })
  const cost = costSummary()
  const reviewText = buildReviewMessage(plan.setTitle, notes, cost.totalUsd, undefined, {
    hybridOnly: isHybridOnly() ? { openaiCalls: cost.openaiCalls, openaiUsd: cost.openaiUsd } : null,
  })
  try {
    await notifyTelegram(plan, pages[0].buffer, folder.link, reviewText)
    appendLog({ step: 'telegram', status: 'ok' })
  } catch (err) {
    console.warn(`Telegram notification failed — continuing: ${err.message}`)
    appendLog({ step: 'telegram', status: 'warn', error: err.cause?.code ?? err.message })
  }

  appendLog({ step: 'done', status: 'ok', durationMs: Date.now() - start })
}
