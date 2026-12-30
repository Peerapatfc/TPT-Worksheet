import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { groqWithFallback } from '../llm/clients.js'
import { callTool } from '../llm/tool-call.js'
import { MODELS } from '../config/constants.js'
import { slugify } from '../lib/slugify.js'
import { mapWithConcurrency, readConcurrency } from '../lib/concurrency.js'
import { addReviewNote } from '../lib/review-notes.js'
import { quotesMissingFromSpec } from '../lib/spec-consistency.js'
import { validateChart, repairChart, CHART_TYPES, CHART_ICONS, CHART_LIMITS } from '../lib/chart-page.js'
import { validateClock, clockQuestions, CLOCK_MINUTES, CLOCK_LIMITS } from '../lib/clock-page.js'
import { isHybridRenderer } from '../config/renderer.js'
import { generateHybridContent } from './hybrid-content.js'

// gpt-oss fills fields that do not apply with null or "", and Groq 400s the whole call
// (tool_use_failed) if that breaks the schema. repairCharts drops those values.
const unused = (schema) => ({ anyOf: [schema, { type: 'null' }, { type: 'string' }] })

const contentTool = {
  type: 'function',
  function: {
    name: 'generate_page_content',
    description: 'Generate questions and image specifications for worksheet pages',
    parameters: {
      type: 'object',
      properties: {
        pages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pageNum: { type: 'integer' },
              title: { type: 'string' },
              imageSpec: { type: 'string', description: 'Exact visual data spec, or empty string if no visualization (always empty when chart is set)' },
              chart: unused({
                type: 'object',
                description: 'ONLY for a picture graph, bar graph, or simple category/number table. Drawn exactly by code — omit for every other page.',
                properties: {
                  type: { type: 'string', enum: CHART_TYPES },
                  title: { type: 'string' },
                  icon: { type: 'string', description: `pictograph only: ${CHART_ICONS.join(', ')}` },
                  unit: { type: 'string', description: 'singular noun one icon/unit stands for, e.g. "acorn"' },
                  labelHeader: { type: 'string', description: 'table only: first column header' },
                  valueHeader: { type: 'string', description: 'table only: second column header' },
                  categories: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: { label: { type: 'string' }, value: { type: 'integer' } },
                      required: ['label', 'value'],
                    },
                  },
                },
                required: ['type', 'title', 'categories'],
              }),
              clock: unused({
                type: 'object',
                description: 'ONLY for a "what time does the clock show?" page (analog clocks to read). Drawn exactly by code, which also writes the questions and answers — omit for every other page.',
                properties: {
                  title: { type: 'string' },
                  clocks: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        hour: { type: 'integer', description: '1-12' },
                        minute: { type: 'integer', enum: CLOCK_MINUTES },
                      },
                      required: ['hour', 'minute'],
                    },
                  },
                },
                required: ['title', 'clocks'],
              }),
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    num: { type: 'integer' },
                    question: { type: 'string' },
                    answer: { type: 'string' },
                  },
                  required: ['num', 'question', 'answer'],
                },
              },
            },
            required: ['pageNum', 'title', 'imageSpec', 'questions'],
          },
        },
      },
      required: ['pages'],
    },
  },
}

const validateTool = {
  type: 'function',
  function: {
    name: 'validate_content',
    description: 'Validate and correct worksheet Q&A for academic accuracy',
    parameters: {
      type: 'object',
      properties: {
        pass: { type: 'boolean' },
        // Written BEFORE corrections: making the model read each answer back into its question
        // and look for a second valid answer catches fill-ins like "month-day-____ order = numerical"
        // and season matches ("birds migrate in ____" = spring AND fall) that a bare pass/fail missed.
        answerAudit: {
          type: 'array',
          description: 'One entry per question: the question with its answer written in, and whether another answer fits equally well',
          items: {
            type: 'object',
            properties: {
              pageNum: { type: 'integer' },
              questionNum: { type: 'integer' },
              filledAnswer: { type: 'string', description: 'The question with the answer written into it (a blank filled in, or the question followed by the answer)' },
              fits: { type: 'boolean', description: 'false if filledAnswer is ungrammatical, untrue, or the answer is the wrong kind of word' },
              otherValidAnswer: { type: 'string', description: 'A DIFFERENT answer that is also correct for the question, or "" when exactly one answer is correct' },
            },
            required: ['pageNum', 'questionNum', 'filledAnswer', 'fits', 'otherValidAnswer'],
          },
        },
        corrections: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pageNum: { type: 'integer' },
              questionNum: { type: 'integer' },
              correctedAnswer: { type: 'string' },
              correctedQuestion: { type: 'string', description: 'Rewritten question, only when the original is ambiguous or opinion-based' },
              reason: { type: 'string' },
            },
            required: ['pageNum', 'questionNum', 'correctedAnswer', 'reason'],
          },
        },
        imageSpecCorrections: {
          type: 'array',
          description: 'Full replacement imageSpec for a page whose rewritten questions or answers depend on something the picture prints (a quote, label, name or number). Omit when no page needs one.',
          items: {
            type: 'object',
            properties: {
              pageNum: { type: 'integer' },
              correctedImageSpec: { type: 'string', description: 'The COMPLETE corrected imageSpec for the page, not a diff' },
              reason: { type: 'string' },
            },
            required: ['pageNum', 'correctedImageSpec', 'reason'],
          },
        },
      },
      required: ['pass', 'answerAudit', 'corrections'],
    },
  },
}

