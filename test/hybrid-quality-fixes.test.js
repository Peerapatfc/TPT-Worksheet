import { describe, it, expect, beforeEach } from 'vitest'
import {
  normalizeHybridPage, validateHybridPage, generateHybridPages, buildHybridContentPrompt,
  isPictureDetailTask, isPictureDependent, repairActivityArt, normalizeChart, sameCategory, sortingHint,
} from '../src/steps/hybrid-content.js'
import { reviewNotes, resetReviewNotes } from '../src/lib/review-notes.js'
import { activityArtCollar, chartVariants, chartGood, sortingPlantStringCats, sortingPlantNoCats, sortingFigurative } from './fixtures/hybrid-observed-failures.js'

const plan = { setTitle: 'Test Set', gradeLevel: 'Grade 2', subject: 'Science', packageType: 'small', themeColor: '#2E7D32', pageCount: 12 }
const page = (pageNum, filename, imagePrompt, type = 'worksheet') => ({ pageNum, type, filename, imagePrompt })
const opts = (p = page(2, 'x', '')) => ({ packageType: 'small', plan, page: { ...p, title: 'T' } })
const issuesOf = (raw) => validateHybridPage(normalizeHybridPage(raw), opts())

beforeEach(() => resetReviewNotes())

describe('activity_art: tasks must work on any picture', () => {
  it('flags tasks that name a drawn detail, a part colour, an object drawn on it, or an unstated count', () => {
    for (const t of ["Color the cat's collar blue", "Colour the bee's wings.", 'Colour the wings of the butterfly.', 'Colour the spots on the ladybug.', 'Draw a hat on the cat.', 'Use blue for the sky.', 'Count the spots on the cat.', 'How many petals are there?']) {
      expect(isPictureDetailTask(t), t).toBe(true)
    }
    for (const t of ['Colour the picture.', 'Colour the biggest thing.', 'Write one word about the picture.', 'Draw 3 stars around it.', 'Write the word cat three times.', 'Count to 10 and write the numbers.', 'Colour the background.', 'Draw a sun in the sky.', 'Colour the picture of the cat.']) {
      expect(isPictureDetailTask(t), t).toBe(false)
    }
  })

  it('the stricter check is activity_art only (questions pages keep isPictureDependent)', () => {
    expect(isPictureDependent('How many legs does a spider have?')).toBe(false)
    const q = normalizeHybridPage({ layout: 'questions', questions: ["What colour is a zebra's mane?", 'What is 2+2?', 'What is 3+3?', 'What is 4+4?'].map((question, i) => ({ num: i + 1, question, answer: '1' })) })
    expect(validateHybridPage(q, opts())).toEqual([])
  })

  it('observed failure: rejected with the any-picture hint first, naming each bad task', () => {
    const issues = issuesOf(activityArtCollar)
    expect(issues[0]).toMatch(/^activity_art tasks must work on ANY picture of the subject .*"Colour the biggest thing\."/)
    expect(issues).toContain('task 2 depends on the picture: "Color the cat\'s collar blue"')
    expect(issues).toContain('task 3 depends on the picture: "Count the spots on the cat."')
    expect(issues.some(i => i.startsWith('task 1'))).toBe(false)
  })

  it('repairActivityArt drops only the bad tasks and resets a bad instruction', () => {
    const n = repairActivityArt(normalizeHybridPage({ ...activityArtCollar, instruction: 'Colour the cat\'s tail orange.' }))
    expect(n.spec.tasks).toEqual(['Write the word cat three times.'])
    expect(n.spec.instruction).toBe('Colour the picture.')
    expect(n.repairs.at(-1)).toMatch(/dropped 2 task\(s\) and replaced the instruction/)
    expect(validateHybridPage(n, opts())).toEqual([])
    expect(repairActivityArt(normalizeHybridPage({ ...activityArtCollar, tasks: ['Write the word cat.'] }))).toBeNull()
  })

  it('retry carries the hint; a page still failing after every attempt ships repaired, not as legacy', async () => {
    const seen = []
    const fetchChunk = async (_p, _g, feedback) => { seen.push(feedback.get(5)); return [activityArtCollar] }
    const { pages, failed } = await generateHybridPages(plan, [page(5, 'colour-cat', 'Colouring page: a cat', 'activity')], { fetchChunk })
    expect(failed).toEqual([])
    expect(seen[1][0]).toMatch(/ANY picture/)
    const c = pages.get(5).content
    expect(c.layout).toBe('activity_art')
    expect(c.spec.tasks).toEqual(['Write the word cat three times.'])
    expect(reviewNotes().some(r => /activity_art tasks kept naming details/.test(r.message ?? r.text ?? JSON.stringify(r)))).toBe(true)
  })

  it('prompt states the any-picture rule with examples', () => {
    const p = buildHybridContentPrompt(plan, [page(5, 'colour-cat', 'Colouring page: a cat', 'activity')])
    expect(p).toMatch(/every task must work on ANY picture of the subject/)
    expect(p).toMatch(/Colour the cat's collar blue/)
  })
})

describe('chart: chart object recovered or re-asked with its exact shape', () => {
  it.each(Object.entries(chartVariants).filter(([k]) => k !== 'missing'))('%s → a valid chart', (_k, raw) => {
    const n = normalizeHybridPage(raw)
    expect(validateHybridPage(n, opts())).toEqual([])
    expect(n.spec.chart.categories.every(c => Number.isInteger(c.value))).toBe(true)
  })

  it('normalizes types, lifts page-level data and notes it; over-limit untyped chart becomes a table', () => {
    expect(normalizeChart(chartVariants.aliasMap).chart).toMatchObject({ type: 'bar', title: 'Favourite Fruit', categories: [{ label: 'Apples', value: 5 }, { label: 'Bananas', value: 3 }, { label: 'Pears', value: 2 }] })
    const l = normalizeHybridPage(chartVariants.lifted)
    expect(l.spec.chart).toMatchObject({ type: 'pictograph', icon: 'star' })
    expect(l.repairs.join()).toMatch(/moved into it/)
    const t = normalizeHybridPage(chartVariants.noTypeOverLimit)
    expect(t.spec.chart.type).toBe('table')
    expect(t.repairs.join()).toMatch(/type missing.*bar/)
    expect(t.repairs.join()).toMatch(/drawn as a table/)
    expect(normalizeChart({ layout: 'chart', chart: null })).toBeNull()
    expect(normalizeChart({ layout: 'chart', chart: 'not json' })).toBeNull()
  })

  it('observed failure "chart missing": hint first, with the exact shape and limits', () => {
    const issues = issuesOf(chartVariants.missing)
    expect(issues[0]).toMatch(/^chart missing — return "chart": \{"type": "pictograph" \| "bar" \| "table".*"categories": \[\{"label": "Apples", "value": 4\}.*whole-number values \(pictograph ≤6 categories and ≤12, bar ≤6 and ≤20, table ≤8 rows\)/)
    const bad = issuesOf({ ...chartGood, chart: { type: 'pie', categories: [] } })
    expect(bad[0]).toMatch(/chart type "pie"/)
    expect(bad[1]).toMatch(/^chart must be "chart": \{"type"/)
  })

  it('retry: a chart page without a chart is re-asked with the shape, then ships the code-drawn chart', async () => {
    const seen = []
    let call = 0
    const fetchChunk = async (_p, _g, feedback) => { seen.push(feedback.get(4)); return [call++ ? chartGood : chartVariants.missing] }
    const { pages, failed } = await generateHybridPages(plan, [page(4, 'fruit-graph', 'A picture graph of favourite fruit')], { fetchChunk })
    expect(failed).toEqual([])
    expect(seen[1][0]).toMatch(/^chart missing — return "chart"/)
    expect(pages.get(4).content.chart.type).toBe('pictograph')
  })
})

describe('sorting: categories normalized, leftovers dropped, precise hint', () => {
  it('sameCategory: case, spacing, punctuation and plural only', () => {
    expect(sameCategory('Similes', 'simile')).toBe(true)
    expect(sameCategory(' Living  Things ', 'living thing')).toBe(true)
    expect(sameCategory('Classes', 'class')).toBe(true)
    expect(sameCategory('Butterflies', 'butterfly')).toBe(true)
    expect(sameCategory('Simile', 'Metaphor')).toBe(false)
    expect(sameCategory('Living', 'Living Things')).toBe(false)
  })

  it('observed Gemini failure: a "Seed, Sprout, Flower" string is the heading list; plural/case item categories map onto it', () => {
    const n = normalizeHybridPage(sortingPlantStringCats)
    expect(n.spec.categories).toEqual(['Seed', 'Sprout', 'Flower'])
    expect(n.spec.items.map(i => i.category)).toEqual(['Seed', 'Seed', 'Sprout', 'Sprout', 'Flower', 'Flower'])
    expect(n.repairs.join()).toMatch(/matched to the listed heading/)
    expect(validateHybridPage(n, opts())).toEqual([])
  })

  it('no heading list: the items\' categories are used when they form a valid set', () => {
    const n = normalizeHybridPage(sortingPlantNoCats)
    expect(n.spec.categories).toEqual(['Seeds', 'Sprouts', 'Flowers'])
    expect(validateHybridPage(n, opts())).toEqual([])
    // one category used once → not a valid set → re-asked with the empty-list hint first
    const bad = normalizeHybridPage({ layout: 'sorting', sortItems: [{ word: 'dog', category: 'Living' }, { word: 'cat', category: 'Living' }, { word: 'rock', category: 'Nonliving' }] })
    expect(bad.spec.categories).toEqual([])
    expect(validateHybridPage(bad, opts())[0]).toMatch(/^sorting: "categories" was empty — return 2–3 column headings as a list of strings/)
  })

  it('category → words map and [{category, words}] shapes are read as items', () => {
    const a = normalizeHybridPage({ layout: 'sorting', categories: ['Living', 'Nonliving'], sortItems: { Living: ['dog', 'tree', 'bird'], Nonliving: ['rock', 'cup', 'chair'] } })
    expect(a.spec.items).toHaveLength(6)
    const b = normalizeHybridPage({ layout: 'sorting', categories: [{ name: 'Living' }, { name: 'Nonliving' }], sortItems: [{ category: 'Living', words: ['dog', 'tree', 'bird'] }, { category: 'nonliving', words: ['rock', 'cup', 'chair'] }] })
    expect(b.spec.categories).toEqual(['Living', 'Nonliving'])
    expect(validateHybridPage(b, opts())).toEqual([])
  })

  it('observed Groq failure: plurals re-filed, unlisted categories and sentences dropped when ≥6 good remain', () => {
    const n = normalizeHybridPage(sortingFigurative)
    expect(n.spec.items.map(i => i.word)).toEqual(['as busy as a bee', 'time is money', 'as cold as ice', 'a night owl', 'like a rocket', 'a heart of gold'])
    expect(n.spec.items.map(i => i.category)).toEqual(['Simile', 'Metaphor', 'Simile', 'Metaphor', 'Simile', 'Metaphor'])
    expect(validateHybridPage(n, opts())).toEqual([])
  })

  it('too few good items: hint first, with the exact list and 2 good / 2 bad examples from the page', () => {
    const raw = { ...sortingFigurative, sortItems: sortingFigurative.sortItems.slice(0, 5) }
    const issues = issuesOf(raw)
    expect(issues[0]).toBe(sortingHint(normalizeHybridPage(raw).spec))
    expect(issues[0]).toMatch(/exactly one of "Simile", "Metaphor"/)
    expect(issues[0]).toMatch(/Good: \{"word": "as busy as a bee", "category": "Simile"\}, \{"word": "time is money", "category": "Metaphor"\}\./)
    expect(issues[0]).toMatch(/Bad: \{"word": "The wind whispered.*\(a sentence, not 1–3 words.*\{"word": "the leaves danced", "category": "Personification"\} \(category not in the list\)$/)
  })
})

// ── Live snowflake set (run 46813592587): undrawn references, off-theme art, title/chart mismatch ──
import { rewriteUndrawnRef, repairUndrawnRefs, fitPageTitle, hybridPageContent } from '../src/steps/hybrid-content.js'
import { pageIllustrationSubject, setThemeSubject, buildPageIllustrationPrompt } from '../src/lib/illustrations.js'
import { fitChartIcon, fitChartTypeWords, iconSvg } from '../src/lib/chart-page.js'

const snowPlan = { setTitle: 'Snowflake Symmetry and Shapes Worksheets', gradeLevel: 'Grade 4', subject: 'Math', packageType: 'small', themeColor: '#1B4F8A', pageCount: 12 }
const snowQs = [
  'A regular hexagon is drawn. How many lines of symmetry does it have?',
  'A right triangle (no equal sides) is shown. How many lines of symmetry does it have?',
  'A regular octagon is displayed. How many lines of symmetry does it have?',
  'A kite shape (two pairs of equal adjacent sides) is drawn. How many lines of symmetry does it have?',
  'A circle is shown. How many lines of symmetry does it have?',
]

describe('questions about a picture that is not drawn (snowflake p7)', () => {
  it('rewrites the simple "A <shape> is drawn. … does it have?" lead in code', () => {
    expect(rewriteUndrawnRef(snowQs[0])).toBe('How many lines of symmetry does a regular hexagon have?')
    expect(rewriteUndrawnRef(snowQs[1])).toBe('How many lines of symmetry does a right triangle (no equal sides) have?')
    expect(rewriteUndrawnRef(snowQs[4])).toBe('How many lines of symmetry does a circle have?')
    // Not trivially safe → left for validation to reject.
    expect(rewriteUndrawnRef('A shape is drawn. Name it.')).toBeNull()
    expect(rewriteUndrawnRef('The figure is shown. How many sides does it have?')).toBeNull()
  })

  it('normalizeHybridPage repairs the page and records it; the page then validates', () => {
    const raw = { layout: 'questions', questions: snowQs.map((question, i) => ({ num: i + 1, question, answer: '6' })) }
    const n = normalizeHybridPage(raw)
    expect(n.questions[0].question).toBe('How many lines of symmetry does a regular hexagon have?')
    expect(n.repairs.join(' ')).toMatch(/rewrote 5 question/)
    expect(validateHybridPage(n, { packageType: 'small', plan: snowPlan, page: { pageNum: 7, title: 'Lines of Symmetry' } })).toEqual([])
  })

  it('rejects an unrewritable reference on every layout that draws nothing, with the words-only hint', () => {
    const q = (question) => ({ num: 1, question, answer: 'x' })
    const qs = ['Look at the shapes. Which has 4 sides?', 'A shape is drawn. Name it.', 'What is 2+2?', 'What is 3+3?'].map((question, i) => ({ ...q(question), num: i + 1 }))
    const issues = validateHybridPage(normalizeHybridPage({ layout: 'questions', questions: qs }), opts())
    expect(issues[0]).toMatch(/^nothing is drawn on this page/)
    expect(issues.filter(i => /depends on the picture/.test(i))).toHaveLength(2)
    const mc = normalizeHybridPage({ layout: 'multiple_choice', questions: ['A square is shown. Which name fits?', 'b', 'c'].map((question, i) => ({ num: i + 1, question, options: ['x', 'y'], answer: 'A' })) })
    expect(validateHybridPage(mc, opts()).some(i => /depends on the picture/.test(i))).toBe(true)
  })

  it('shapes layout items (drawn by code) and chart questions are not rejected', () => {
    const shapes = normalizeHybridPage({ layout: 'shapes', items: [1, 2, 3, 4].map(() => ({ kind: 'polygon', shape: 'hexagon', ask: 'sides' })) })
    expect(validateHybridPage(shapes, { packageType: 'small' }).some(i => /depends on the picture|nothing is drawn/.test(i))).toBe(false)
    expect(repairUndrawnRefs(shapes)).toBe(shapes)
    const chart = normalizeHybridPage({ layout: 'chart', chart: { type: 'bar', categories: [{ label: 'A', value: 3 }, { label: 'B', value: 5 }] }, questions: ['How many are shown for A?', 'b', 'c', 'd'].map((question, i) => ({ num: i + 1, question, answer: '3' })) })
    expect(validateHybridPage(chart, { packageType: 'small' }).some(i => /depends on the picture/.test(i))).toBe(false)
  })
})

describe('page illustrations are anchored to the set theme (snowflake pp 4,5,7,8,12)', () => {
  const offTheme = ['a bear and child at a table', 'fruit and gems', 'happy faces with clocks', 'a chalkboard with animals', 'a squirrel holding an acorn']
  it('never uses animals/people from page words; theme word present; deterministic by page', () => {
    for (const pageNum of [4, 5, 7, 8, 12]) {
      for (const subj of offTheme) {
        const s = pageIllustrationSubject(snowPlan, { pageNum, content: { title: 'Symmetry Questions', illustrationSubject: subj } })
        expect(s).toMatch(/snowflake/)
        expect(s).not.toMatch(/bear|child|face|animal|squirrel|people|kid|fruit|gem|clock/i)
        expect(pageIllustrationSubject(snowPlan, { pageNum, content: { title: 'Symmetry Questions', illustrationSubject: subj } })).toBe(s)
      }
      expect(buildPageIllustrationPrompt(pageIllustrationSubject(snowPlan, { pageNum }))).toMatch(/snowflake/)
    }
    // Varies across pages, but only a few distinct prompts per run (the cache stays effective).
    const set = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(pageNum => pageIllustrationSubject(snowPlan, { pageNum })))
    expect(set.size).toBeGreaterThan(1)
    expect(set.size).toBeLessThanOrEqual(4)
  })
  it('keeps an on-theme page subject; abstract maths sets keep topic objects; a season alone is no theme', () => {
    expect(pageIllustrationSubject(snowPlan, { pageNum: 3, content: { title: 'x', illustrationSubject: 'a snowflake and mittens' } })).toBe('a snowflake and mittens')
    expect(setThemeSubject({ setTitle: 'Fraction Equivalence Worksheets' }).variants[0]).toMatch(/pizza/)
    expect(setThemeSubject({ setTitle: 'Autumn Math Adventures' })).toBeNull()
  })
})

describe('chart title and wording match what is drawn (snowflake p9, p10)', () => {
  const table = { type: 'table', title: 'High Temperatures for the Week', categories: [{ label: 'Monday', value: 30 }, { label: 'Tuesday', value: 35 }] }
  it('a bar-graph title over a table says Table', () => {
    expect(fitPageTitle('Temperature Bar Graph', 'chart', { chart: table })).toBe('Temperature Table')
    expect(fitPageTitle('Snowfall Pictograph', 'chart', { chart: { type: 'pictograph' } })).toBe('Snowfall Pictograph')
    expect(fitPageTitle('Snowfall Graph', 'chart', { chart: { type: 'bar' } })).toBe('Snowfall Graph')
    expect(fitChartTypeWords('Bar Graph of Highs', 'table')).toBe('Table of Highs')
    const n = { layout: 'chart', spec: { chart: { ...table, title: 'Temperature Bar Graph' } }, questions: [{ num: 1, question: 'Which day was warmest?', answer: 'Tuesday' }] }
    const c = hybridPageContent({ title: 'Temperature Bar Graph' }, n)
    expect(c.title).toBe('Temperature Table')
    expect(c.chart.title).toBe('Temperature Table')
  })
  it('snowflake wording over star icons switches to a snowflake icon; unknown nouns are rewritten to the icon', () => {
    const chart = { type: 'pictograph', icon: 'star', title: 'Daily Snowfall (snowflake icons)', categories: [{ label: 'Monday', value: 3 }, { label: 'Tuesday', value: 5 }] }
    const qs = [{ num: 1, question: 'How many snowflake icons were recorded for Tuesday?', answer: '5' }]
    const r = fitChartIcon(chart, qs)
    expect(r.chart.icon).toBe('snowflake')
    expect(r.changed).toBe(true)
    expect(r.questions[0].question).toBe(qs[0].question)
    expect(iconSvg('snowflake', 50, 50, 20, '#123456')).toMatch(/^<path .*class="chart-icon"/)
    const mixed = fitChartIcon({ ...chart, icon: 'heart', title: 'Acorns (acorn icons)' }, [{ num: 1, question: 'How many acorn icons?', answer: '1' }])
    expect(mixed.chart.icon).toBe('heart')
    expect(mixed.chart.title).toBe('Acorns (heart icons)')
    expect(mixed.questions[0].question).toBe('How many heart icons?')
    expect(fitChartIcon({ ...chart, type: 'bar' }, qs).changed).toBe(false)
  })
})
