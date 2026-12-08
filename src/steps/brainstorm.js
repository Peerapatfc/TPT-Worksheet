import { resolveBrainstormProvider } from '../lib/brainstorm-provider.js'
import { withRetry, isToolUseFailed } from '../llm/with-retry.js'
import { recordUsage } from '../lib/cost-tracker.js'
import { noteModelFallback } from '../lib/review-notes.js'
import { PAGE_RANGES } from '../config/constants.js'
import { TPT_SUBJECT_AREAS, TPT_TAGS } from '../config/tpt-taxonomy.js'
import { worksheetPlanTool } from './schema/worksheet-plan.js'
import { isHybridOnly } from '../config/renderer.js'
import { aboveGradeConcepts } from '../lib/grade-guard.js'

/**
 * Largest even worksheet count N that keeps total pages (1 + N + ceil(N/2))
 * within `pageMax`. Extracted for unit testing.
 * @param {number} pageMax
 * @returns {number}
 */
export function largestEvenN(pageMax) {
  const n = Math.floor((pageMax - 1) / 1.5)
  return n % 2 === 0 ? n : n - 1
}

/**
 * Rebuild the answer-key pages deterministically instead of trusting the model's
 * count: keep every non-answer-key page in order, append ceil(N/2) answer keys
 * that each cover 2 consecutive content pages, and renumber pageNum 1..n.
 * Mutates and returns the plan. Pure (no IO) — exported for unit testing.
 */
export function normalizeAnswerKeys(plan) {
  if (!Array.isArray(plan?.pages)) return plan
  const pages = plan.pages.filter(p => p.type !== 'answer_key')
  pages.forEach((p, i) => { p.pageNum = i + 1 })
  const contentPages = pages.filter(p => p.type === 'worksheet' || p.type === 'activity')
  for (let i = 0; i < contentPages.length; i += 2) {
    const sourcePageNums = contentPages.slice(i, i + 2).map(p => p.pageNum)
    pages.push({
      pageNum: pages.length + 1,
      type: 'answer_key',
      filename: `answer_key_page_${i / 2 + 1}`,
      imagePrompt: `Answer key for pages ${sourcePageNums.join(' & ')}`,
      sourcePageNums,
      content: null,
    })
  }
  plan.pages = pages
  return plan
}

const STANDARDS_PATTERNS = {
  CCSS: /\b(CCSS|Common[\s-]Core)\b/i,
  NGSS: /\b(NGSS|Next Generation Science Standards)\b/i,
}

// "Aligned to common education standards" / "standards aligned" names no framework,
// so plan.educationStandards codes can never back it — drop it. Sentences that do
// name CCSS/NGSS are judged by STANDARDS_PATTERNS instead.
const VAGUE_STANDARDS = /\b(aligned|alignment|correlated)\s+(to|with)\b[^.!?]*\bstandards?\b|\bstandards?[\s-]aligned\b/i
const ANY_FRAMEWORK = /\b(CCSS|Common[\s-]Core|NGSS|Next Generation Science Standards)\b/i

/**
 * Remove CCSS/NGSS alignment claims the plan can't back up. A framework may only
 * be mentioned if plan.educationStandards names it with at least one code — the
 * model sometimes writes "Aligned to Common Core" for e.g. Health. Strips the
 * offending description sentences, title words, and keywords.
 * Mutates and returns the plan. Pure (no IO) — exported for unit testing.
 */
export function sanitizeStandardsClaims(plan) {
  const listing = plan?.tptListing
  if (!listing) return plan
  const backed = plan.educationStandards?.codes?.length ? plan.educationStandards.framework : null
  const unbacked = Object.entries(STANDARDS_PATTERNS).filter(([fw]) => fw !== backed).map(([, re]) => re)
  const claims = (text) => unbacked.some(re => re.test(text ?? '')) || (VAGUE_STANDARDS.test(text ?? '') && !ANY_FRAMEWORK.test(text ?? ''))

  if (claims(listing.description)) {
    listing.description = listing.description
      .split(/(?<=[.!?])\s+/)
      .filter(sentence => !claims(sentence))
      .join(' ')
  }
  if (claims(listing.title)) {
    listing.title = unbacked
      .reduce((t, re) => t.replace(new RegExp(re.source, 'gi'), ''), listing.title)
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+\|/g, ' |')
      .replace(/\|\s*(?=\||$)/g, '') // drop segments left empty
      .trim()
  }
  if (Array.isArray(listing.keywords)) listing.keywords = listing.keywords.filter(k => !claims(k))
  return plan
}