export async function fetchContent(plan, contentPages) {
  const pageDescriptions = contentPages
    .map(p => `- Page ${p.pageNum} (${p.type}): ${p.imagePrompt}`)
    .join('\n')

  const prompt = `You are a curriculum designer creating printable worksheets for Teachers Pay Teachers.

Set: "${plan.setTitle}"
Grade: ${plan.gradeLevel}
Subject: ${plan.subject}

For each worksheet/activity page, follow TWO steps in order:

STEP 1 — Define imageSpec (exact visual blueprint):
If the page needs a data visualization, define ALL values precisely so an AI image generator can draw it exactly:
- Picture graphs, bar graphs, and simple category/number tables: do NOT describe them in imageSpec. Fill "chart" instead — code draws it exactly, so the answer key always matches. Whole numbers only; picture graph ≤${CHART_LIMITS.pictograph.maxCategories} categories and ≤${CHART_LIMITS.pictograph.maxValue} per category (one icon = 1 unit), bar graph ≤${CHART_LIMITS.bar.maxCategories} bars with values ≤${CHART_LIMITS.bar.maxValue}, table ≤${CHART_LIMITS.table.maxCategories} rows. If the data needs bigger numbers than those limits (e.g. 40 or 50 units), use a table instead of a bar/picture graph. Leave imageSpec "" on chart pages. Every question on a chart page must be answerable by reading the chart.
- Reading analog clocks ("what time does the clock show?"): do NOT describe clocks in imageSpec. Fill "clock" instead — code draws the hands exactly and writes the questions and answers itself, so leave "questions" empty and imageSpec "" on those pages. hour 1-12, minute one of ${CLOCK_MINUTES.join(', ')}, ${CLOCK_LIMITS.minClocks}-${CLOCK_LIMITS.maxClocks} clocks per page, only times the set teaches (a half-hour set uses minute 0 or 30 only). Clock pages are for reading a time; for any other time activity (matching, drawing hands, elapsed time) use the normal imageSpec route.
- Never plan pie charts, line graphs, double/grouped bar graphs, or "find the mistake in this graph" pages: code draws only one-series picture graphs, bar graphs and tables, and the image model cannot draw the others with correct values. Use a single-series chart or table with questions on the same data.
- Number sequences / patterns: list every term explicitly
- Matching activities (draw-a-line): list left column items top-to-bottom, then list right column items in a SHUFFLED order (NOT the same order as left column) so correct answers require diagonal or non-straight lines. Specify both columns explicitly: "Left (top to bottom): A, B, C, D. Right (top to bottom, shuffled): C, A, D, B." Every left item MUST have its correct match among the right items — never list a quote, term or picture whose answer is not in the other column.
- Quotations: only use a quotation if you are certain of the speaker, and only attribute it to someone in the activity. Questions may only quote text that the imageSpec prints.
AVOID visual types that AI cannot render accurately:
- Base-10 blocks with subdivisions (use text "3 tens 2 ones" format instead)
- Analog clocks with exact hand positions
- Protractors, rulers with exact measurements
- Geometric shapes requiring precise angles/dimensions
- Crossword puzzles, word searches, mazes, dot-to-dot (grids and paths cannot be drawn consistently). If a page description asks for one, make it a matching, fill-in-the-blank, or labeling activity on the same content instead.
imageSpec describes only what is printed on the STUDENT page — never include answers (no "– COB" after a clue, no filled-in blanks, no lines already drawn between matches).
For pages with NO data visualization (pure text questions, writing prompts): set imageSpec to ""

STEP 2 — Generate Q&A from your imageSpec:
- Every answer must be derivable from the exact data in imageSpec
- ${plan.packageType === 'free' ? '4–5' : plan.packageType === 'large' ? '5–8' : '4–6'} questions per page, appropriate for ${plan.gradeLevel}
- For Math: use exact numbers from imageSpec. For ELA: clear sentence prompts. For Science/Social Studies: fact-based.
- All answers must be factually and academically correct.
- Every question must have exactly ONE correct answer that can be checked against the imageSpec or established facts.
- Do NOT ask opinion or guessing questions ("Who is likely to…", "What do you think…", "Which is your favorite…").
- Knowledge questions are fine (e.g. "Which habitat does the wolf spider live in?"). Only avoid questions that ask the student to READ a visual detail the imageSpec does not define (e.g. who is speaking when the speakers aren't specified).
- Avoid negative questions ("Which direction does X NOT…", "Which is not…") unless exactly one option fits.
- For "why/explain" questions the page prints a word bank for, give one concise model answer; otherwise do not ask them (see the short-answer rule below).
- Answers use the exact words and numbers the page prints: a stage, label or column name printed on the page is the answer word (never a synonym or shortened form), and every number is recomputed from the data in the imageSpec (a share of a printed mix, a percentage of a printed total).
- A question like "Which X appears only in …?" or "Which Y is listed in …?" must match exactly ONE printed item. When several printed items qualify (a Venn section or list with 3 entries), ask "How many …?" instead, or name a property only one item has.
- Every activity on the page needs an answer-key entry: matching → one question whose answer lists every pair (e.g. "1 D, 2 B, 3 A"); labeling → one question whose answer lists every label in order; a table or map the student fills in must have fixed correct values. Do not plan free-form fill-ins that have no single correct result.
- Pages are printed on paper: never use "drag", "drop", "click" or "tap" wording; students draw lines, circle, number, or write.
- Fill-in-the-blank sentences or poems need either a printed word bank in the imageSpec (exactly one bank word fits each blank) or a blank whose answer is fixed by printed data or established fact (a date, a number, a name). Never leave a blank where several words fit ("They fought with ___ and heart").
- Do not ask students to sort items into categories unless every item belongs to exactly one category by established fact; if all items fit every category, ask knowledge questions about each item instead.
- Matching or "which season/month/weather/habitat" questions: each right-hand item may be the answer for ONE left-hand item only, and each left-hand item must fit exactly ONE right-hand item by established fact. Two items that belong to the same season (shorts and a sun hat are both summer), a behaviour that happens in several seasons (birds migrate in spring AND fall; many animals mate in spring or fall) or a clothing item worn in several seasons are NOT allowed — choose items with one clear match (a swimsuit, snow boots, a bear hibernating in winter, ducklings hatching in spring), or match to weather types (raincoat – rainy) instead of seasons. A "…in ____" question about such an item has the same problem; never ask it.
- Read every fill-in sentence with its answer in the blank: it must be grammatical, true, and the ONLY word that fits. Never put a blank where the printed words already name the answer's kind (a date written "month-day-____" takes "year", not "numerical"), and never use a time word ("today") as the answer to a "feel/think/see ____" blank.
- Every meaning, definition or label the imageSpec prints must be factually true (a salute shows respect, not "hello"). Never print "today", "this year" or the current year on a timeline or calendar — use fixed historical dates.
- Never ask about the student's own drawing, collection, collage, story, observations or experience ("your leaf", "Draw a leaf you saw", "Did you include…", "Write a sentence about your…"). The answer key must hold ONE concrete correct answer for every question, so a page may not depend on what a student draws, collects or writes. Ask knowledge or picture-reading questions instead.
- Every question has ONE verifiable answer a teacher can check from the page or from established fact. Never ask what is "common", "typical", "most people" or "most likely", what something "might" be, or about a feeling, theme, purpose or opinion ("Why do many people watch football…", "What type of food might appear on a gratitude list?", "Which word best describes the feeling…", "What is the most likely next sentence?"). Do not plan "continue the story" or story-starter pages.
- A question like "Which event/item … happened in the 20th century / before 1900 / is the largest / is the earliest?" must match exactly ONE printed item. When two printed items qualify (1924 and 1941 are both in the 20th century), ask "How many …?" or name a property only one item has.
- A "Which country / person / place …?" question has ONE item as its answer. Never answer "Both", "All" or "Neither" unless those words are printed options; ask "Which countries …?" or "How many …?" instead.
- A sorting page (word bank + category boxes): every word must belong to exactly one printed category by established fact. A word that fits none (a ship under Foods / People / Events, a feeling under People) must not be on the page.
- Place and map labels must be real-world accurate: never print a location for an event unless you are certain of the exact city and state, and never print a state name on a map page that asks students to name that state.
- Use only words a ${plan.gradeLevel} student can read and understand. Avoid technical terms (e.g. photosynthesis, glucose, by-product, chlorophyll) unless the page itself defines them in the imageSpec; prefer everyday wording.
- Keep the concepts at ${plan.gradeLevel} level too, not just the words: a topic normally taught two or more grades higher (e.g. transverse vs longitudinal waves, wavelength or molecule models for Grade 3) must not appear — ask about what that grade learns (vibrations, pitch, loud/quiet, which object makes a sound).
- The answer is ONE word, number, name or short phrase (at most about 4 words) that a teacher can match exactly. Do not ask "How does X make sound?" or "What does X do to …?" whose model answer is a sentence — ask "Which part of X vibrates?" or "Which object makes sound when air is blown through it?" instead. "Why/explain" questions are allowed only when the page prints the reason as a word bank.
- Never draw particle or molecule diagrams where the answer depends on how densely dots are packed in several similar circles: the image generator draws them identically. Ask knowledge questions about what the picture labels instead.
- Picture matching (pictures on one side, names on the other): every picture must be unmistakably different from the others in shape and colour, and a student must be able to tell which name belongs to it. Do not match look-alike items that only an expert can tell apart (e.g. different leaf species by outline) — the image generator cannot draw those reliably.

Pages:
${pageDescriptions}

Call the generate_page_content function with content for all pages.`

  let res
  try {
    res = await callTool(groqWithFallback(), {
      model: MODELS.content,
      maxTokens: 8000,
      tool: contentTool,
      messages: [{ role: 'user', content: prompt }],
      label: 'Groq content',
      step: 'content',
    })
  } catch (err) {
    console.warn(`generateContent fetch failed (${err.status ?? err.message}${err.status ? ` ${JSON.stringify(err.error ?? '').slice(0, 300)}` : ''})`)
    return null
  }

  if (!res.args) {
    console.warn('generateContent: no tool call returned')
    return null
  }
  return res.args
}

