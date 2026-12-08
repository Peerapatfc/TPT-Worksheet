// Worksheet-quality fixes from the review of the "Fraction Equivalence Worksheets"
// set (hybrid-only run): equivalent MC distractors, vocab-only instructions on
// math pages, answer boxes on shade items, the chart key/frame, listing
// over-claims and missing review notes for fallbacks.
import { describe, it, expect, beforeEach } from 'vitest'
import { validateLayoutSpec, numericValue } from '../src/lib/layout/specs.js'
import { normalizeHybridPage, validateHybridPage } from '../src/steps/hybrid-content.js'
import { renderLayout } from '../src/lib/layout/index.js'
import { NBSP } from '../src/lib/layout/measure.js'
import { chartPageSvg, chartUnit } from '../src/lib/chart-page.js'
import { chartLayoutPageSvg, renderChartPageSvg } from '../src/lib/layout/chart.js'
import { assertLayout } from './helpers/layout.js'
import { sanitizeListingClaims } from '../src/steps/brainstorm.js'
import { buildReviewMessage } from '../src/lib/review-notes.js'
import { readFileSync } from 'node:fs'
import { callTool } from '../src/llm/tool-call.js'
import { reviewNotes, resetReviewNotes } from '../src/lib/review-notes.js'
import { generateHybridPages } from '../src/steps/hybrid-content.js'

describe('multiple choice: distractor equal to the answer', () => {
  const mc = (question, options, answer) => ({ questions: [{ num: 1, question, options, answer }] })

  it('parses fractions, mixed numbers, decimals and integers', () => {
    expect(numericValue('2/4')).toBe(0.5)
    expect(numericValue(' 3 / 6 ')).toBe(0.5)
    expect(numericValue('1 1/2')).toBe(1.5)
    expect(numericValue('0.5')).toBe(0.5)
    expect(numericValue('.5')).toBe(0.5)
    expect(numericValue('4')).toBe(4)
    expect(numericValue('-2')).toBe(-2)
    expect(numericValue('1/0')).toBeNull()
    expect(numericValue('Mars')).toBeNull()
    expect(numericValue('2/4 of a pizza')).toBeNull()
  })

  it('rejects a question with two options equal to 1/2', () => {
    const errs = validateLayoutSpec('multiple_choice', mc('Which fraction equals 1/2?', ['2/4', '1/3', '3/6', '2/3'], 'A'))
    expect(errs.join(' | ')).toMatch(/questions\[0\].*"3\/6".*equal to the answer "2\/4"/)
  })

  it('rejects a decimal or mixed-number distractor equal to the answer', () => {
    expect(validateLayoutSpec('multiple_choice', mc('Which is the same as 3/2?', ['1 1/2', '1.5', '2'], 'A')).join()).toMatch(/equal to the answer/)
    expect(validateLayoutSpec('multiple_choice', mc('Which equals 2?', ['4/2', '2', '3'], 'B')).join()).toMatch(/equal to the answer/)
  })

  it('keeps distractors that are equal to each other but not to the answer', () => {
    expect(validateLayoutSpec('multiple_choice', mc('Which fraction is NOT equal to 1/2?', ['2/4', '3/6', '1/3'], 'C'))).toEqual([])
  })

  it('keeps form questions where an equal value in another form is a fair distractor', () => {
    expect(validateLayoutSpec('multiple_choice', mc('What is 4/8 in simplest form?', ['1/2', '2/4', '4/8'], 'A'))).toEqual([])
    expect(validateLayoutSpec('multiple_choice', mc('Write 3/2 as a mixed number.', ['1 1/2', '3/2', '2 1/2'], 'A'))).toEqual([])
  })

  it('keeps ordinary non-numeric questions valid', () => {
    expect(validateLayoutSpec('multiple_choice', mc('Which planet has rings?', ['Saturn', 'Mars'], 'A'))).toEqual([])
  })

  it('fails the hybrid page so the existing retry re-asks Groq', () => {
    const raw = {
      pageNum: 6, layout: 'multiple_choice', title: 'Fraction Equivalence Multiple Choice',
      questions: [
        { question: 'Which fraction equals 1/2?', options: ['2/4', '1/3', '3/6', '2/3'], answer: 'A' },
        { question: 'Which fraction equals 1/3?', options: ['2/6', '1/4', '2/5'], answer: 'A' },
        { question: 'Which fraction equals 3/4?', options: ['6/8', '3/8', '4/6'], answer: 'A' },
        { question: 'Which fraction equals 2/5?', options: ['4/10', '2/10', '5/2'], answer: 'A' },
      ],
    }
    const issues = validateHybridPage(normalizeHybridPage(raw))
    expect(issues.join(' | ')).toMatch(/equal to the answer/)
  })
})