// Standard codes as they appear in listing text: CCSS math (4.NF.A.1, K.CC.4),
// CCSS ELA (RL.3.1, W.2.3) — optionally with their CCSS.… prefix — and NGSS (3-LS1-1).
const STANDARD_CODE = /(?<![\w.-])(?:(?:CCSS\.MATH\.CONTENT\.)?(?:K|\d{1,2})\.[A-Z]{1,4}\.(?:[A-Z]\.)?\d{1,2}[a-z]?|(?:CCSS\.ELA-LITERACY\.)?(?:RL|RI|RF|W|SL|L)\.(?:K|\d{1,2})\.\d{1,2}[a-z]?|(?:K|\d|MS|HS)-(?:PS|LS|ESS|ETS)\d-\d{1,2})(?![\w-])/g
const codeKey = (c) => String(c).toUpperCase().replace(/^CCSS\.(?:MATH\.CONTENT|ELA-LITERACY)\./, '').replace(/^(\w+\.[A-Z]+)\.[A-Z]\./, '$1.')

// Features a listing may only claim when a content page has them. Keep this short
// and explicit: each one was claimed by a real listing whose set had none.
export const LISTING_FEATURES = [
  ['number line', /\bnumber[\s-]lines?\b/i],
  ['word problem', /\bword[\s-]problems?\b/i],
  ['puzzle', /\bpuzzles?\b/i],
  ['crossword', /\bcrosswords?\b/i],
  ['word search', /\bword[\s-]?search(?:es)?\b/i],
  ['maze', /\bmazes?\b/i],
  ['coloring', /\bcolou?ring\b/i],
  ['cut and paste', /\bcut[\s-]*(?:and|&|n)[\s-]*paste\b/i],
  ['task cards', /\btask[\s-]cards?\b/i],
  ['labeling', /\blabel(?:l)?ing\b/i],
  ['graph creation', /\btable[\s-]to[\s-]graph\b|\bgraph[\s-]?(?:creation|making|building)\b|\b(?:create|make|draw|build)(?:s|ing)?\s+(?:a|an|their\s+own|your\s+own)?\s*(?:bar\s+|picture\s+)?graphs?\b/i],
]

// gpt-oss writes "no‑prep", "answer‑key" with U+2010/2011/2012 hyphens; every count
// and feature pattern here expects an ASCII hyphen, so listing text is normalised first.
const plainHyphens = (t) => (typeof t === 'string' ? t.replace(/[\u2010\u2011\u2012]/g, '-') : t)

/** Text that shows what a content page actually has: filename, title, layout and content. */
function pageEvidence(plan) {
  return (plan.pages ?? [])
    .filter(p => p.type === 'worksheet' || p.type === 'activity')
    .map(p => {
      const layout = p.content?.layout === 'activity_art' ? 'coloring page' : (p.content?.layout ?? '')
      return [String(p.filename ?? '').replace(/[-_]+/g, ' '), p.content?.title ?? '', layout, JSON.stringify(p.content ?? {})].join(' ')
    })
    .join('\n')
}

const DANGLING = /\b(?:to|covers?|includes?|including|standards?|codes?|CCSS|NGSS|with|for|and)\W*$/i

/** Remove unlisted codes from one piece of text and tidy the list punctuation left behind. */
function stripCodes(text, isBacked) {
  let changed = false
  const out = text.replace(new RegExp(String.raw`(\s*(?:,|\band\b|&|\/|\bor\b)\s*)?(${STANDARD_CODE.source})`, 'g'), (m, sep, code) => {
    if (isBacked(code)) return m
    changed = true
    return ''
  })
  if (!changed) return { text, changed }
  return {
    changed,
    text: out
      .replace(/\(\s*(?:,|and|&|\/|or)\s*/g, '(')
      .replace(/\s*\(\s*\)/g, '')
      .replace(/\s+[,;]\s*/g, ' ')
      .replace(/(\b(?:to|covers?|standards?|codes?|CCSS|NGSS))\s*[,:]\s*(?=[.!?]|$)/gi, '$1')
      .replace(/\s+([.!?,;:)])/g, '$1')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
  }
}

/**
 * Drop listing claims the finished set cannot back: (a) standard codes not in
 * plan.educationStandards.codes; (b) LISTING_FEATURES no content page's
 * filename/title/layout/content mentions. Description sentences/bullets that
 * claim a missing feature are removed (a sentence left with < 3 words after its
 * codes are stripped goes too), keywords naming either are dropped. The
 * description is never emptied: if nothing would remain it is kept as is.
 * Run after content generation (pages need their content). Mutates the plan;
 * returns what was removed (for the review summary). Pure otherwise.
 */