/**
 * Turn each over-limit chart into a table (same numbers) so the page is still drawn by
 * code and matches its answer key; drops a chart that cannot be repaired. Returns the
 * review notes instead of logging them so a retried attempt that is discarded leaves
 * no trace. Mutates contentData. Pure otherwise — exported for unit testing.
 */
export function repairCharts(contentData) {
  const notes = []
  for (const page of contentData?.pages ?? []) {
    for (const key of ['chart', 'clock']) {
      if (key in page && (typeof page[key] !== 'object' || page[key] === null)) delete page[key]
    }
    if (!page.chart) continue
    const { chart, changed } = repairChart(page.chart)
    if (chart === null) {
      notes.push(`p${page.pageNum}: chart could not be repaired and was dropped — the page will be drawn by the image model, so check its answers against the picture`)
      delete page.chart
    } else if (changed) {
      notes.push(`p${page.pageNum}: chart was outside the bar/picture-graph limits, so it is drawn as a table with the same numbers`)
      page.chart = chart
    }
  }
  return notes
}

/**
 * Schema-level checks on generated content. Returns an array of issue strings
 * (empty = valid). Exported for unit testing.
 */
export function validateSchema(contentData, contentPages, packageType = 'small') {
  const minQ = packageType === 'large' ? 5 : 4
  const issues = []
  const contentMap = new Map(contentData.pages.map(p => [p.pageNum, p]))

  for (const page of contentPages) {
    const content = contentMap.get(page.pageNum)
    if (!content) {
      issues.push(`page ${page.pageNum} missing`)
      continue
    }
    if (content.clock) {
      for (const issue of validateClock(content.clock)) issues.push(`page ${page.pageNum} ${issue}`)
      continue
    }
    if (!Array.isArray(content.questions) || content.questions.length === 0) {
      issues.push(`page ${page.pageNum} has no questions`)
      continue
    }
    if (content.questions.length < minQ) {
      issues.push(`page ${page.pageNum} has only ${content.questions.length} questions (min ${minQ})`)
    }
    for (const q of content.questions) {
      if (!q.question?.trim()) issues.push(`page ${page.pageNum} q${q.num} empty question`)
      if (!q.answer?.trim()) issues.push(`page ${page.pageNum} q${q.num} empty answer`)
      if (isOpenEndedQuestion(q.question)) issues.push(`page ${page.pageNum} q${q.num} open-ended question`)
    }
    if (content.chart) {
      for (const issue of validateChart(content.chart)) issues.push(`page ${page.pageNum} ${issue}`)
      // A chart page is drawn by code with no options under its questions.
      for (const q of content.questions) {
        const issue = noPrintedOptionsIssue(q.question, q.answer)
        if (issue) issues.push(`page ${page.pageNum} q${q.num} ${issue}`)
      }
    }
  }

  return issues
}