describe('matching / sorting instructions follow the page content', () => {
  const svgText = (svg) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join(' ').replace(new RegExp(NBSP, 'g'), ' ')
  const mathPlan = { setTitle: 'Fraction Equivalence Worksheets', gradeLevel: 'Grade 4', subject: 'Math', themeColor: '#1B4F8A', pageCount: 25 }
  const pg = (pageNum, title) => ({ pageNum, type: 'worksheet', filename: title.toLowerCase().replace(/\W+/g, '-'), content: { title } })
  const pairs = { pairs: [{ term: '1/2', match: '2/4' }, { term: '1/3', match: '2/6' }, { term: '3/4', match: '6/8' }, { term: '2/5', match: '4/10' }] }
  const sort = { categories: ['Less than 1/2', 'More than 1/2'], items: [{ word: '1/3', category: 'Less than 1/2' }, { word: '1/4', category: 'Less than 1/2' }, { word: '3/4', category: 'More than 1/2' }, { word: '5/6', category: 'More than 1/2' }] }

  it('a math matching page gets the neutral instruction, not word/meaning', () => {
    const text = svgText(renderLayout('matching', mathPlan, pg(3, 'Equivalent Fraction Matching'), pairs).svg)
    expect(text).toContain('Match each item on the left to its partner on the right.')
    expect(text).not.toMatch(/\bword\b|meaning/i)
  })

  it('a vocabulary matching page keeps the word/meaning wording', () => {
    const text = svgText(renderLayout('matching', mathPlan, pg(3, 'Fraction Vocabulary Words'), pairs).svg)
    expect(text).toContain('Draw a line from each word to its meaning.')
  })

  it('a math sorting page sorts items into groups, not words', () => {
    const text = svgText(renderLayout('sorting', mathPlan, pg(5, 'Comparing Fractions Sorting'), sort).svg)
    expect(text).toContain('Sort each item into the correct group.')
    expect(text).toContain('Items to Sort')
    expect(text).not.toMatch(/\bwords?\b/i)
  })

  it('a word-family sorting page keeps the word wording', () => {
    const text = svgText(renderLayout('sorting', mathPlan, pg(5, 'Sort the Word Families'), sort).svg)
    expect(text).toContain('Read each word in the box.')
    expect(text).toContain('Words to Sort')
  })

  it('a page-provided instruction wins', () => {
    const text = svgText(renderLayout('matching', mathPlan, pg(3, 'Equivalent Fraction Matching'), { ...pairs, instruction: 'Match each fraction to an equivalent fraction.' }).svg)
    expect(text).toContain('Match each fraction to an equivalent fraction.')
  })
})