export function sanitizeListingClaims(plan) {
  const listing = plan?.tptListing
  if (!listing || !Array.isArray(plan.pages) || !plan.pages.length) return []
  const removed = []
  listing.description = plainHyphens(listing.description)
  if (Array.isArray(listing.keywords)) listing.keywords = listing.keywords.map(plainHyphens)
  const backedKeys = new Set((plan.educationStandards?.codes ?? []).map(codeKey))
  const isBacked = (code) => backedKeys.has(codeKey(code))
  const evidence = pageEvidence(plan)
  const missing = LISTING_FEATURES.filter(([, re]) => !re.test(evidence))
  const claimsMissing = (t) => missing.find(([, re]) => re.test(t))?.[0] ?? null

  if (typeof listing.description === 'string' && listing.description.trim()) {
    const lines = listing.description.split('\n').map(line => {
      const kept = []
      for (const sentence of line.split(/(?<=[.!?])\s+/)) {
        const feature = claimsMissing(sentence)
        if (feature) { removed.push(`"${sentence.trim()}" (no ${feature} page)`); continue }
        const { text, changed } = stripCodes(sentence, isBacked)
        if (changed) {
          removed.push(`standard code(s) not in the plan from "${sentence.trim()}"`)
          // "Also covers 3-LS1-1." → "Also covers." says nothing: drop a sentence left dangling.
          const words = text.replace(/^[\s•*\-–]+/, '').split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w))
          if (words.length < 2 || DANGLING.test(text)) continue
        }
        kept.push(text)
      }
      return { line, text: kept.join(' ') }
    })
    const next = lines
      .filter(({ line, text }) => !line.trim() || text.replace(/^[\s•*\-–]+/, '').trim())
      .map(({ line, text }) => (line.trim() ? text : line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (/[A-Za-z]/.test(next)) listing.description = next
    else removed.push('(description kept: every sentence over-claimed — rewrite it by hand)')
  }
  if (Array.isArray(listing.keywords)) {
    listing.keywords = listing.keywords.filter(k => {
      const feature = claimsMissing(k)
      const codes = [...String(k).matchAll(STANDARD_CODE)].map(m => m[0]).filter(c => !isBacked(c))
      if (feature || codes.length) removed.push(`keyword "${k}"`)
      return !feature && !codes.length
    })
  }
  return removed
}

/**
 * Make the numbers in the listing description match the plan. The model writes
 * the description before the pages are final (it once wrote "This 16-page set
 * includes 10 worksheets" for an 18-page, 11-worksheet set), so overwrite any
 * "N-page" / "N pages" and "N [no-prep] worksheets/activity pages" with the real
 * counts. Mutates and returns the plan. Pure (no IO) — exported for unit testing.
 */
export function syncListingCounts(plan) {
  const listing = plan?.tptListing
  if (!listing?.description || !Array.isArray(plan.pages)) return plan
  const total = plan.pages.length
  const content = plan.pages.filter(p => p.type === 'worksheet' || p.type === 'activity').length
  const keys = plan.pages.filter(p => p.type === 'answer_key').length
  // "N <up to 3 words> pages|worksheets|answer keys": the words decide which count N is.
  // Neutral adjectives ("19 printable pages") → total; worksheet/activity → content;
  // answer key → keys; anything else (e.g. "3 preview pages") is left alone.
  const NEUTRAL = /^(?:printable|print-and-go|no-prep|ready-to-(?:print|use)|total|full-colou?r|colou?rful|engaging|fun|high-quality|easy-to-use|black-and-white|differentiated|pdf)$/i
  listing.description = plainHyphens(listing.description).replace(
    /\b(\d+)((?:[-\s]+[A-Za-z][\w-]*){0,3}?)([-\s]+)(pages?|worksheets?|activit(?:y|ies)|answer[-\s]keys?)\b/gi,
    (m, n, mid, sep, noun) => {
      const words = mid.split(/[\s]+/).filter(Boolean).map(w => w.replace(/^-+/, ''))
      const text = `${words.join(' ')} ${noun}`.toLowerCase()
      let count = null
      if (/answer[-\s]keys?/.test(text)) count = keys
      else if (/\b(?:worksheets?|activit(?:y|ies))\b/.test(text)) count = content
      else if (words.every(w => NEUTRAL.test(w))) count = /^pages?$/i.test(noun) ? total : null
      return count === null ? m : `${count}${mid}${sep}${noun}`
    },
  )
  return plan
}