// Questions about the student's own drawing, collection or experience ("your leaf",
// "Did you include…", "Draw a leaf you saw") have no single correct answer, so the
// answer key ends up blank or "answers vary".
const OPEN_ENDED_QUESTION = new RegExp([
  String.raw`\byour (own )?(leaf|leaves|drawing|collage|story|plant|tree|rubbing|favorite|choice|setting|picture|paragraph|sentences?|answer to|observations?)\b`,
  String.raw`\bdid you\b`,
  String.raw`\byou (saw|chose|collected|found|picked|included|labeled|drew|wrote|see in your)\b`,
  String.raw`^\s*(draw|describe)\b|^\s*write (a|an|one|at least|two|three) (sentence|paragraph|fun fact|word to describe)`,
  // Guess / opinion / "what do most people…" questions: several answers are acceptable, so the
  // answer key cannot hold one (e.g. "What type of food might appear on a gratitude list?").
  String.raw`\bwhat is the most likely\b|\bmost likely (next|ending|reason)\b`,
  String.raw`\bmight (appear|be|include|show)\b`,
  String.raw`\b(would|could) be a (fitting|good|best|better)\b|\bbest (continues|ends|completes)\b|\bbest describes the (feeling|mood|emotion)\b`,
  String.raw`\b(name|give|list) (one|another|two|three) (\w+ )?(thing|item|example|way|food|word|reason)s?\b|\bone reason\b`,
  String.raw`\bwhat (feeling|emotion|theme|lesson|mood)\b|\bwhat do you (think|feel|like)\b`,
  String.raw`\b(do|does) most (\w+ )?(people|families|lists?)\b|\bfrequently (expressed|mentioned|written)\b`,
].join('|'), 'i')

/** True if a question depends on the student's own work or experience. Pure — exported for unit testing. */
export function isOpenEndedQuestion(question) {
  return OPEN_ENDED_QUESTION.test(question ?? '')
}

// A question that only works with printed options ("Which statement is true?"), or
// an option letter as the answer. Chart, questions and table pages print no options,
// so the answer key would name a letter for a question with nothing to choose from.
const CHOICE_STEM = /\bwhich (?:of the following|of these|statements?|sentences?|options?|choices?|answers?) (?:is|are|shows?|matches|describes?|tells?)\b|\b(?:choose|circle|select|pick|mark) the (?:correct|best|right|true|false) (?:answer|option|choice|statement|sentence)\b|\b(?:true|false) statement\b|\boption [A-D]\b/i
const LETTER_ANSWER = /^\s*\(?[A-Da-d]\)?[.)]?\s*$/

/**
 * Issue text if a question on a page that prints NO options needs them: a stem that
 * picks among unprinted choices, or a bare option letter as the answer (allowed only
 * when the question asks about a letter). null = fine. Pure — exported for testing.
 */
export function noPrintedOptionsIssue(question, answer) {
  const q = String(question ?? '')
  if (CHOICE_STEM.test(q)) return `picks among options that are not printed ("${q.slice(0, 60)}") — this layout prints no options: ask a short-answer question whose answer is a value or word read from the page`
  if (LETTER_ANSWER.test(String(answer ?? '')) && !/\bletters?\b/i.test(q)) return `answer "${String(answer).trim()}" is an option letter but this layout prints no options — the answer must be the value or word itself`
  return null
}

/** True for a validateSchema issue about a blank answer. Pure — exported for unit testing. */
export function isEmptyAnswerIssue(issue) {
  return /empty answer/.test(issue)
}

// Blank answers cannot ship, so they outrank the issue count when picking an attempt.
function isBetterAttempt(issues, best) {
  if (!best) return true
  const blanks = list => list.filter(isEmptyAnswerIssue).length
  const diff = blanks(issues) - blanks(best.issues)
  return diff < 0 || (diff === 0 && issues.length < best.issues.length)
}

// A rewrite that turns a question into one about where something sits on the
// page ("Which habitat is listed second on the right side?") tests nothing; the
// recheck kept producing these for matching pages despite the prompt rule.
const LAYOUT_QUESTION = /\b(listed|shown|appears?|placed|located)\b[^?]*\b(first|second|third|fourth|fifth|last|top|bottom)\b|\b(left|right)[\s-](side|column)\b|\b(top|bottom) of the (page|column|list)\b/i