describe('shapes: no answer box on shade items', () => {
  const plan = { setTitle: 'Fraction Equivalence Worksheets', gradeLevel: 'Grade 4', subject: 'Math', themeColor: '#1B4F8A', pageCount: 25 }
  const pg = { pageNum: 9, type: 'worksheet', filename: 'shade-and-simplify-fractions', content: { title: 'Shade and Simplify Fractions' } }
  const shade = (parts, shaded) => ({ kind: 'fraction', shape: 'bar', parts, shaded, ask: 'shade' })
  const name = (parts, shaded) => ({ kind: 'fraction', shape: 'circle', parts, shaded, ask: 'name' })
  const answers = (out) => out.boxes.filter(b => b.kind === 'answer')

  it('draws an answer box only for the items that are not shaded', () => {
    const out = renderLayout('shapes', plan, pg, { items: [shade(4, 2), name(6, 3), shade(8, 6), name(3, 1)] })
    expect(answers(out)).toHaveLength(2)
  })

  it('an all-shade page has no answer boxes and does not mention a box', () => {
    const out = renderLayout('shapes', plan, pg, { items: [shade(4, 2), shade(6, 3), shade(8, 6)] })
    expect(answers(out)).toHaveLength(0)
    const text = [...out.svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join(' ')
    expect(text).not.toMatch(/\bbox\b/)
  })
})

describe('chart page: key text and shared frame', () => {
  const plan = { setTitle: 'Fraction Equivalence Worksheets', gradeLevel: 'Grade 4', subject: 'Math', themeColor: '#1B4F8A', pageCount: 25 }
  const qs = [1, 2, 3, 4, 5].map(n => ({ num: n, question: `How many pizzas did Class ${n} share?`, answer: String(n) }))
  const chartPage = (chart, questions = qs) => ({ pageNum: 16, type: 'worksheet', filename: 'fraction-equivalence-picture-graph', content: { title: 'Fraction Equivalence Picture Graph', chart, questions } })
  const picto = (unit, values = [3, 5, 2, 4]) => ({ type: 'pictograph', title: 'Pizzas Shared', icon: 'circle', unit, categories: values.map((value, i) => ({ label: `Class ${i + 1}`, value })) })
  const texts = (svg) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1])
  const count = (svg, cls) => (svg.match(new RegExp(`class="${cls}"`, 'g')) ?? []).length

  it('chartUnit strips a key sentence the model wrote into the unit', () => {
    expect(chartUnit('Each circle = 1 item')).toBe('item')
    expect(chartUnit('each star = 1 pizza')).toBe('pizza')
    expect(chartUnit('= 1 apple')).toBe('apple')
    expect(chartUnit('1 book')).toBe('book')
    expect(chartUnit('acorns')).toBe('acorns')
    expect(chartUnit('')).toBe('')
    expect(chartUnit(undefined)).toBe('')
  })

  it('the pictograph key says "Each <icon> = 1 <unit>" once', () => {
    for (const svg of [chartPageSvg(plan, chartPage(picto('Each circle = 1 item'))), renderChartPageSvg(plan, chartPage(picto('Each circle = 1 item')))]) {
      const t = texts(svg)
      expect(t).toContain('Each')
      expect(t).toContain('= 1 item')
      expect(t.join(' ')).not.toMatch(/Each circle|= 1 Each|=.*=/)
      expect(count(svg, 'chart-key')).toBe(1)
    }
  })

  it('uses the same frame/header as the other hybrid layout pages', () => {
    const svg = renderChartPageSvg(plan, chartPage(picto('pizzas')))
    const t = texts(svg).join(' ').replace(new RegExp(NBSP, 'g'), ' ')
    expect(t).toContain('Name:')
    expect(t).toContain('Grade 4 | Worksheet: Fraction Equivalence Picture Graph')
    expect(t).toContain('Use the picture graph to answer the questions.')
    expect(t).toContain('How many pizzas did Class 3 share?')
    expect(count(svg, 'chart-icon')).toBe(14)
  })

  it('places the chart and questions without overlap, icons inside the content column', () => {
    const out = chartLayoutPageSvg(plan, chartPage(picto('pizzas', [12, 11, 3, 12, 7, 9])))
    assertLayout(out)
    const icons = [...out.svg.matchAll(/<circle cx="([\d.]+)" cy="[\d.]+" r="([\d.]+)" [^>]*class="chart-icon"/g)]
    expect(icons).toHaveLength(54)
    // the 12-icon rows stay inside the content column (they used to run off the right edge)
    for (const [, cx, r] of icons) expect(Number(cx) + Number(r)).toBeLessThanOrEqual(906)
  })

  it('the legacy page keeps 12-icon rows inside its chart box too', () => {
    const svg = chartPageSvg(plan, chartPage(picto('pizzas', [12, 11, 3, 12, 7, 9])))
    for (const [, cx, r] of svg.matchAll(/<circle cx="([\d.]+)" cy="[\d.]+" r="([\d.]+)" [^>]*class="chart-icon"/g)) expect(Number(cx) + Number(r)).toBeLessThanOrEqual(944)
  })

  it('renders bar and table charts in the new frame too', () => {
    const bar = renderChartPageSvg(plan, chartPage({ type: 'bar', title: 'Pizzas', unit: 'Each bar = 1 pizza', categories: [{ label: 'A', value: 4 }, { label: 'B', value: 7 }] }))
    expect(count(bar, 'chart-bar')).toBe(2)
    expect(bar).toContain('Number of pizza')
    const table = renderChartPageSvg(plan, chartPage({ type: 'table', title: 'Pizzas', labelHeader: 'Class', valueHeader: 'Pizzas', categories: [{ label: 'A', value: 4 }, { label: 'B', value: 7 }] }))
    expect(count(table, 'chart-row')).toBe(2)
    expect(table).toContain('Name:')
  })

  it('falls back to the legacy chart page when the questions cannot fit', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ num: i + 1, question: `A long question number ${i + 1} about the picture graph that wraps over a few lines of text on the page?`, answer: 'A sentence-long answer that needs writing lines under the question.' }))
    const svg = renderChartPageSvg(plan, chartPage(picto('pizzas'), many))
    expect(svg).toContain('Page 16 of 25')
  })
})