/**
 * Pick a topic and plan a full worksheet set in a single forced tool call.
 * Retries up to MAX_RETRIES times, feeding validation errors back to the model.
 * Provider/model come from BRAINSTORM_PROVIDER (see brainstorm-provider.js);
 * `deps.client` / `deps.env` are injectable for tests.
 */
export async function brainstorm(gradeLevel, maxPages, history = [], packageType = 'small', currentMonth = '', deps = {}) {
  const historyBlock =
    history.length > 0
      ? `\nPREVIOUSLY GENERATED TOPICS — do NOT repeat or create anything similar in subject, title, or keywords:\n${history
          .map(h => `- "${h.setTitle}" (${h.subject}, ${h.date})${h.keywords?.length ? ` [${h.keywords.slice(0, 5).join(', ')}]` : ''}`)
          .join('\n')}\n`
      : ''

  const gradeInstruction = gradeLevel
    ? `for ${gradeLevel} students${gradeLevel.includes('-') ? ' — pick the single most appropriate specific grade within this range' : ''}`
    : 'for any grade level from Kindergarten to Grade 6 — pick the grade that best fits the topic and has the highest sellability'

  const subjectList = TPT_SUBJECT_AREAS.join(', ')
  const tagList = TPT_TAGS.join(', ')

  const range = PAGE_RANGES[packageType]
  const pageMax = packageType === 'large' ? maxPages : range.max

  const largeMaxNEven = largestEvenN(pageMax)
  const nOptions = {
    free:  'N = 5 or 6 (total pages: 9 or 10)',
    small: 'N = 10, 11, or 12 worksheets',
    large: `N = 14 to ${largeMaxNEven} worksheets — MINIMUM is 14, fewer will be rejected`,
  }[packageType]

  const step2 = {
    free: `Step 2: Pick the single best topic. Create a standalone worksheet set with EXACTLY this structure:
- 1 cover page (type "cover")
- N worksheet/activity pages
- ceil(N/2) answer_key pages at the end — each covers 2 consecutive worksheets (last may cover 1 if N is odd)
Valid values: ${nOptions}
Each answer_key MUST have sourcePageNums set to an array of the 1–2 pageNums it answers (e.g. [2,3] or [4]).`,
    small: `Step 2: Pick the single best topic (highest sellability + grade-appropriateness + originality). Use EXACTLY this structure:
- 1 cover page (type "cover")
- N worksheet/activity pages
- ceil(N/2) answer_key pages at the end — each covers 2 consecutive worksheets (last may cover 1 if N is odd)
Valid values: ${nOptions}
Each answer_key MUST have sourcePageNums set to an array of the 1–2 pageNums it answers (e.g. [2,3] or [4]).`,
    large: `Step 2: Pick the single best topic (highest sellability + grade-appropriateness + originality). Use EXACTLY this structure:
- 1 cover page (type "cover")
- N diverse worksheet/activity pages (practice, application, challenge)
- ceil(N/2) answer_key pages at the end — each covers 2 consecutive worksheets (last may cover 1 if N is odd)
Valid values: ${nOptions}
Page count formula: total = 1 + N + ceil(N/2). Examples: N=14 → 22 pages, N=18 → 28 pages, N=22 → 34 pages.
CRITICAL: N must be at least 14. N=12 gives only 19 pages which will be REJECTED.
Each answer_key MUST have sourcePageNums set to an array of the 1–2 pageNums it answers (e.g. [2,3] or [4]).`,
  }[packageType]

  const priceInstruction = {
    free:  `suggestedPrice MUST be 0.`,
    small: `suggestedPrice: realistic TPT price for a small packet (e.g. 2.00–5.00).`,
    large: `suggestedPrice: realistic TPT price for a comprehensive unit (e.g. 5.00–15.00).`,
  }[packageType]

  const sorLanguage = `For ELA, Reading, Phonics, Sight Words, Balanced Literacy, or Science of Reading subjects: include the phrase "Science of Reading aligned" or "SOR-aligned" in sentence 1 or 2.`
  const seasonalLanguage = currentMonth ? `If this topic is seasonally relevant to ${currentMonth}: mention it naturally (e.g. "Perfect for ${currentMonth} centers" or "Great for ${currentMonth.toLowerCase()} practice").` : ''

  const descriptionInstruction = `Write a 5–7 sentence TPT product description in this exact order:
1. Hook: what skill/concept this helps students practice and why teachers will value it.
2. What's included: mention the total page count (from your plan), the number of no-prep worksheets/activity pages, and that answer keys are included for every page.
3. Who it's for and best use cases: grade level plus 3–4 ideal contexts (whole class, small groups, literacy/math centers, homework, morning work, sub plans, or intervention).
4. Ease of use: start with "Print and go — no prep needed." Add 1–2 specific use scenarios.
5. Skills covered: list 3–5 specific skills from the pages you planned, in natural sentence form. Name only graph types and skills that appear on your planned pages (never mention pie charts or line graphs unless a page really has one), and count the activity pages exactly.
6. Standards (conditional): if Math or ELA subject, write "Aligned to Common Core State Standards (CCSS)." If Science, write "Aligned to Next Generation Science Standards (NGSS)." Otherwise omit this sentence entirely.
7. Close: end with "Answer key included for all pages."
${sorLanguage}
${seasonalLanguage}`

  // PAGE_RENDERER=hybrid-only: pages are typeset by code layouts, so plan only what a
  // layout prints (a live set planned number-line and word-problem pages that came
  // out as shape-naming drills). Empty otherwise — the default prompt is unchanged.
  const hybridOnlyBlock = isHybridOnly(deps.env ?? process.env)
    ? `\n\nEvery worksheet page is typeset by code, which can print ONLY: short-answer questions or word problems (text), multiple choice, fill-in-the-blank with a word bank, matching, sorting into 2–3 columns, labeling one picture, a table to complete, fraction pictures (circles/bars to shade or name), counting pictures, 2D shapes (only on a shapes/geometry page), single-series picture/bar graphs, and a colouring page. Never plan number lines, clocks, rulers, maps, grids, arrays, base-ten blocks or diagrams with numbers — write such a skill as questions in words. Give each page a different skill or format; never plan two pages with the same activity on the same numbers.`
    : ''

  const seasonalContextBlock = currentMonth
    ? `Current month: ${currentMonth}. Favor topics that are seasonally relevant or timely for this month if a strong seasonal angle exists. If no strong seasonal angle, pick the best topic regardless of season.\n\n`
    : ''

  const prompt = `You are a curriculum designer for Teachers Pay Teachers (TPT).
${historyBlock}${seasonalContextBlock}Step 1: Generate 3 candidate printable worksheet topics ${gradeInstruction}.
For each include: title, subject, gradeLevel (specific, e.g. "Grade 2"), learningObjective, sellabilityScore (1-10), reason.
Pick topics that are DIFFERENT from the previously generated list above.

${step2}

Never plan crossword puzzles, word searches, mazes, or dot-to-dot pages — the image generator cannot draw a consistent grid or path. Use matching, fill-in-the-blank, labeling, sorting, or graphing activities instead.

For graphing sets, plan only single-series picture graphs, bar graphs and data tables (code draws these exactly). Never plan pie charts, line graphs, double/grouped bar graphs, or "find the mistake in this graph" / misdrawn-graph pages — the image generator cannot draw their values correctly.

Every page must have answers a teacher can check in an answer key. Do not plan pages that depend on what the student draws, collects, observes or writes about their own life (draw-your-own, collages, nature walks, "write a story about…") — plan labeling, matching, sorting, fill-in or short-answer pages with one correct answer. Teach only what the chosen grade is taught (CCSS): no even/odd numbers before Grade 2, no multiplication or division before Grade 3, no fractions in Kindergarten, no decimals before Grade 4, no negative numbers before Grade 6 — a Kindergarten math set counts, compares and adds/subtracts within 10. Keep vocabulary at the set's grade level (word banks and labels must use words that grade can read), and do not plan matching pictures of look-alike items (e.g. different leaf species) that the image generator cannot draw reliably.${hybridOnlyBlock}

Step 3: For the tptListing, pick 1–3 subjectAreas from this exact list ONLY (use exact strings):
${subjectList}

Step 4: For tptListing.tags, pick 2–6 tags from this exact list ONLY (use exact strings):
${tagList}
REQUIRED: "Printables" and "Worksheets" must always be included. Add seasonal tags (e.g. "Spring", "Back to School", "End of Year") when relevant to the topic.

Step 5: Estimate teachingDuration in minutes (e.g. "30 minutes", "45-60 minutes") based on page count and activity complexity.

Step 6: Pick a themeColor — one hex color code (e.g. "#1B4F8A", "#2E7D32", "#6A1B9A") that matches the topic's mood. Must be a dark, saturated color suitable for a professional worksheet border and header bar. This exact hex will be used on EVERY page of this set.

Step 7: For each worksheet/activity page, write an imagePrompt describing the activity (its skill and layout). Do NOT write the questions — they are generated in a later step. Write it as a description of the finished page ("A page with six labeled boxes…"), never as a command ("Create mini-book pages for students to complete…") — the image generator prints command text onto the page.
For the cover page's imagePrompt, name the specific subjects to illustrate: when the set is about particular people, characters, animals or objects, list EACH ONE by name (with one identifying detail) and say to show no others — never write "a group of historical figures" or similar, or the image model will draw whoever it likes. The people/things named on the cover must be exactly the ones the worksheet pages cover.

Step 8: For educationStandards, pick 2–5 specific standard codes that this resource FULLY covers:
- Math or ELA subject → framework: "CCSS", codes using exact format:
  - Math: "CCSS.MATH.CONTENT.[K or 1-6].[DOMAIN].[CLUSTER].[STANDARD]" (e.g. "CCSS.MATH.CONTENT.3.OA.A.1")
  - ELA: "CCSS.ELA-LITERACY.[STRAND].[GRADE].[STANDARD]" (e.g. "CCSS.ELA-LITERACY.RL.3.1")
- Science subject → framework: "NGSS", codes using exact format: "[K or 1-6]-[DisciplineCode][Topic]-[N]" (e.g. "3-LS1-1", "K-ESS2-1")
- Any other subject → framework: null, codes: []
Rules: only codes the resource FULLY covers (no partial alignment). Grade must match the worksheet's gradeLevel. Max 5 codes.

Rules for tptListing fields:
- title: Follow this pattern: "{Topic} {Product Type} | {Grade Level} | {Key Differentiator}"
  • {Product Type}: use "Worksheets", "Activities Packet", "Unit", "Practice Pages", or "Activity Pack"
  • {Grade Level}: always include, e.g. "Grade 3" or "Grades 2–3"
  • {Key Differentiator}: always include "No Prep Printable"; for ELA/Reading/Phonics/Sight Words topics also add "SOR-Aligned"; for Math topics with CCSS also add "Common Core"
  • Front-load the most-searchable keyword (the main topic/skill name)
  • Keep the full title under 80 characters
  Examples: "CVC Word Families Worksheets | Kindergarten | No Prep SOR-Aligned Printable"
            "Multiplication Facts Practice | Grade 3 | No Prep Common Core Printable"
            "Community Helpers Activities Packet | Grade 1 | No Prep Printable"
- keywords: Aim for 10–15 keywords. Always include:
  • Format keywords: "no prep worksheets", "print and go", "printable worksheets", "no prep printable"
  • Grade+subject combos, e.g. "grade 3 math worksheets", "kindergarten reading activities"
  • Answer key: "worksheets with answer key"
  • For ELA/Reading/Phonics/Sight Words: "science of reading", "SOR aligned" (when relevant)
  • For Math with CCSS: "common core math", "common core worksheets"
  • Topic-specific skill/concept words${currentMonth ? `\n  • Seasonal (if topic suits ${currentMonth}): e.g. "${currentMonth.toLowerCase()} worksheets", "${currentMonth.toLowerCase()} activities"` : ''}
- description: ${descriptionInstruction}
- suggestedPrice: ${priceInstruction}

Call the generate_worksheet_plan function with the complete plan.`

  const MAX_RETRIES = 3
  let plan = null
  const messages = [{ role: 'user', content: prompt }]
  const llm = resolveBrainstormProvider(deps.env ?? process.env)
  const client = deps.client ?? llm.getClient()
  console.log(`brainstorm: provider=${llm.provider} model=${llm.model}`)

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    const result = await createPlanCompletion(client, {
      model: llm.model,
      max_tokens: llm.maxTokens,
      tools: [worksheetPlanTool],
      tool_choice: { type: 'function', function: { name: 'generate_worksheet_plan' } },
      messages,
    }, llm.label)
    recordUsage('brainstorm', result.servedBy ?? llm.model, result.usage)
    noteModelFallback('brainstorm', result.servedBy, llm.model)

    const assistantMsg = result.choices[0].message
    const toolCall = assistantMsg.tool_calls?.[0]
    if (!toolCall) throw new Error(`${llm.provider} did not return a tool call for generate_worksheet_plan`)

    // Answer-key structure is derived in code, so a miscounted set never costs a retry.
    const candidate = normalizeAnswerKeys(JSON.parse(toolCall.function.arguments))

    try {
      validate(candidate, maxPages, packageType)
    } catch (err) {
      if (attempt <= MAX_RETRIES) {
        console.warn(`brainstorm validation (attempt ${attempt}/${MAX_RETRIES + 1}): ${err.message} — retrying`)
        // Only the standard fields: Groq returns a non-standard `reasoning` field on the message.
        messages.push({ role: 'assistant', content: assistantMsg.content ?? null, tool_calls: assistantMsg.tool_calls })
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: `Validation failed: ${err.message}. Fix the issue and call generate_worksheet_plan again with a valid plan.`,
        })
        continue
      }
      throw err
    }

    plan = candidate
    break
  }

  if (packageType === 'free') plan.tptListing.suggestedPrice = 0

  plan.pageCount = plan.pages.length

  // Filenames are stored without an extension; upload-drive appends .png / .pdf.
  for (const p of plan.pages) p.filename = p.filename.replace(/\.(png|pdf|jpe?g)$/i, '')

  sanitizeStandardsClaims(plan)
  syncListingCounts(plan)

  plan.tptListing.subjectAreas = plan.tptListing.subjectAreas.filter(a => TPT_SUBJECT_AREAS.includes(a))
  plan.tptListing.tags = plan.tptListing.tags.filter(t => TPT_TAGS.includes(t))

  plan.packageType = packageType
  return plan
}