/** True if a rewritten question only asks about page layout/position. Pure — exported for unit testing. */
export function isLayoutQuestion(question) {
  return LAYOUT_QUESTION.test(question ?? '')
}

// One recheck call carrying a whole 26+ page set exceeded Groq's request limit
// (HTTP 413) and the set shipped unchecked, so pages are rechecked in small chunks.
export const RECHECK_PAGES_PER_CALL = 5
// Groq's free tier allows 8000 tokens/minute for gpt-oss-120b and one recheck call is
// ~7k (prompt + reserved max_tokens), so two parallel calls can never fit: default 1.
// Paid tiers can raise it with RECHECK_CONCURRENCY.
export const recheckConcurrency = (env = process.env) => readConcurrency(env, 'RECHECK_CONCURRENCY', 1)

/** Split an array into consecutive chunks of at most `size`. Pure — exported for unit testing. */
export function chunk(items, size) {
  const out = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Merge per-chunk recheck results into one validation object. Pure — exported for unit testing. */
export function mergeValidations(results) {
  const ok = results.filter(Boolean)
  return {
    pass: ok.every(r => r.pass !== false),
    corrections: ok.flatMap(r => r.corrections ?? []),
    imageSpecCorrections: ok.flatMap(r => r.imageSpecCorrections ?? []),
  }
}

/** Recheck one chunk of pages. Returns the validation args, or null on failure. */
async function recheckPages(plan, pages) {
  const prompt = `You are an academic fact-checker for elementary school worksheets.

Set: "${plan.setTitle}" | Grade: ${plan.gradeLevel} | Subject: ${plan.subject}

Review every question and answer below. For each item check ALL of:
1. The answer is academically correct (math calculations, spelling, grammar, facts, logic)
2. The answer actually and specifically answers its question — not just correct in isolation
3. If the question asks the student to READ data from the picture (counts, chart/table values, labels), its answer must match the exact data in the page's chart (categories/values) or imageSpec (e.g. if the chart says Bananas=7, "how many bananas?" must be 7). Questions answered from subject knowledge — e.g. a matching page asking which habitat a spider lives in — do NOT need to be derivable from the imageSpec; only check that the answer is correct.
4. The question is appropriate in difficulty and vocabulary for ${plan.gradeLevel} level — rewrite it with simpler wording if it uses technical terms (e.g. photosynthesis, glucose, by-product) a student of that grade would not know. Also rewrite a question whose CONCEPT is normally taught two or more grades higher (e.g. transverse vs longitudinal waves for Grade 3) as a question about what that grade learns on the same page topic, with a new answer
5. The question has exactly ONE correct answer. Flag opinion/guessing questions ("who is likely…", "what do you think…"), questions that ask the student to read a visual detail the imageSpec doesn't define, and negative questions with several valid answers (e.g. "Which direction does Alex NOT patrol?" when three directions fit). Also flag questions about the student's own drawing, collection, story or experience ("your leaf", "Did you include…", "Draw a leaf you saw") — they have no single correct answer. Rewrite each as a knowledge or picture-reading question on the same topic with one verifiable answer — if the page has an empty imageSpec, use a knowledge question that does not refer to any picture, collage or drawing. Knowledge questions whose answer comes from the subject matter rather than the picture are FINE (e.g. a matching page "Which habitat matches the wolf spider?") — do not flag them.
6. If the answer is wrong, mismatched, or inappropriate, provide correctedAnswer.
7. If the QUESTION itself fails check 5, rewrite it as correctedQuestion (same skill, topic and difficulty, one verifiable answer) and give its correctedAnswer. Never answer an ambiguous question with "not specified" or "it depends" — rewrite the question instead. Never rewrite a question into one about layout or position on the page (e.g. "Is X shown at the top of the column?").
8. The picture is drawn from each page's imageSpec and printed on the student page, so a question may only quote or name what the imageSpec prints. If you rewrite a question or change an answer so that it depends on a quote, label, name or number that the imageSpec does not contain, ALSO return the page's complete corrected imageSpec in imageSpecCorrections. On matching pages every left-column item must have its correct match in the right column (e.g. if a quote's speaker is not among the listed figures, replace the quote in the imageSpec and the question together).
9. The answer must agree with what the page prints. If the imageSpec or chart prints a label, stage name, table value or listed item, the answer uses that exact printed wording and number — never swap a printed word for a synonym or shorter form (a stage printed as "Utility" is answered "Utility"), and never "correct" an answer into something that contradicts the printed data — unless the printed text is itself factually false (see check 12). Recompute every number from the printed data (a share of a printed mix, a percentage of a printed total) and give correctedAnswer when it differs.
10. A question like "Which X appears only in …?" or "Which Y is listed in …?" fails check 5 when the imageSpec lists several items that qualify (e.g. a Venn section with three entries). Rewrite it as a count ("How many … appear only in …?") or as a question that picks out one item by what is printed, never by its position on the page.
11. Check the attribution of every quotation. If you are not certain who said it, replace it with a well-documented quotation by one of the listed figures (and update the imageSpec to match).
12. Check every meaning, definition or caption the imageSpec prints against established fact (a salute shows respect, not "hello"; a poppy stands for remembrance). If the imageSpec states something false, return the corrected imageSpec in imageSpecCorrections and give the TRUE answer — never change a true answer to agree with a false printed statement.
13. A fill-in-the-blank with no printed word bank where several words fit the blank fails check 5. Rewrite it so one word is fixed by the sentence or by printed data (and add a word bank to imageSpecCorrections if you use one). A timeline or calendar that prints "today" or the current year is out of date: replace it with a fixed date in imageSpecCorrections and fix the question and answer to match.
14. Fill answerAudit first, for EVERY question: write the question with its answer in the blank (or the question followed by the answer) as filledAnswer, set fits=false if that reads ungrammatical or untrue or the answer is the wrong kind of word (e.g. "The date is written in numerical order (month-day-year)" — the missing word is "year"; "makes you feel today" — a time word is not a feeling), and in otherValidAnswer name a DIFFERENT answer that would be just as correct (e.g. "Animals migrate in ____" → spring AND fall; "Which clothing would you wear in Summer?" → shorts AND sun hat) or "" if only one answer is correct. Every audit entry with fits=false or a non-empty otherValidAnswer fails check 5 and MUST have a corrections entry: rewrite it as correctedQuestion so exactly one answer fits (fixed by the sentence or by established fact), with its correctedAnswer. Do not name an otherValidAnswer that is merely a synonym or alternative spelling of the answer.
15. Season, month, weather and habitat pairings (matching pages and "which season / …in ____" questions): every item must fit exactly ONE category by established fact, and no two items on a page may share a category. Fail it when two items belong to the same season (shorts and a sun hat → summer), when a behaviour or item happens in several seasons (birds migrate in spring AND fall; mating season is spring or fall; a raincoat is worn in every season) or when the printed pairing is false (a sun hat is not for fall). Rewrite the question (and every related question on the page) as a knowledge question with ONE correct season/category, and return the page's corrected imageSpec in imageSpecCorrections with unambiguous items (swimsuit – summer, snow boots – winter, hibernating – winter, ducklings hatching – spring, flying south – fall).
16. Sorting pages ("Which category does the word X belong to?"): the answer must be one of the printed category names AND X must belong to it by established fact. A word that fits no category or several (a ship is not an "Event" or a "Food"; gratitude is a feeling, not a "Person") fails check 5: replace the word with one that fits exactly one category, update the word bank in imageSpecCorrections, and rewrite the question and answer together.
17. A "Which … happened in the 20th century / before 1900 / is the earliest / the largest?" question where TWO or more printed items qualify fails check 5: rewrite it as a count ("How many of these events happened in the 20th century?") or pick out one item by what is printed. A "Which country / person / place …?" question whose answer is "Both", "All" or "Neither" (without those being printed options) fails check 5: rewrite it so one item is the answer. A map or caption that prints a location for an event must be real-world accurate (the National Thanksgiving Turkey Presentation is at the White House in Washington, D.C., not in Pennsylvania): if the imageSpec prints a false place, return the corrected imageSpec in imageSpecCorrections and answer with the TRUE place.
18. A "How does X …?" / "What does X do to …?" question whose model answer is a whole sentence ("It rocks back and forth when struck", "Air is blown through a narrow opening") fails check 5 — a student can say it correctly in other words. Rewrite it as correctedQuestion with a one-word or short-phrase answer on the same fact (e.g. "Which object makes a sound when air is blown through it?" → "Whistle"), or as a "True or false: …" statement, and give correctedAnswer.

${JSON.stringify(pages, null, 2)}

Call the validate_content function with your assessment.`

  let res
  try {
    res = await callTool(groqWithFallback(), {
      model: MODELS.content,
      // gpt-oss is a reasoning model: reasoning tokens count toward this. A 59-question
      // small set used ~3.5k (3k reasoning); 2048 ran out and Groq returned 400 tool_use_failed.
      maxTokens: 8192,
      tool: validateTool,
      messages: [{ role: 'user', content: prompt }],
      label: 'Groq validate',
      step: 'content_recheck',
    })
  } catch (err) {
    console.warn(`recheck of pages ${pages.map(p => p.pageNum).join(',')} failed (${err.status ?? err.message})`)
    return null
  }
  return res.args ?? null
}

/**
 * Recheck a chunk; if the call fails (a 5-page chunk once hit HTTP 413 and shipped
 * unchecked), retry each half on its own. Returns { validation, unchecked } where
 * `unchecked` lists the page numbers no call managed to check. `check` is injectable
 * for tests.
 */
export async function recheckWithSplit(plan, pages, check = recheckPages) {
  const validation = await check(plan, pages)
  if (validation) return { validation, unchecked: [] }
  if (pages.length < 2) {
    // Groq's 400 tool_use_failed is sporadic — a single page gets one more try.
    const again = await check(plan, pages)
    return again ? { validation: again, unchecked: [] } : { validation: null, unchecked: pages.map(p => p.pageNum) }
  }
  const mid = Math.ceil(pages.length / 2)
  const halves = await Promise.all([pages.slice(0, mid), pages.slice(mid)].map(h => recheckWithSplit(plan, h, check)))
  return {
    validation: halves.some(h => h.validation) ? mergeValidations(halves.map(h => h.validation)) : null,
    unchecked: halves.flatMap(h => h.unchecked),
  }
}

export async function validateAndCorrect(plan, contentData) {
  const groups = chunk(contentData.pages, RECHECK_PAGES_PER_CALL)
  const results = await mapWithConcurrency(groups, recheckConcurrency(), g => recheckWithSplit(plan, g))

  const unchecked = results.flatMap(r => r.unchecked)
  if (unchecked.length > 0) {
    addReviewNote('fallback', `Q&A recheck failed for page(s) ${unchecked.join(', ')} — their answers were NOT double-checked`)
  }
  if (unchecked.length === contentData.pages.length) return contentData
  return applyRecheck(contentData, mergeValidations(results.map(r => r.validation)))
}

/**
 * Apply the recheck's corrections to the generated content. Corrections are
 * applied even if the model also said pass:true. A rewrite that quotes text the
 * page's imageSpec doesn't print is reverted unless the recheck also supplied a
 * corrected imageSpec — otherwise the picture and the questions disagree.
 * Pure apart from console/review-note logging — exported for unit testing.
 */
export function applyRecheck(contentData, validation) {
  const corrections = validation?.corrections ?? []
  const specFixes = new Map((validation?.imageSpecCorrections ?? []).map(f => [f.pageNum, f]))
  if (!corrections.length && !specFixes.size) return contentData

  console.log(`Content accuracy: ${corrections.length} correction(s) applied`)

  const correctionMap = new Map(corrections.map(c => [`${c.pageNum}-${c.questionNum}`, c]))

  const correctedPages = contentData.pages.map(page => {
    const specFix = specFixes.get(page.pageNum)
    const candidateSpec = specFix?.correctedImageSpec?.trim() ? specFix.correctedImageSpec : page.imageSpec

    // Apply the question corrections against a given spec; pure so it can be redone.
    const build = (imageSpec) => {
      const notes = []
      const questions = page.questions.map(q => {
        const fix = correctionMap.get(`${page.pageNum}-${q.num}`)
        if (!fix) return q
        if (fix.correctedQuestion && isLayoutQuestion(fix.correctedQuestion)) {
          console.warn(`  p${page.pageNum} q${q.num}: ignored layout-only rewrite "${fix.correctedQuestion}" — keeping the original question`)
          return q
        }
        const rewritten = { ...q, question: fix.correctedQuestion || q.question, answer: fix.correctedAnswer }
        if (fix.correctedQuestion && quotesMissingFromSpec(imageSpec, [rewritten]).length) {
          console.warn(`  p${page.pageNum} q${q.num}: rewrite quotes text the image spec lacks — keeping the original question`)
          notes.push(['spec_mismatch', `p${page.pageNum} q${q.num}: the recheck's rewrite cites a quote the picture would not show, so the original was kept — check this question's answer: "${q.question}"`])
          return q
        }
        if (fix.correctedQuestion) console.log(`  p${page.pageNum} q${q.num} question: "${q.question}" → "${fix.correctedQuestion}"`)
        console.log(`  p${page.pageNum} q${q.num}: "${q.answer}" → "${fix.correctedAnswer}" (${fix.reason})`)
        if (fix.correctedQuestion) {
          notes.push(['question_rewritten', `p${page.pageNum} q${q.num}: "${q.question}" → "${fix.correctedQuestion}" (answer: ${fix.correctedAnswer})`])
        } else if (fix.correctedAnswer !== q.answer) {
          notes.push(['answer_corrected', `p${page.pageNum} q${q.num} "${q.question}": ${q.answer} → ${fix.correctedAnswer}`])
        }
        return rewritten
      })
      return { questions, notes }
    }

    let imageSpec = candidateSpec
    let built = build(imageSpec)
    // A corrected spec that drops a quote some question still cites leaves the page
    // inconsistent — fall back to the original spec and the questions that fit it.
    if (imageSpec !== page.imageSpec && quotesMissingFromSpec(imageSpec, built.questions).length) {
      console.warn(`  p${page.pageNum}: corrected imageSpec drops a quote a question still cites — keeping the original imageSpec`)
      addReviewNote('spec_mismatch', `p${page.pageNum}: the recheck's image spec change left a question citing a quote the picture would not show, so the original image spec was kept — verify this page`)
      imageSpec = page.imageSpec
      built = build(imageSpec)
    }
    if (imageSpec !== page.imageSpec) {
      console.log(`  p${page.pageNum} imageSpec updated (${specFix.reason})`)
      addReviewNote('image_spec_updated', `p${page.pageNum}: image spec rewritten to match corrected questions (${specFix.reason})`)
    }
    built.notes.forEach(([kind, message]) => addReviewNote(kind, message))

    return { ...page, imageSpec, questions: built.questions }
  })

  return { ...contentData, pages: correctedPages }
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Remove answers that leaked into an imageSpec, since the image prints the spec
 * verbatim on the STUDENT page: "= <answer>" after an equation ("1×2 = 2" ->
 * "1×2") and "– <word answer>" after a clue ("Silk producer – SPIN"). Numeric
 * answers are only stripped after "=", so data like "Monday – 4 acorns" stays.
 * Mutates and returns contentData; logs each strip. Pure otherwise — exported
 * for unit testing.
 */
export function stripAnswerLeaks(contentData) {
  for (const page of contentData?.pages ?? []) {
    if (!page.imageSpec) continue
    let spec = page.imageSpec
    for (const { answer } of page.questions ?? []) {
      const a = String(answer ?? '').trim()
      if (!a) continue
      spec = spec.replace(new RegExp(`\\s*=\\s*${escapeRegExp(a)}(?!\\w|\\.\\d)`, 'g'), '')
      if (a.length >= 3 && Number.isNaN(Number(a))) {
        spec = spec.replace(new RegExp(`\\s*[–—-]\\s*${escapeRegExp(a)}(?![\\w])`, 'gi'), '')
      }
    }
    if (spec !== page.imageSpec) {
      console.warn(`p${page.pageNum}: removed answers from imageSpec`)
      addReviewNote('answer_leak', `p${page.pageNum}: removed answers from the image spec — confirm none are printed on the page`)
      page.imageSpec = spec
    }
  }
  return contentData
}

/**
 * Generate every worksheet/activity page's Q&A + imageSpec on Groq, recheck it,
 * and attach it to the plan. Essential: brainstorm no longer writes questions,
 * so if Groq returns nothing after all attempts the run fails rather than
 * shipping pages without content.
 */
/**
 * Clock pages get their questions and answers from the drawn clocks (never from the
 * model, never rewritten by the recheck), so the key always matches the picture. A
 * clock block that is invalid is dropped so the page falls back to the image model.
 * Mutates contentData. Pure otherwise — exported for unit testing.
 */
export function applyClockQuestions(contentData) {
  for (const page of contentData.pages) {
    if (!page.clock) continue
    if (validateClock(page.clock).length > 0) {
      delete page.clock
      continue
    }
    page.questions = clockQuestions(page.clock)
    page.imageSpec = ''
  }
  return contentData
}

export async function generateContent(plan) {
  const contentPages = plan.pages.filter(p => p.type === 'worksheet' || p.type === 'activity')
  if (contentPages.length === 0) return plan
  // PAGE_RENDERER=hybrid / hybrid-only: structured layout specs instead of imageSpec (hybrid-content.js).
  if (isHybridRenderer()) return generateContentHybrid(plan, contentPages)

  const MAX_RETRIES = 2
  let contentData = null
  let best = null

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    const candidate = await fetchContent(plan, contentPages)
    if (!candidate) {
      if (attempt <= MAX_RETRIES) continue
      if (best) break
      throw new Error(`Q&A generation failed after ${MAX_RETRIES + 1} attempts — see "generateContent" warnings above`)
    }

    const repairNotes = repairCharts(candidate)
    const issues = validateSchema(candidate, contentPages, plan.packageType)
    if (isBetterAttempt(issues, best)) best = { data: candidate, issues, repairNotes }
    if (issues.length === 0) break
    console.warn(`generateContent schema (attempt ${attempt}/${MAX_RETRIES + 1}): ${issues.join(', ')}`)
  }

  contentData = best.data
  best.repairNotes.forEach(m => addReviewNote('chart_repaired', m))
  if (best.issues.length > 0) {
    // A blank answer prints as a blank line in the answer key, so it is never shippable.
    const blank = best.issues.filter(isEmptyAnswerIssue)
    if (blank.length > 0) {
      throw new Error(`Q&A content still has ${blank.length} empty answer(s) after ${MAX_RETRIES + 1} attempts: ${blank.join(', ')}`)
    }
    console.warn('generateContent: schema still invalid after retries — using best available content')
    addReviewNote('fallback', `Q&A content still had schema issues after retries: ${best.issues.join(', ')}`)
  }
  // Questions first so the recheck sees real ones, again after so a rewrite can't stick.
  applyClockQuestions(contentData)
  contentData = applyClockQuestions(stripAnswerLeaks(await validateAndCorrect(plan, contentData)))

  const slug = slugify(plan.setTitle)
  const date = new Date().toISOString().split('T')[0]
  try {
    mkdirSync(join('logs'), { recursive: true })
    writeFileSync(
      join('logs', `content-${date}-${slug}.json`),
      JSON.stringify(contentData, null, 2),
    )
    console.log(`Content saved: logs/content-${date}-${slug}.json`)
  } catch (err) {
    console.warn(`generateContent: failed to save JSON (${err.message})`)
  }

  const contentMap = new Map(contentData.pages.map(p => [p.pageNum, p]))
  const updatedPages = plan.pages.map(page => {
    const content = contentMap.get(page.pageNum)
    return content ? { ...page, content } : page
  })

  return { ...plan, pages: updatedPages }
}

/**
 * Legacy content (imageSpec + questions, the prompt above) for the hybrid pages that
 * never produced a valid layout: same attempts, chart repair, schema check, recheck
 * and answer-leak strip as generateContent. Returns [{ pageNum, ...content }] —
 * empty when Groq returns nothing (those pages render from their imagePrompt).
 */
export async function legacyContentForPages(plan, pages) {
  let best = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    const candidate = await fetchContent(plan, pages)
    if (!candidate) continue
    const repairNotes = repairCharts(candidate)
    const issues = validateSchema(candidate, pages, plan.packageType)
    if (isBetterAttempt(issues, best)) best = { data: candidate, issues, repairNotes }
    if (issues.length === 0) break
  }
  if (!best) return []
  best.repairNotes.forEach(m => addReviewNote('chart_repaired', m))
  if (best.issues.length) addReviewNote('fallback', `legacy Q&A content still had schema issues: ${best.issues.join(', ')}`)
  const wanted = new Set(pages.map(p => p.pageNum))
  best.data.pages = best.data.pages.filter(p => wanted.has(p.pageNum) && p.questions?.length && p.questions.every(q => String(q.answer ?? '').trim()))
  return stripAnswerLeaks(await validateAndCorrect(plan, best.data)).pages
}

/** generateContent for PAGE_RENDERER=hybrid. Deps injectable for tests. */
export async function generateContentHybrid(plan, contentPages, deps = {}) {
  const contentMap = await generateHybridContent(plan, contentPages, { legacy: legacyContentForPages, ...deps })
  if (contentMap.size === 0) throw new Error('Q&A generation failed: no hybrid or legacy content for any page')

  const slug = slugify(plan.setTitle)
  const date = new Date().toISOString().split('T')[0]
  try {
    mkdirSync(join('logs'), { recursive: true })
    writeFileSync(join('logs', `content-${date}-${slug}.json`), JSON.stringify({ pages: [...contentMap].map(([pageNum, c]) => ({ pageNum, ...c })) }, null, 2))
    console.log(`Content saved: logs/content-${date}-${slug}.json`)
  } catch (err) {
    console.warn(`generateContent: failed to save JSON (${err.message})`)
  }
  return { ...plan, pages: plan.pages.map(page => (contentMap.has(page.pageNum) ? { ...page, content: contentMap.get(page.pageNum) } : page)) }
}