describe('listing over-claims (sanitizeListingClaims)', () => {
  const pages = () => [
    { pageNum: 1, type: 'cover', filename: 'cover', imagePrompt: 'Cover with number lines and puzzles' },
    { pageNum: 2, type: 'worksheet', filename: 'equivalent-fraction-matching', imagePrompt: 'number line', content: { title: 'Equivalent Fraction Matching', layout: 'matching', pairs: [{ term: '1/2', match: '2/4' }] } },
    { pageNum: 3, type: 'worksheet', filename: 'fraction-multiple-choice', content: { title: 'Fraction Multiple Choice', layout: 'multiple_choice', questions: [{ num: 1, question: 'Which fraction equals 1/2?', answer: 'A' }] } },
    { pageNum: 4, type: 'answer_key', filename: 'answer_key_page_1', content: null },
  ]
  const plan = (description, keywords = [], over = {}) => ({
    educationStandards: { framework: 'CCSS', codes: ['CCSS.MATH.CONTENT.4.NF.A.1'] },
    tptListing: { title: 'Fraction Equivalence Worksheets | Grade 4', description, keywords },
    pages: pages(),
    ...over,
  })

  it('drops standard codes the plan does not list, keeps listed ones (short or full form)', () => {
    const p = plan('Practice equivalent fractions. Aligned to CCSS 4.NF.A.1, 4.NF.A.2 and 4.NF.B.3. Answer keys included.', ['4.NF.A.1', '4.NF.B.3 worksheets', 'fractions'])
    const removed = sanitizeListingClaims(p)
    expect(p.tptListing.description).toBe('Practice equivalent fractions. Aligned to CCSS 4.NF.A.1. Answer keys included.')
    expect(p.tptListing.keywords).toEqual(['4.NF.A.1', 'fractions'])
    expect(removed.join(' ')).toMatch(/4\.NF\.A\.2/)
  })

  it('drops every code when the plan has none, and NGSS codes too', () => {
    const p = plan('Fun fractions (4.NF.A.1). Also covers 3-LS1-1. Great review.', [], { educationStandards: { framework: null, codes: [] } })
    sanitizeListingClaims(p)
    expect(p.tptListing.description).toBe('Fun fractions. Great review.')
  })

  it('removes sentences, bullets and keywords claiming features no page has', () => {
    const p = plan('Students master equivalent fractions.\n• Number line practice for every skill\n• Matching and multiple choice pages\nIncludes word problems and fun puzzles! Answer keys included.', ['number line worksheets', 'fraction matching', 'word search', 'fractions'])
    const removed = sanitizeListingClaims(p)
    expect(p.tptListing.description).toBe('Students master equivalent fractions.\n• Matching and multiple choice pages\nAnswer keys included.')
    expect(p.tptListing.keywords).toEqual(['fraction matching', 'fractions'])
    expect(removed.length).toBeGreaterThanOrEqual(4)
  })

  it('keeps a feature claim when a page actually has it (filename, title, layout or content)', () => {
    const p = plan('Includes number line practice. Solve word problems. A coloring page too. Cut and paste fun.', ['number line', 'word problems', 'coloring', 'cut and paste'])
    p.pages[1].filename = 'fractions-on-a-number-line'
    p.pages[2].content.questions[0].question = 'Word problem: Sam ate 2/4 of a pizza. Which fraction equals 2/4?'
    p.pages.push({ pageNum: 5, type: 'activity', filename: 'fraction-art', content: { title: 'Fraction Art', layout: 'activity_art' } })
    p.pages.push({ pageNum: 6, type: 'activity', filename: 'cut-and-paste-sort', content: { title: 'Sort', layout: 'sorting' } })
    const before = structuredClone(p.tptListing)
    expect(sanitizeListingClaims(p)).toEqual([])
    expect(p.tptListing).toEqual(before)
  })

  it('never empties the description', () => {
    const p = plan('Fun puzzles and number line games!', ['puzzles'])
    sanitizeListingClaims(p)
    expect(p.tptListing.description).toBe('Fun puzzles and number line games!')
    expect(p.tptListing.keywords).toEqual([])
  })

  it('does nothing without a listing or pages', () => {
    expect(sanitizeListingClaims({})).toEqual([])
    expect(sanitizeListingClaims({ tptListing: { description: 'Puzzles.' } })).toEqual([])
  })
})