// Activities whose grid/path an image model cannot draw consistently.
// An imagePrompt written as a command ("Create mini-book pages for students to complete…") gets
// printed on the page by the image model, so it must describe the page instead.
export const PRINTED_INSTRUCTION = /^\s*(create|generate|design|make|produce|build|develop)\b[^.]{0,60}\b(pages?|worksheets?|activit(?:y|ies)|mini[\s-]?books?|templates?)\b[^.]{0,100}\b(for|to|that)\b[^.]{0,40}\b(students?|learners?|children|kids|teachers?)\b/i

const BANNED_ACTIVITY = /\b(crossword|word[\s-]?search|maze|dot[\s-]to[\s-]dot|connect[\s-]the[\s-]dots|pie[\s-]?chart|line[\s-]graph|(double|grouped|side[\s-]by[\s-]side)[\s-]bar|(mis|wrongly[\s-]?)drawn[\s-]graph|error[\s-]spotting[\s-]graph|(find|spot|fix|correct)[\s-]the[\s-](mistake|error)s?[\s-]in[\s-]the[\s-]graph)\b/i

/**
 * Validate a brainstorm candidate plan against structural and taxonomy rules.
 * Throws on the first hard failure; logs (non-fatal) for filterable issues.
 * Exported for unit testing.
 */
export function validate(plan, maxPages, packageType) {
  if (!plan.setTitle) throw new Error('Missing setTitle')
  if (!Array.isArray(plan.pages) || plan.pages.length < 2)
    throw new Error('pages array must have at least 2 items')
  // A concept the chosen grade is not taught yet (11-29: an even/odd page in a K set).
  if (plan.gradeLevel) {
    const found = [{ where: 'the set title', text: plan.setTitle }, ...plan.pages.filter(p => p.type === 'worksheet' || p.type === 'activity').map(p => ({ where: `page ${p.pageNum}`, text: `${p.filename ?? ''} ${p.imagePrompt ?? ''}`.replace(/[-_]+/g, ' ') }))]
      .flatMap(({ where, text }) => aboveGradeConcepts(plan.gradeLevel, text).map(c => `${where}: ${c.concept} (taught in ${c.grade === 0 ? 'Kindergarten' : `Grade ${c.grade}`})`))
    if (found.length) throw new Error(`${[...new Set(found)].join('; ')} — above ${plan.gradeLevel}; replace with skills that grade is taught`)
  }
  const range = PAGE_RANGES[packageType]
  const pageMax = packageType === 'large' ? maxPages : range.max
  const count = plan.pages.length
  if (count < range.min || count > pageMax)
    throw new Error(`pageCount ${count} out of range for ${packageType} (${range.min}–${pageMax})`)
  const contentPageCount = plan.pages.filter(p => p.type === 'worksheet' || p.type === 'activity').length
  const akPages = plan.pages.filter(p => p.type === 'answer_key')
  if (akPages.length === 0) throw new Error('No answer_key pages found')
  const expectedAK = Math.ceil(contentPageCount / 2)
  if (akPages.length !== expectedAK)
    throw new Error(`answer_key count (${akPages.length}) must equal ceil(${contentPageCount}/2) = ${expectedAK}`)
  const firstAKIdx = plan.pages.findIndex(p => p.type === 'answer_key')
  const nonAKAfterFirst = plan.pages.slice(firstAKIdx).filter(p => p.type !== 'answer_key')
  if (nonAKAfterFirst.length > 0) throw new Error('All answer_key pages must be grouped at the end')
  if (!plan.tptListing?.title) throw new Error('Missing tptListing.title')
  const areas = plan.tptListing?.subjectAreas
  if (!Array.isArray(areas) || areas.length < 1)
    throw new Error('tptListing.subjectAreas must have at least 1 item')
  const invalidAreas = areas.filter(a => !TPT_SUBJECT_AREAS.includes(a))
  if (invalidAreas.length > 0) console.warn(`Filtering invalid subjectAreas: ${invalidAreas.join(', ')}`)
  const validAreas = areas.filter(a => TPT_SUBJECT_AREAS.includes(a))
  if (validAreas.length === 0) throw new Error(`No valid subjectAreas after filtering — category headers such as "Math" or "Science" are not selectable on TPT; pick a specific topic (e.g. "Arithmetic", "Biology")`)
  const tags = plan.tptListing?.tags
  if (!Array.isArray(tags) || tags.length < 1)
    throw new Error('tptListing.tags must have at least 1 item')
  const invalidTags = tags.filter(t => !TPT_TAGS.includes(t))
  if (invalidTags.length > 0) console.warn(`Filtering invalid tags: ${invalidTags.join(', ')}`)
  const validTags = tags.filter(t => TPT_TAGS.includes(t))
  if (validTags.length === 0) throw new Error('No valid tags after filtering')
  if (!plan.tptListing?.teachingDuration)
    throw new Error('Missing tptListing.teachingDuration')
  const commands = plan.pages.filter(p => PRINTED_INSTRUCTION.test(p.imagePrompt ?? ''))
  if (commands.length > 0)
    throw new Error(`pages ${commands.map(p => p.pageNum).join(', ')} have an imagePrompt written as a command ("Create … pages for students"), which the image generator prints on the page — rewrite each as a description of the page ("A page with …")`)
  const banned = plan.pages.filter(p => BANNED_ACTIVITY.test(`${p.filename ?? ''} ${p.imagePrompt ?? ''}`))
  if (banned.length > 0)
    throw new Error(`pages ${banned.map(p => p.pageNum).join(', ')} plan a crossword/word search/maze/dot-to-dot/pie chart/line graph/double bar graph/misdrawn graph, which the image generator cannot draw correctly — replace them with matching, fill-in-the-blank, labeling, sorting, or single-series bar/picture graphs and tables`)
}