describe('listing removals reach the review summary', () => {
  it('has a listing section', () => {
    const text = buildReviewMessage('Fractions', [{ kind: 'listing', message: 'keyword "puzzles"' }], 0)
    expect(text).toMatch(/Listing claims removed.*\(1\):\n• keyword "puzzles"/)
  })

  it('run-pipeline sanitizes the listing after content generation', () => {
    const src = readFileSync(new URL('../src/run-pipeline.js', import.meta.url), 'utf8')
    const gen = src.indexOf('await generateContent(plan)')
    const san = src.indexOf('sanitizeListingClaims(planWithContent)')
    expect(gen).toBeGreaterThan(0)
    expect(san).toBeGreaterThan(gen)
    expect(src.indexOf('await uploadDrive(')).toBeGreaterThan(san)
  })
})

describe('review notes for fallbacks', () => {
  beforeEach(() => resetReviewNotes())
  const toolResult = (servedBy) => {
    const r = { choices: [{ message: { tool_calls: [{ function: { name: 't', arguments: '{"ok":true}' } }] } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }
    if (servedBy) Object.defineProperty(r, 'servedBy', { value: servedBy, enumerable: false })
    return r
  }
  const client = (servedBy) => ({ chat: { completions: { create: async () => toolResult(servedBy) } } })
  const tool = { type: 'function', function: { name: 't', parameters: { type: 'object' } } }
  const call = (c, step) => callTool(c, { model: 'openai/gpt-oss-120b', messages: [], tool, step, label: 'Groq' })

  it('notes a Groq call answered by Gemini once per step', async () => {
    await call(client('gemini-3.5-flash-lite'), 'content')
    await call(client('gemini-3.5-flash-lite'), 'content')
    await call(client('gemini-3.5-flash-lite'), 'content_recheck')
    await call(client(null), 'validate_page')
    const notes = reviewNotes().filter(n => n.kind === 'fallback')
    expect(notes).toHaveLength(2)
    expect(notes[0].message).toMatch(/content: Groq daily limit.*gemini-3\.5-flash-lite/)
    expect(notes[1].message).toMatch(/^content_recheck:/)
  })

  it('a plain Groq answer adds no note', async () => {
    await call(client(null), 'content')
    expect(reviewNotes()).toEqual([])
  })

  it('notes a hybrid page whose layout was inferred, not given', async () => {
    const plan = { setTitle: 'Fraction Equivalence Worksheets', gradeLevel: 'Grade 4', subject: 'Math', packageType: 'small', themeColor: '#1B4F8A', pageCount: 6 }
    const pages = [2, 3].map(n => ({ pageNum: n, type: 'worksheet', filename: `fraction-quiz-${n}`, imagePrompt: 'Fraction quiz' }))
    const qs = (n) => [1, 2, 3, 4, 5].map(k => ({ question: `What is ${k} + ${n}?`, options: [String(k + n), String(k + n + 1), String(k + n + 2)], answer: 'A' }))
    const fetchChunk = async (_p, group) => group.map(g => (g.pageNum === 2
      ? { pageNum: 2, title: 'Fraction Quiz', questions: qs(2) } // no layout → inferred multiple_choice
      : { pageNum: 3, title: 'Fraction Quiz Two', layout: 'multiple_choice', questions: qs(30) }))
    const { pages: out, failed } = await generateHybridPages(plan, pages, { fetchChunk })
    expect(failed).toEqual([])
    expect(out.size).toBe(2)
    const notes = reviewNotes().filter(n => n.kind === 'layout_inferred')
    expect(notes.map(n => n.message)).toEqual([expect.stringMatching(/^p2: .*inferred multiple_choice/)])
  })
})