/** Extra sends of the same request after Groq's sporadic 400 tool_use_failed. */
export const TOOL_USE_FAILED_RETRIES = 2

/**
 * One brainstorm completion. A 400 tool_use_failed (the model wrote prose instead of
 * the forced tool call) is resent unchanged up to TOOL_USE_FAILED_RETRIES times, then
 * replayed on the Gemini fallback when the client has one (GROQ_FALLBACK=gemini);
 * otherwise the 400 is thrown. Every other error behaves as withRetry decides.
 */
async function createPlanCompletion(client, request, label) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withRetry(() => client.chat.completions.create(request), { label })
    } catch (err) {
      if (!isToolUseFailed(err)) throw err
      if (attempt <= TOOL_USE_FAILED_RETRIES) {
        console.warn(`${label} 400 tool_use_failed (attempt ${attempt}/${TOOL_USE_FAILED_RETRIES + 1}) — resending`)
        continue
      }
      const onGemini = client.chat?.completions?.createOnGemini
      if (typeof onGemini !== 'function') throw err
      console.warn(`${label} 400 tool_use_failed ${attempt}× — replaying on the Gemini fallback`)
      const result = await onGemini(request)
      // Same one-note-per-step dedupe as the caller's noteModelFallback, so a Gemini
      // replay yields this (more specific) note only.
      noteModelFallback('brainstorm', result?.servedBy ?? 'Gemini', request.model,
        `Brainstorm ran on Gemini: Groq returned 400 tool_use_failed ${attempt}×`)
      return result
    }
  }
}
